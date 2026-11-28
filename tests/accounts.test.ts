import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import { apiFetch, ApiClientError } from "../src/lib/client";
import { safeReturnPath } from "../src/lib/return-path";

const root = mkdtempSync(path.join(os.tmpdir(), "meloday-accounts-"));
process.env.MELODAY_DATABASE_PATH = path.join(root, "accounts.sqlite");
process.env.MELODAY_MEDIA_DIR = path.join(root, "media");
process.env.MELODAY_PROVIDER_MODE = "fake";

after(async () => {
  (await import("../src/server/db")).closeDb();
  rmSync(root, { recursive: true, force: true });
});

test("sign-in preserves app locations and falls back for unsupported destinations", () => {
  for (const value of ["/mine", "/?session=123", "/diary/123?view=full#music", "/community"]) {
    assert.equal(safeReturnPath(value), value);
  }
  for (const value of [null, "https://example.org", "//example.org", "/login", "/api/me", "/missing"]) {
    assert.equal(safeReturnPath(value), "/");
  }
});

test("proxy upload errors and incomplete successful responses yield readable client errors", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response("file too large", { status: 413 }));
  await assert.rejects(apiFetch("/api/profile/avatar"), (error) => error instanceof ApiClientError && error.message.includes("文件过大"));
  fetch.mock.mockImplementation(async () => new Response("temporarily unavailable"));
  await assert.rejects(apiFetch("/api/me"), (error) => error instanceof ApiClientError && error.code === "INVALID_RESPONSE");
});

test("recovery requires the current password, rotates, expires, is consumed once and revokes existing sessions", async () => {
  const { getDb } = await import("../src/server/db");
  const auth = await import("../src/server/auth");
  const repo = await import("../src/server/repositories");
  const setup = await import("../src/app/api/profile/recovery-code/route");
  const reset = await import("../src/app/api/auth/recover/route");
  const oldPassword = "original password";
  const newPassword = "replacement password";
  const user = repo.createUser({ username: "restore", displayName: "听友", passwordHash: await auth.hashPassword(oldPassword) });
  const cookies = [auth.createSessionCookie(user.id), auth.createSessionCookie(user.id)].map(token => `${auth.SESSION_COOKIE}=${token}`);
  function post(url: string, body: object, cookie = "") {
    return new Request(`https://diary.example.com${url}`, { method: "POST", body: JSON.stringify(body),
      headers: { "content-type": "application/json", origin: "https://diary.example.com", cookie } });
  }
  async function issue() {
    const res = await setup.POST(post("/api/profile/recovery-code", { password: oldPassword }, cookies[0]));
    assert.equal(res.status, 200);
    assert.match(res.headers.get("cache-control") ?? "", /no-store/);
    return (await res.json()).data.code as string;
  }
  const recover = (code: string, username = user.username) => reset.POST(post("/api/auth/recover", { username, code, password: newPassword }));
  assert.equal((await setup.POST(post("/api/profile/recovery-code", { password: oldPassword }))).status, 401);
  assert.equal((await setup.POST(post("/api/profile/recovery-code", { password: newPassword }, cookies[0]))).status, 403);
  const oldCode = await issue();
  const expiringCode = await issue();
  const invalid = await recover(oldCode);
  assert.equal(invalid.status, 400);
  assert.deepEqual(await invalid.json(), await (await recover(oldCode, "unknown")).json());
  getDb().prepare("UPDATE users SET recovery_expires_at = ? WHERE id = ?").run(new Date(0).toISOString(), user.id);
  assert.equal((await recover(expiringCode)).status, 400);
  const validCode = await issue();
  const responses = await Promise.all([recover(validCode), recover(validCode)]);
  assert.deepEqual(responses.map(r => r.status).sort(), [200, 400]);
  for (const cookie of cookies) assert.equal(auth.getRequestUser(post("/api/me", {}, cookie)), null);
  assert.ok(await auth.verifyPassword(newPassword, repo.getUserByUsername(user.username)!.passwordHash));
  for (let i = 0; i < 3; i++) assert.equal((await recover(validCode)).status, 400);
  assert.equal((await recover(validCode)).status, 429);
});

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";

const testRoot = mkdtempSync(path.join(os.tmpdir(), "meloday-tests-"));
process.env.MELODAY_DATABASE_PATH = path.join(testRoot, "meloday.sqlite");
process.env.MELODAY_MEDIA_DIR = path.join(testRoot, "media");
process.env.MELODAY_PROVIDER_MODE = "fake";

type Runtime = {
  types: typeof import("../src/lib/types");
  auth: typeof import("../src/server/auth");
  errors: typeof import("../src/server/errors");
  repositories: typeof import("../src/server/repositories");
  providers: typeof import("../src/server/providers");
  media: typeof import("../src/server/media");
  generation: typeof import("../src/server/generation");
  database: typeof import("../src/server/db");
};

let runtime: Runtime | null = null;
let types: Runtime["types"];
let auth: Runtime["auth"];
let errors: Runtime["errors"];
let repositories: Runtime["repositories"];
let providers: Runtime["providers"];
let media: Runtime["media"];
let generation: Runtime["generation"];
let database: Runtime["database"];

async function loadRuntime(): Promise<void> {
  if (runtime) return;
  runtime = {
    types: await import("../src/lib/types"),
    auth: await import("../src/server/auth"),
    errors: await import("../src/server/errors"),
    repositories: await import("../src/server/repositories"),
    providers: await import("../src/server/providers"),
    media: await import("../src/server/media"),
    generation: await import("../src/server/generation"),
    database: await import("../src/server/db"),
  };
  ({ types, auth, errors, repositories, providers, media, generation, database } = runtime);
}

function assertHttpError(error: unknown, code: string): true {
  assert.ok(error instanceof errors.HttpError);
  assert.equal(error.code, code);
  return true;
}

after(async () => {
  await loadRuntime();
  database.getDb().close();
  rmSync(testRoot, { recursive: true, force: true });
});

test("password hashing and cookie sessions", async () => {
  await loadRuntime();
  repositories.resetSchemaForTests();
  const passwordHash = await auth.hashPassword("correct horse battery");
  assert.match(passwordHash, /^scrypt-v1\$[^$]+\$[0-9a-f]+$/);
  assert.equal(await auth.verifyPassword("correct horse battery", passwordHash), true);
  assert.equal(await auth.verifyPassword("wrong password", passwordHash), false);

  const user = repositories.createUser({ username: "alice", displayName: "Alice", passwordHash });
  assert.equal(user.agentName, "alice");
  const token = auth.createSessionCookie(user.id);
  const request = new Request("http://localhost/api/me", { headers: { cookie: `${auth.SESSION_COOKIE}=${token}` } });
  assert.equal(auth.getRequestUser(request)?.id, user.id);
  auth.clearSessionCookie(request);
  assert.equal(auth.getRequestUser(request), null);
});

test("same-origin checks use the public origin behind a reverse proxy", async () => {
  await loadRuntime();

  assert.doesNotThrow(() => auth.assertSameOrigin(new Request("http://127.0.0.1:3000/api/auth/register", {
    method: "POST",
    headers: {
      origin: "http://114.215.186.39",
      host: "127.0.0.1:3000",
      "x-forwarded-host": "114.215.186.39",
      "x-forwarded-proto": "http",
    },
  })));

  assert.doesNotThrow(() => auth.assertSameOrigin(new Request("http://127.0.0.1:3000/api/auth/register", {
    method: "POST",
    headers: { origin: "http://114.215.186.39", host: "114.215.186.39" },
  })));

  assert.throws(() => auth.assertSameOrigin(new Request("http://127.0.0.1:3000/api/auth/register", {
    method: "POST",
    headers: { origin: "https://attacker.example", host: "114.215.186.39" },
  })), (error) => assertHttpError(error, "BAD_ORIGIN"));
});

test("agent JSON, intent, state merge and provider decoders", async () => {
  await loadRuntime();
  const parsed = providers.parseJsonObject("```json\n{\"ok\":true}\n```");
  assert.deepEqual(parsed, { ok: true });
  assert.throws(() => providers.parseJsonObject("not json"), (error) => error instanceof providers.ProviderError);

  const reply = await providers.generateAgentTurn({
    userName: "Alice",
    userMessage: "开始生成吧",
    state: types.DEFAULT_AGENT_STATE,
    draft: types.EMPTY_DIARY_DRAFT,
    recentMessages: [],
  });
  assert.match(reply.replyParts[0], /点“结束交流并生成音乐”/);
  assert.ok(reply.replyParts.length <= 3);

  const naturalRegenerationReply = await providers.generateAgentTurn({
    userName: "Alice",
    userMessage: "换成更轻快的音乐",
    state: types.DEFAULT_AGENT_STATE,
    draft: types.EMPTY_DIARY_DRAFT,
    recentMessages: [],
  });
  assert.match(naturalRegenerationReply.replyParts[0], /点“结束交流并生成音乐”/);

  const identityReply = await providers.generateAgentTurn({
    userName: "Alice",
    userMessage: "我是谁",
    state: types.DEFAULT_AGENT_STATE,
    draft: types.EMPTY_DIARY_DRAFT,
    recentMessages: [],
  });
  assert.equal(identityReply.replyParts[0], "我记得，你叫 Alice。");

  const merged = types.mergeAgentState(types.DEFAULT_AGENT_STATE, {
    emotion: "平静",
    completeness: 4,
    importantDetails: ["一", "一", "二"],
    musicDirection: { tempo: "慢速", instruments: ["钢琴"] },
  });
  assert.equal(merged.completeness, 1);
  assert.deepEqual(merged.importantDetails, ["一", "二"]);
  assert.deepEqual(merged.musicDirection.instruments, ["钢琴"]);
  assert.equal(types.draftText({ stableText: "前文", recentText: "最近", userTurnCount: 2, turnsSinceOrganization: 1 }), "前文\n\n最近");

  const card = await providers.finalizeDiary({ draftText: "今天去了公园。", state: types.DEFAULT_AGENT_STATE });
  assert.equal(new Set(card.titleOptions).size, 3);
  assert.equal(card.title, card.titleOptions[0]);

  assert.deepEqual(providers.decodeHexAudio("ff00"), Buffer.from([0xff, 0x00]));
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
  assert.deepEqual(providers.decodeBase64Image(jpeg.toString("base64")), jpeg);
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  assert.deepEqual(providers.decodeBase64Image(`data:image/png;base64,${png.toString("base64")}`), png);
  assert.deepEqual(providers.decodeBase64Image(png.toString("base64").replace(/.{4}/g, "$&\n")), png);
  assert.throws(() => providers.decodeHexAudio("fg"), (error) => error instanceof providers.ProviderError);
  assert.throws(() => providers.decodeBase64Image("not base64?"), (error) => error instanceof providers.ProviderError);
  assert.throws(() => providers.assertSafeProviderDownloadUrl("http://127.0.0.1/internal"), (error) => error instanceof providers.ProviderError);
  assert.throws(() => providers.assertSafeProviderDownloadUrl("https://untrusted.example/file.mp3"), (error) => error instanceof providers.ProviderError);
  assert.doesNotThrow(() => providers.assertSafeProviderDownloadUrl("https://tokenhub.tencentmaas.com/file.mp3"));
  assert.throws(() => providers.assertSafeProviderDownloadUrl("http://untrusted.example/file.mp3"), (error) => error instanceof providers.ProviderError);
});

test("sessions contain only diary state and messages", async () => {
  await loadRuntime();
  repositories.resetSchemaForTests();
  const user = repositories.createUser({ username: "sessionuser", displayName: "Session", passwordHash: "test-hash" });
  const sessionId = repositories.createActiveSession({ userId: user.id, expiresAt: new Date(Date.now() + 86400000).toISOString() });
  repositories.touchActiveSession(sessionId, { state: types.DEFAULT_AGENT_STATE, draft: types.EMPTY_DIARY_DRAFT, expiresAt: new Date(Date.now() + 86400000).toISOString() });
  const session = repositories.getActiveSession(sessionId, user.id);
  assert.ok(session);
  assert.deepEqual(Object.keys(session).sort(), ["createdAt", "draft", "expiresAt", "id", "lastActivityAt", "photoAssetId", "state", "status", "userId"]);
});

test("capacity, saved-generation retention and media privacy", async () => {
  await loadRuntime();
  repositories.resetSchemaForTests();
  const user = repositories.createUser({ username: "owner", displayName: "Owner", passwordHash: await auth.hashPassword("owner password") });
  const other = repositories.createUser({ username: "other", displayName: "Other", passwordHash: await auth.hashPassword("other password") });
  database.getDb().prepare("UPDATE users SET diary_limit = 1 WHERE id = ?").run(user.id);
  const avatarBuffer = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9WlE1jUAAAAASUVORK5CYII=", "base64");
  const avatarAssetId = await media.writeMedia("avatar", user.id, avatarBuffer, "image/png", "png");
  repositories.updateUserProfile(user.id, { avatarAssetId });

  const sessionId = repositories.createActiveSession({ userId: user.id, expiresAt: new Date(Date.now() + 86400000).toISOString() });
  const audioBuffer = Buffer.from("ID3audio");
  const audioAssetId = await media.writeMedia("audio", user.id, audioBuffer, "audio/mpeg", "mp3");
  const job = repositories.createGenerationJob({ sessionId, userId: user.id, musicDirection: types.DEFAULT_AGENT_STATE.musicDirection });
  repositories.updateGenerationContent(job.id, { title: "一页", summary: "摘要", body: "正文", musicDirection: types.DEFAULT_AGENT_STATE.musicDirection });
  repositories.setGenerationAsset(job.id, "audio", audioAssetId);
  repositories.completeGeneration(job.id);

  const saved = generation.saveGeneration(job.id, user.id);
  assert.equal(saved.title, "一页");
  assert.equal(generation.saveGeneration(job.id, user.id).id, saved.id);
  assert.ok(repositories.getGenerationJob(job.id, user.id));
  assert.ok(repositories.getDiaryEntry(saved.id, user.id));
  assert.equal(repositories.getGenerationJob(job.id, other.id), null);
  assert.equal(repositories.getDiaryEntry(saved.id, other.id), null);
  await assert.rejects(() => media.readMediaForUser(audioAssetId, other.id), (error) => assertHttpError(error, "MEDIA_NOT_FOUND"));
  await assert.rejects(() => media.readMediaForUser(audioAssetId, null), (error) => assertHttpError(error, "MEDIA_NOT_FOUND"));
  await assert.rejects(() => media.readMediaForUser(avatarAssetId, null), (error) => assertHttpError(error, "MEDIA_NOT_FOUND"));

  repositories.publishDiaryEntry(saved.id, user.id);
  const publicMedia = await media.readMediaForUser(audioAssetId, null);
  assert.deepEqual(publicMedia.buffer, audioBuffer);
  const publicAvatar = await media.readMediaForUser(avatarAssetId, null);
  assert.deepEqual(publicAvatar.buffer, avatarBuffer);

  const secondSession = repositories.createActiveSession({ userId: user.id, expiresAt: new Date(Date.now() + 86400000).toISOString() });
  const secondJob = repositories.createGenerationJob({ sessionId: secondSession, userId: user.id, musicDirection: types.DEFAULT_AGENT_STATE.musicDirection });
  repositories.updateGenerationContent(secondJob.id, { title: "二页", summary: "摘要", body: "正文", musicDirection: types.DEFAULT_AGENT_STATE.musicDirection });
  repositories.completeGeneration(secondJob.id);
  assert.throws(() => generation.saveGeneration(secondJob.id, user.id), (error) => assertHttpError(error, "CAPACITY_REACHED"));

  const checkinsBefore = repositories.getDiaryCheckinStatus(user.id).totalDays;
  repositories.deleteDiaryEntry(saved.id, user.id);
  assert.equal(repositories.getDiaryCheckinStatus(user.id).totalDays, checkinsBefore);
  assert.equal(await media.removeOrphanedMedia(0), 1);
  await assert.rejects(() => media.readMediaForUser(audioAssetId, user.id), (error) => assertHttpError(error, "MEDIA_NOT_FOUND"));
});

test("media storage rejects unsafe extensions", async () => {
  await loadRuntime();
  repositories.resetSchemaForTests();
  const user = repositories.createUser({ username: "mediauser", displayName: "Media", passwordHash: await auth.hashPassword("media password") });
  await assert.rejects(() => media.writeMedia("cover", user.id, Buffer.from("x"), "image/png", "../../"), (error) => assertHttpError(error, "INVALID_MEDIA_EXTENSION"));
  await assert.rejects(() => media.writeMedia("cover", user.id, Buffer.from("not an image"), "image/png", "png"), (error) => assertHttpError(error, "INVALID_MEDIA_CONTENT"));
});

test("API flow covers auth, generation, save, publish and isolation", async () => {
  await loadRuntime();
  repositories.resetSchemaForTests();
  const registerRoute = await import("../src/app/api/auth/register/route");
  const loginRoute = await import("../src/app/api/auth/login/route");
  const logoutRoute = await import("../src/app/api/auth/logout/route");
  const meRoute = await import("../src/app/api/me/route");
  const sessionsRoute = await import("../src/app/api/sessions/route");
  const quickMusicRoute = await import("../src/app/api/quick-music/route");
  const sessionRoute = await import("../src/app/api/sessions/[id]/route");
  const messagesRoute = await import("../src/app/api/sessions/[id]/messages/route");
  const sessionGenerationRoute = await import("../src/app/api/sessions/[id]/generate/route");
  const generationRoute = await import("../src/app/api/generations/[id]/route");
  const saveRoute = await import("../src/app/api/generations/[id]/save/route");
  const regenerateRoute = await import("../src/app/api/generations/[id]/regenerate/route");
  const diaryRoute = await import("../src/app/api/diaries/[id]/route");
  const diaryPhotoRoute = await import("../src/app/api/diaries/[id]/photo/route");
  const sessionPhotoRoute = await import("../src/app/api/sessions/[id]/photo/route");
  const diaryRevisionsRoute = await import("../src/app/api/diaries/[id]/revisions/route");
  const restoreRoute = await import("../src/app/api/diaries/[id]/revisions/[revisionId]/restore/route");
  const diaryRegenerateRoute = await import("../src/app/api/diaries/[id]/regenerate/route");
  const diaryRegenerationRoute = await import("../src/app/api/diary-regenerations/[id]/route");
  const publishRoute = await import("../src/app/api/diaries/[id]/publish/route");
  const unpublishRoute = await import("../src/app/api/diaries/[id]/unpublish/route");
  const diariesRoute = await import("../src/app/api/diaries/route");
  const communityRoute = await import("../src/app/api/community/route");

  const jsonRequest = (url: string, method: string, body?: unknown, cookie?: string) => new Request(`http://localhost${url}`, {
    method,
    headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...(cookie ? { cookie: `${auth.SESSION_COOKIE}=${cookie}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  // The route contract is intentionally generic; individual assertions narrow the returned data.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const read = async (response: Response) => await response.json() as { data?: any; error?: { code: string; message: string } };
  const context = (id: string) => ({ params: Promise.resolve({ id }) });
  const getCookie = (response: Response) => decodeURIComponent(response.headers.get("set-cookie")?.match(new RegExp(`${auth.SESSION_COOKIE}=([^;]+)`))?.[1] ?? "");

  const registered = await registerRoute.POST(jsonRequest("/api/auth/register", "POST", { username: "apiuser", password: "api password", confirmPassword: "api password" }));
  assert.equal(registered.status, 200);
  const duplicate = await registerRoute.POST(jsonRequest("/api/auth/register", "POST", { username: "apiuser", password: "api password", confirmPassword: "api password" }));
  assert.equal(duplicate.status, 409);
  assert.equal((await registerRoute.POST(jsonRequest("/api/auth/register", "POST", { username: "mismatch", password: "api password", confirmPassword: "different password" }))).status, 400);
  assert.equal((await registerRoute.POST(jsonRequest("/api/auth/register", "POST", { username: "toolong99", password: "api password", confirmPassword: "api password" }))).status, 400);
  assert.equal((await loginRoute.POST(jsonRequest("/api/auth/login", "POST", { username: "apiuser", password: "wrong password" }))).status, 401);
  const loggedIn = await loginRoute.POST(jsonRequest("/api/auth/login", "POST", { username: "apiuser", password: "api password" }));
  assert.equal(loggedIn.status, 200);
  assert.equal("passwordHash" in (await read(loggedIn)).data.user, false);
  const cookie = getCookie(loggedIn);
  assert.ok(cookie);
  assert.equal((await read(await meRoute.GET(jsonRequest("/api/me", "GET", undefined, cookie)))).data.user.username, "apiuser");

  const quickMusic = (await read(await quickMusicRoute.POST(jsonRequest("/api/quick-music", "POST", { preset: "relax" }, cookie)))).data;
  assert.equal(quickMusic.session.state.musicDirection.tempo, "慢速");
  assert.equal(quickMusic.job.musicDirection.mood, "宁静、放松、治愈");
  assert.equal((await quickMusicRoute.POST(jsonRequest("/api/quick-music", "POST", { preset: "invalid" }, cookie))).status, 400);

  const createdSessionResponse = await sessionsRoute.POST(jsonRequest("/api/sessions", "POST", {}, cookie));
  const createdSession = (await read(createdSessionResponse)).data;
  assert.ok(createdSession.id);
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9WlE1jUAAAAASUVORK5CYII=", "base64");
  const photoForm = new FormData(); photoForm.set("photo", new File([png], "day.png", { type: "image/png" }));
  const photoRequest = new Request(`http://localhost/api/sessions/${createdSession.id}/photo`, { method: "POST", headers: { cookie: `${auth.SESSION_COOKIE}=${cookie}` }, body: photoForm });
  const sessionWithPhoto = (await read(await sessionPhotoRoute.POST(photoRequest, context(createdSession.id)))).data;
  assert.ok(sessionWithPhoto.photoAssetId);
  const privatePhotoId = sessionWithPhoto.photoAssetId as string;
  const seeded = (await read(await sessionsRoute.POST(jsonRequest("/api/sessions", "POST", { seed: "窗外刚下过雨" }, cookie)))).data;
  assert.equal(seeded.draft.recentText, "窗外刚下过雨");
  assert.equal(seeded.draft.userTurnCount, 1);
  const seededJob = (await read(await sessionGenerationRoute.POST(jsonRequest(`/api/sessions/${seeded.id}/generate`, "POST", {}, cookie), context(seeded.id)))).data;
  let seededStatus = seededJob;
  for (let attempt = 0; attempt < 80 && !["succeeded", "failed"].includes(seededStatus.status); attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10));
    seededStatus = (await read(await generationRoute.GET(jsonRequest(`/api/generations/${seededJob.id}`, "GET", undefined, cookie), context(seededJob.id)))).data;
  }
  assert.equal(seededStatus.status, "succeeded", seededStatus.errorMessage ?? "one-line generation did not succeed");
  for (const content of ["早上去了河边", "风很轻，心情也慢慢安静下来", "我在长椅上听完了一首歌"])
    await messagesRoute.POST(jsonRequest(`/api/sessions/${createdSession.id}/messages`, "POST", { content }, cookie), context(createdSession.id));
  const organized = (await read(await sessionsRoute.GET(jsonRequest("/api/sessions", "GET", undefined, cookie)))).data;
  assert.equal(organized.draft.userTurnCount, 3);
  assert.equal(organized.draft.turnsSinceOrganization, 0);
  assert.equal(organized.draft.recentText, "早上去了河边\n风很轻，心情也慢慢安静下来\n我在长椅上听完了一首歌");

  const queued = await sessionGenerationRoute.POST(jsonRequest(`/api/sessions/${createdSession.id}/generate`, "POST", {}, cookie), context(createdSession.id));
  const queuedJob = (await read(queued)).data;
  assert.ok(["queued", "running", "succeeded"].includes(queuedJob.status));
  let completed = queuedJob;
  for (let attempt = 0; attempt < 80 && !["succeeded", "failed"].includes(completed.status); attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10));
    completed = (await read(await generationRoute.GET(jsonRequest(`/api/generations/${queuedJob.id}`, "GET", undefined, cookie), context(queuedJob.id)))).data;
  }
  assert.equal(completed.status, "succeeded", completed.errorMessage ?? "generation did not succeed");
  const regenerated = (await read(await regenerateRoute.POST(jsonRequest(`/api/generations/${queuedJob.id}/regenerate`, "POST", { feedback: "更轻快一点" }, cookie), context(queuedJob.id)))).data;
  assert.equal(regenerated.parentGenerationId, queuedJob.id);
  let regeneratedCompleted = regenerated;
  for (let attempt = 0; attempt < 80 && !["succeeded", "failed"].includes(regeneratedCompleted.status); attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10));
    regeneratedCompleted = (await read(await generationRoute.GET(jsonRequest(`/api/generations/${regenerated.id}`, "GET", undefined, cookie), context(regenerated.id)))).data;
  }
  assert.equal(regeneratedCompleted.status, "succeeded", regeneratedCompleted.errorMessage ?? "regeneration did not succeed");
  assert.equal((await read(await generationRoute.GET(jsonRequest(`/api/generations/${queuedJob.id}`, "GET", undefined, cookie), context(queuedJob.id)))).data.status, "succeeded");
  const saved = (await read(await saveRoute.POST(jsonRequest(`/api/generations/${regenerated.id}/save`, "POST", {}, cookie), context(regenerated.id)))).data;
  assert.equal(saved.id, (await read(await diariesRoute.GET(jsonRequest("/api/diaries", "GET", undefined, cookie)))).data.entries[0].id);
  assert.equal(saved.photoAssetId, privatePhotoId);
  const longBody = "今天下过雨。".repeat(2500);
  const edited = (await read(await diaryRoute.PATCH(jsonRequest(`/api/diaries/${saved.id}`, "PATCH", { title: "改过的标题", summary: "新的摘要", body: longBody }, cookie), context(saved.id)))).data;
  assert.equal(edited.title, "改过的标题");
  assert.equal(edited.body, longBody);
  assert.equal((await diaryRoute.PATCH(jsonRequest(`/api/diaries/${saved.id}`, "PATCH", { title: edited.title, summary: "", body: "字".repeat(30001) }, cookie), context(saved.id))).status, 400);
  assert.ok(edited.updatedAt > saved.updatedAt);
  const oldEdit = { title: "旧标签页的修改", summary: "", body: "尚未保存", updatedAt: saved.updatedAt };
  assert.equal((await diaryRoute.PATCH(jsonRequest(`/api/diaries/${saved.id}`, "PATCH", oldEdit, cookie), context(saved.id))).status, 409);
  const firstRevision = (await read(await diaryRevisionsRoute.GET(jsonRequest(`/api/diaries/${saved.id}/revisions`, "GET", undefined, cookie), context(saved.id)))).data[0];
  assert.equal(firstRevision.title, saved.title);
  const newMusicJob = (await read(await diaryRegenerateRoute.POST(jsonRequest(`/api/diaries/${saved.id}/regenerate`, "POST", { kind: "music", feedback: "更轻一些" }, cookie), context(saved.id)))).data;
  let musicJob = newMusicJob;
  for (let attempt = 0; attempt < 80 && !["succeeded", "failed"].includes(musicJob.status); attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10));
    musicJob = (await read(await diaryRegenerationRoute.GET(jsonRequest(`/api/diary-regenerations/${newMusicJob.id}`, "GET", undefined, cookie), context(newMusicJob.id)))).data;
  }
  assert.equal(musicJob.status, "succeeded", musicJob.errorMessage ?? "music update did not succeed");
  const musicUpdated = (await read(await diaryRoute.GET(jsonRequest(`/api/diaries/${saved.id}`, "GET", undefined, cookie), context(saved.id)))).data;
  assert.notEqual(musicUpdated.audioAssetId, saved.audioAssetId);
  assert.equal(musicUpdated.coverAssetId, saved.coverAssetId);
  const restored = (await read(await restoreRoute.POST(jsonRequest(`/api/diaries/${saved.id}/revisions/${firstRevision.id}/restore`, "POST", {}, cookie), { params: Promise.resolve({ id: saved.id, revisionId: firstRevision.id }) }))).data;
  assert.equal(restored.title, saved.title);
  assert.equal(restored.audioAssetId, saved.audioAssetId);
  const coverJob = (await read(await diaryRegenerateRoute.POST(jsonRequest(`/api/diaries/${saved.id}/regenerate`, "POST", { kind: "cover" }, cookie), context(saved.id)))).data;
  let coverStatus = coverJob;
  for (let attempt = 0; attempt < 80 && !["succeeded", "failed"].includes(coverStatus.status); attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 10));
    coverStatus = (await read(await diaryRegenerationRoute.GET(jsonRequest(`/api/diary-regenerations/${coverJob.id}`, "GET", undefined, cookie), context(coverJob.id)))).data;
  }
  assert.equal(coverStatus.status, "succeeded", coverStatus.errorMessage ?? "cover update did not succeed");
  const currentEntry = (await read(await diaryRoute.GET(jsonRequest(`/api/diaries/${saved.id}`, "GET", undefined, cookie), context(saved.id)))).data;
  assert.notEqual(currentEntry.coverAssetId, saved.coverAssetId);

  const author = repositories.getUserByUsername("apiuser")!;
  const publish = (body: unknown) => publishRoute.POST(jsonRequest(`/api/diaries/${saved.id}/publish`, "POST", body, cookie), context(saved.id));
  const preview = { confirmed: true, updatedAt: currentEntry.updatedAt, displayName: author.displayName, avatarAssetId: author.avatarAssetId };
  assert.notEqual(author.displayName, author.username);
  assert.equal((await publish({})).status, 400);
  assert.equal((await publish({ ...preview, updatedAt: "old" })).status, 409);
  assert.equal((await publish({ ...preview, displayName: "旧昵称" })).status, 409);
  assert.equal(repositories.getSharedDiaryEntry(saved.id), null);
  const publishedAt = (await read(await publish(preview))).data.publishedAt;
  assert.ok(publishedAt);
  assert.equal((await read(await publish(preview))).data.publishedAt, publishedAt);
  // Older accounts stored the login name in both profile fields.
  database.getDb().prepare("UPDATE users SET display_name = username WHERE id = ?").run(author.id);
  const shared = repositories.getSharedDiaryEntry(saved.id)!;
  assert.deepEqual(Object.keys(shared).sort(), ["audioAssetId", "authorAvatarAssetId", "authorName", "coverAssetId", "id", "publishedAt", "summary", "title"]);
  assert.equal(shared.authorName, "Meloday 听友");
  repositories.updateUserProfile(author.id, { displayName: "雨声", agentName: "私下的称呼" });
  assert.equal(repositories.getSharedDiaryEntry(saved.id)?.authorName, "雨声");
  await assert.rejects(() => media.readMediaForUser(privatePhotoId, null), (error) => assertHttpError(error, "MEDIA_NOT_FOUND"));
  assert.equal((await read(await communityRoute.GET(jsonRequest("/api/community", "GET")))).data.items[0].authorName, "雨声");
  assert.equal((await read(await unpublishRoute.POST(jsonRequest(`/api/diaries/${saved.id}/unpublish`, "POST", {}, cookie), context(saved.id)))).data.publishedAt, null);
  assert.equal(repositories.getSharedDiaryEntry(saved.id), null);
  await assert.rejects(() => media.readMediaForUser(currentEntry.audioAssetId, null), (error) => assertHttpError(error, "MEDIA_NOT_FOUND"));

  const secondUserResponse = await registerRoute.POST(jsonRequest("/api/auth/register", "POST", { username: "second1", password: "second password", confirmPassword: "second password" }));
  const secondCookie = getCookie(secondUserResponse);
  assert.equal((await read(await diaryRoute.GET(jsonRequest(`/api/diaries/${saved.id}`, "GET", undefined, secondCookie), context(saved.id)))).data, null);
  assert.equal((await diaryRoute.PATCH(jsonRequest(`/api/diaries/${saved.id}`, "PATCH", { title: "偷改", summary: "", body: "偷改" }, secondCookie), context(saved.id))).status, 404);
  assert.equal((await diaryRevisionsRoute.GET(jsonRequest(`/api/diaries/${saved.id}/revisions`, "GET", undefined, secondCookie), context(saved.id))).status, 404);
  assert.equal((await diaryPhotoRoute.DELETE(jsonRequest(`/api/diaries/${saved.id}/photo`, "DELETE", undefined, secondCookie), context(saved.id))).status, 404);
  assert.equal((await read(await generationRoute.GET(jsonRequest(`/api/generations/${regenerated.id}`, "GET", undefined, secondCookie), context(regenerated.id)))).error?.code, "GENERATION_NOT_FOUND");

  const secondSessionResponse = await sessionsRoute.POST(jsonRequest("/api/sessions", "POST", {}, secondCookie));
  const secondSession = (await read(secondSessionResponse)).data;
  assert.equal((await read(await sessionRoute.DELETE(jsonRequest(`/api/sessions/${secondSession.id}`, "DELETE", undefined, secondCookie), context(secondSession.id)))).data.ok, true);
  assert.equal((await read(await sessionRoute.GET(jsonRequest(`/api/sessions/${secondSession.id}`, "GET", undefined, secondCookie), context(secondSession.id)))).data, null);

  assert.equal((await read(await diaryRoute.DELETE(jsonRequest(`/api/diaries/${saved.id}`, "DELETE", undefined, cookie), context(saved.id)))).data.ok, true);
  assert.equal((await read(await communityRoute.GET(jsonRequest("/api/community", "GET")))).data.items.length, 0);
  assert.equal((await read(await logoutRoute.POST(jsonRequest("/api/auth/logout", "POST", {}, cookie)))).data.ok, true);
  assert.equal((await read(await meRoute.GET(jsonRequest("/api/me", "GET", undefined, cookie)))).data, null);
});


test("a maintenance connection leaves a queued generation for startup to resume", async () => {
  await loadRuntime(); repositories.resetSchemaForTests();
  const user = repositories.createUser({ username: "recovery", displayName: "Recovery", passwordHash: "test" });
  const { newQuickMusicSession } = await import("../src/server/session-service");
  const session = newQuickMusicSession(user.id, "relax");
  const job = repositories.createGenerationJob({ sessionId: session.id, userId: user.id, musicDirection: session.state.musicDirection });
  repositories.claimActiveSessionForGeneration(session.id, user.id);
  database.closeDb();
  assert.equal(repositories.getGenerationJob(job.id, user.id)?.status, "queued");
  assert.equal(repositories.getActiveSession(session.id, user.id)?.status, "generating");
  const { recoverNodeGenerationQueue } = await import("../src/server/generation-queue");
  recoverNodeGenerationQueue();
  recoverNodeGenerationQueue();
  for (let index = 0; index < 100 && repositories.getGenerationJob(job.id, user.id)?.status !== "succeeded"; index++)
    await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(repositories.getGenerationJob(job.id, user.id)?.status, "succeeded");
  assert.equal(repositories.getActiveSession(session.id, user.id)?.status, "active");
});

test("alarms resume queued stages and release interrupted sessions without replaying the provider call", async () => {
  await loadRuntime();
  repositories.resetSchemaForTests();
  const { runGenerationQueueAlarm } = await import("../src/server/generation-queue");
  const { newQuickMusicSession } = await import("../src/server/session-service");
  const user = repositories.createUser({ username: "alarm", displayName: "Alarm", passwordHash: "test" });
  const createJob = () => {
    const session = newQuickMusicSession(user.id, "relax");
    repositories.claimActiveSessionForGeneration(session.id, user.id);
    return repositories.createGenerationJob({ sessionId: session.id, userId: user.id, musicDirection: session.state.musicDirection });
  };
  const job = createJob();
  const interrupted = createJob();
  repositories.setGenerationRunning(interrupted.id);
  let scheduled = 0;
  const schedule = async () => { scheduled += 1; };

  await runGenerationQueueAlarm(schedule);
  assert.equal(repositories.getGenerationRow(interrupted.id)?.status, "failed");
  assert.equal(repositories.getActiveSession(interrupted.sessionId, user.id)?.status, "active");
  assert.equal(repositories.getGenerationRow(job.id)?.stage, "music");
  await runGenerationQueueAlarm(schedule);
  const audio = repositories.getGenerationRow(job.id)?.audio_asset_id;
  assert.ok(audio);
  await runGenerationQueueAlarm(schedule);
  await runGenerationQueueAlarm(schedule); // Redelivery after completion.
  const completed = repositories.getGenerationRow(job.id);
  assert.equal(completed?.status, "succeeded");
  assert.equal(completed.audio_asset_id, audio);
  assert.ok(completed.cover_asset_id);
  assert.equal(scheduled, 2);
});

test("concurrent messages and generation cannot overwrite the same diary draft", async () => {
  await loadRuntime(); repositories.resetSchemaForTests();
  const sessions = await import("../src/server/session-service");
  const user = repositories.createUser({ username: "parallel", displayName: "Parallel", passwordHash: "test" });
  const session = await sessions.newSeededSession(user.id, "A quiet morning");
  const reply = sessions.receiveMessage(session.id, user.id, "Parallel", "I went for a walk");
  const concurrentReply = sessions.receiveMessage(session.id, user.id, "Parallel", "another message");
  assert.throws(() => generation.beginGeneration(session.id, user.id), (error) => assertHttpError(error, "MESSAGE_IN_PROGRESS"));
  sessions.editSessionBody(session.id, user.id, "A quiet morning", "A rainy morning");
  assert.throws(() => sessions.endSession(session.id, user.id), (error) => assertHttpError(error, "MESSAGE_IN_PROGRESS"));
  await assert.rejects(() => concurrentReply, (error) => assertHttpError(error, "MESSAGE_IN_PROGRESS"));
  const result = await reply;
  assert.equal(result.snapshot.draft.userTurnCount, 2);
  assert.equal(types.draftText(result.snapshot.draft), "A rainy morning\n\nI went for a walk");
  const merged = sessions.editSessionBody(session.id, user.id, "A rainy morning", "A sunny morning", 1);
  assert.equal(types.draftText(merged.draft), "A sunny morning\n\nI went for a walk");
});

test("cleanup leaves a newly written upload alive until it can be attached", async () => {
  await loadRuntime(); repositories.resetSchemaForTests();
  const user = repositories.createUser({ username: "upload", displayName: "Upload", passwordHash: "test" });
  const id = await media.writeMedia("audio", user.id, Buffer.from("ID3audio"), "audio/mpeg", "mp3");
  assert.equal(await media.removeOrphanedMedia(), 0);
  assert.ok(await media.readMediaForUser(id, user.id));
  assert.equal(await media.removeOrphanedMedia(0), 1);
});

test("generation tasks share a bounded queue across callers", async () => {
  const queue = await import("../src/server/generation-queue");
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  let running = 0; let peak = 0; let completed = 0;
  const done = new Promise<void>((resolve) => {
    for (let index = 0; index < 22; index += 1) {
      queue.assertGenerationQueueCapacity();
      queue.enqueueGenerationTask(async () => {
        running += 1; peak = Math.max(peak, running);
        await gate;
        running -= 1; completed += 1;
        if (completed === 22) resolve();
      });
    }
  });
  assert.throws(() => queue.assertGenerationQueueCapacity(), (error) => assertHttpError(error, "GENERATION_QUEUE_FULL"));
  release(); await done;
  assert.equal(peak, 2);
});

test("HTTP and HTTPS sessions use matching cookies and malformed pagination is rejected", async () => {
  const { NextResponse } = await import("next/server");
  for (const protocol of ["http", "https"]) {
    const response = NextResponse.json({});
    auth.setSessionCookie(response, "test-token", new Request("http://localhost/api/auth/login", { headers: { "x-forwarded-proto": protocol, "x-forwarded-host": "diary.example.com" } }));
    assert.equal(/; Secure/i.test(response.headers.get("set-cookie") ?? ""), protocol === "https");
  }
  const community = await import("../src/app/api/community/route");
  for (const value of ["NaN", "Infinity", "-1", "1.5"]) assert.equal((await community.GET(new Request(`http://localhost/api/community?offset=${value}`))).status, 400);
  const login = await import("../src/app/api/auth/login/route");
  assert.equal((await login.POST(new Request("http://localhost/api/auth/login", { method: "POST", body: "{" }))).status, 400);
});

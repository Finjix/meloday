import assert from "node:assert/strict";
import test from "node:test";
import { readWritingDraft, rememberSession, selectedSession, writeWritingDraft } from "../src/lib/home-drafts";
import { validateImageFile } from "../src/lib/image-file";

test("drafts and selected conversations stay scoped to their account, including legacy migration", (t) => {
  for (const name of ["localStorage", "sessionStorage"] as const) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    const values = new Map<string, string>();
    Object.defineProperty(globalThis, name, { configurable: true, value: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    } });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, name, original);
      else Reflect.deleteProperty(globalThis, name);
    });
  }
  writeWritingDraft("a", null, { text: "随手记" });
  rememberSession("a", "old");
  sessionStorage.setItem("meloday:home-state", JSON.stringify({ session: { id: "old" } }));
  sessionStorage.setItem("meloday:home-input", "未发出的草稿");
  assert.equal(selectedSession("b"), null);
  assert.equal(readWritingDraft("b", null).text, "");
  assert.equal(readWritingDraft("b", "another").text, "");
  assert.equal(readWritingDraft("a", "old").text, "未发出的草稿");
  assert.equal(sessionStorage.getItem("meloday:home-input"), null);
  const outbound = { text: "未发出的草稿", clientMessageId: "pending-message" };
  writeWritingDraft("a", "old", outbound);
  assert.deepEqual(readWritingDraft("a", "old"), outbound);
  assert.equal(readWritingDraft("a", null).text, "随手记");
  writeWritingDraft("a", "old", { text: "" });
  assert.equal(readWritingDraft("a", "old").text, "");
});

test("selected images use the avatar and diary photo limits before upload", () => {
  const bytes = new Uint8Array(3 * 1024 * 1024);
  const exact = new File([bytes], "photo.png", { type: "image/png" });
  assert.equal(validateImageFile(exact, "avatar"), null);
  const large = new File([bytes, "x"], "photo.png", { type: "image/png" });
  assert.match(validateImageFile(large, "avatar") ?? "", /3 MB/);
  assert.equal(validateImageFile(large, "photo"), null);
  const wrongType = new File(["hello"], "photo.txt", { type: "text/plain" });
  assert.match(validateImageFile(wrongType, "photo") ?? "", /JPG、PNG 或 WebP/);
});

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, afterEach, test } from "node:test";
import type { GenerationJob } from "../src/lib/types";

const folder = mkdtempSync(path.join(os.tmpdir(), "meloday-recovery-"));
process.env.MELODAY_DATABASE_PATH = path.join(folder, "test.sqlite");
process.env.MELODAY_MEDIA_DIR = path.join(folder, "media");
process.env.MELODAY_PROVIDER_MODE = "fake";
process.env.TOKENHUB_BASE_URL = "http://127.0.0.1:9/v1";
process.env.TOKENHUB_API_KEY = "local-test-only";

const { config } = await import("../src/server/config");
const db = await import("../src/server/db");
const repo = await import("../src/server/repositories");
const sessions = await import("../src/server/session-service");
const generation = await import("../src/server/generation");
const queue = await import("../src/server/generation-queue");
const { parseJsonObject, ProviderError } = await import("../src/server/providers");
const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
  config.providerMode = "fake";
});
after(() => {
  db.closeDb();
  rmSync(folder, { recursive: true, force: true });
});

function user() {
  return repo.createUser({ username: randomUUID().slice(0, 8), displayName: "日记用户", passwordHash: "test" });
}
function unscheduled(userId: string) {
  const session = sessions.newSeededSession(userId, "今天在公园听到了鸟叫。");
  repo.claimActiveSessionForGeneration(session.id, userId);
  return repo.createGenerationJob({ sessionId: session.id, userId, musicDirection: session.state.musicDirection });
}
async function waitForCompletion(job: GenerationJob, userId: string) {
  for (let attempt = 0; attempt < 200; attempt++) {
    const current = generation.getGeneration(job.id, userId);
    if (current.status === "succeeded" || current.status === "failed") return current;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  assert.fail("The local test job did not complete");
}

test("a natural generation request atomically creates one task and survives a repeated message", async () => {
  const author = user();
  const session = sessions.newSeededSession(author.id, "傍晚散步时听到了鸟叫。");
  const clientId = randomUUID();
  const content = "已经说完了，现在请根据这些内容生成音乐日记";
  const result = await sessions.receiveMessage(session.id, author.id, "小音", content, clientId);
  assert.ok(result.job);
  assert.match(result.snapshot.messages.at(-1)!.content, /生成队列/);
  const replay = await sessions.receiveMessage(session.id, author.id, "小音", content, clientId);
  assert.equal(replay.job?.id, result.job.id);
  assert.equal(replay.snapshot.messages.filter(m => m.clientMessageId === clientId).length, 1);
  assert.equal(replay.snapshot.draft.userTurnCount, 2);
  await assert.rejects(sessions.receiveMessage(session.id, author.id, "小音", "另一条消息", clientId), /已经发送/);
  assert.deepEqual(repo.listUnfinishedGenerations(author.id).map(job => job.id), [result.job.id]);
  assert.deepEqual(repo.listUnfinishedGenerations(user().id), []);
  const finished = await waitForCompletion(result.job, author.id);
  assert.equal(finished.status, "succeeded", finished.errorMessage ?? "");
  generation.saveGeneration(finished.id, author.id);
  assert.deepEqual(repo.listUnfinishedGenerations(author.id), []);
});

test("queue rejection keeps both the user's turn and an accurate reply, including after retry", async () => {
  const author = user();
  const session = sessions.newSeededSession(author.id, "今天的故事");
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const total = config.generationQueueLimit + config.generationMaxConcurrent;
  let finished = 0;
  const drained = new Promise<void>(done => {
    for (let index = 0; index < total; index++) queue.enqueueGenerationTask(async () => {
      await gate;
      if (++finished === total) done();
    });
  });
  try {
    const clientId = randomUUID();
    const result = await sessions.receiveMessage(session.id, author.id, "小音", "生成音乐", clientId);
    assert.equal(result.job, null);
    assert.match(result.generationError!, /任务较多/);
    assert.equal(result.snapshot.status, "active");
    assert.match(result.snapshot.draft.recentText, /生成音乐/);
    assert.doesNotMatch(result.snapshot.messages.at(-1)!.content, /已经开始|正在生成|已加入/);
    const retried = await sessions.receiveMessage(session.id, author.id, "小音", "生成音乐", clientId);
    assert.equal(retried.generationError, result.generationError);
    assert.equal(retried.snapshot.draft.userTurnCount, 2);
  } finally { release(); await drained; }
});

test("invalid model JSON is recoverable and high distress receives a stable response", async () => {
  assert.throws(() => parseJsonObject('文字 {"replyParts": [}'), ProviderError);
  const author = user();
  const session = sessions.newSession(author.id);
  config.providerMode = "real";
  globalThis.fetch = async () => { throw new Error("unavailable"); };
  const content = "我最近非常焦虑，连续几晚睡不着，感觉快撑不住了";
  const result = await sessions.receiveMessage(session.id, author.id, "小音", content);
  assert.equal(result.snapshot.draft.recentText, content);
  assert.match(result.snapshot.messages.at(-1)!.content, /信任的人/);
  assert.equal(result.job, null);
});

test("malformed model output is retried and the original turn is committed exactly once", async () => {
  config.providerMode = "real";
  const author = user();
  const session = sessions.newSession(author.id);
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    const chunk = { id: "chatcmpl-test", object: "chat.completion.chunk", model: "local-test", created: 1 };
    const packets = [
      { ...chunk, choices: [{ index: 0, delta: { role: "assistant", content: '回复 {"replyParts": [}' }, finish_reason: null }] },
      { ...chunk, choices: [{ index: 0, delta: {}, finish_reason: "stop" }] },
    ];
    const body = packets.map(packet => `data: ${JSON.stringify(packet)}\n\n`).join("") + "data: [DONE]\n\n";
    return new Response(body, { headers: { "Content-Type": "text/event-stream" } });
  };
  const content = "我在公园走了一会儿。";
  const result = await sessions.receiveMessage(session.id, author.id, "小音", content);
  assert.equal(calls, 2);
  assert.equal(result.snapshot.draft.recentText, content);
  assert.equal(result.snapshot.messages.filter(message => message.role === "user").length, 1);
  assert.match(result.snapshot.messages.at(-1)!.content, /这段话已经记下/);
});

test("a music timeout retries once and a failed cover resumes without repeating successful music", async () => {
  const author = user();
  const job = unscheduled(author.id);
  config.providerMode = "real";
  let finalizations = 0;
  let songs = 0;
  let covers = 0;
  globalThis.fetch = async input => {
    const url = String(input);
    if (url.endsWith("/chat/completions")) {
      finalizations++;
      return Response.json({ choices: [{ message: { content: JSON.stringify({
        title: "傍晚的公园", summary: "傍晚听鸟叫。", body: "今天在公园听到了鸟叫。", musicDirection: job.musicDirection,
      }) } }] });
    }
    if (url.endsWith("/wand/minimax-music/generation")) {
      if (++songs === 1) throw new DOMException("timeout", "TimeoutError");
      return Response.json({ data: { audio: Buffer.from("ID3test music").toString("hex") } });
    }
    assert.ok(url.endsWith("/wand/si-image/generation"));
    if (++covers <= 2) return new Response(null, { status: 503 });
    return Response.json({ data: [{ b64_json: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9WlE1jUAAAAASUVORK5CYII=" }] });
  };
  await generation.runGeneration(job.id);
  const failed = generation.getGeneration(job.id, author.id);
  assert.equal(failed.status, "failed");
  assert.equal(failed.stage, "cover");
  assert.ok(failed.audioAssetId);
  assert.equal(songs, 2);
  assert.equal(covers, 2);
  const retry = await generation.retryGeneration(job.id, author.id);
  assert.equal((await generation.retryGeneration(job.id, author.id)).id, retry.id);
  const complete = await waitForCompletion(retry, author.id);
  assert.equal(complete.status, "succeeded", complete.errorMessage ?? "");
  assert.equal(complete.audioAssetId, failed.audioAssetId);
  assert.deepEqual([finalizations, songs, covers], [1, 2, 3]);
});

test("a cancelled in-flight task cannot attach its late response or unlock a newer task", async () => {
  const author = user();
  const job = unscheduled(author.id);
  await generation.runGenerationStage(job.id);
  let resolveFetch!: (response: Response) => void;
  let signal: AbortSignal | null | undefined;
  config.providerMode = "real";
  globalThis.fetch = async (_input, init) => {
    signal = init?.signal;
    return new Promise<Response>(resolve => { resolveFetch = resolve; });
  };
  const stage = generation.runGenerationStage(job.id);
  assert.equal(generation.getGeneration(job.id, author.id).status, "running");
  assert.throws(() => generation.cancelGeneration(job.id, user().id), /不存在/);
  assert.equal(generation.cancelGeneration(job.id, author.id).status, "cancelled");
  assert.equal(generation.cancelGeneration(job.id, author.id).status, "cancelled");
  assert.equal(signal?.aborted, true);
  assert.ok(repo.claimActiveSessionForGeneration(job.sessionId, author.id));
  const replacement = repo.createGenerationJob({ sessionId: job.sessionId, userId: author.id, musicDirection: job.musicDirection });
  resolveFetch(Response.json({ data: { audio: Buffer.from("ID3late audio").toString("hex") } }));
  assert.equal(await stage, false);
  const cancelled = generation.getGeneration(job.id, author.id);
  assert.equal(cancelled.status, "cancelled");
  assert.equal(cancelled.audioAssetId, null);
  assert.equal(repo.getActiveSession(job.sessionId, author.id)?.status, "generating");
  assert.deepEqual(repo.listUnfinishedGenerations(author.id).map(task => task.id), [replacement.id]);
});

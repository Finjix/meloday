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
const { runDiaryRegenerationStage } = await import("../src/server/diary-regeneration");
const { generateMusic, parseJsonObject, ProviderError } = await import("../src/server/providers");
const { upstreamError } = await import("../src/server/tokenhub");
const { DEFAULT_AGENT_STATE } = await import("../src/lib/types");
const originalFetch = globalThis.fetch;
const configuredBase = config.tokenHubBaseUrl;
const primary = "https://tokenhub.tencentmaas.com/v1";
const musicPath = "/wand/minimax-music/generation";
const sampleAudio = Buffer.from("ID3test music");

afterEach(() => {
  globalThis.fetch = originalFetch;
  config.tokenHubBaseUrl = configuredBase;
  config.providerMode = "fake";
});
after(() => {
  db.closeDb();
  rmSync(folder, { recursive: true, force: true });
});

function user() {
  return repo.createUser({ username: randomUUID().slice(0, 8), displayName: "日记用户", passwordHash: "test" });
}
async function unscheduled(userId: string) {
  const session = await sessions.newSeededSession(userId, "今天在公园听到了鸟叫。");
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

test("sending stays idempotent and never queues music, even after eight turns or a request in chat", async () => {
  const author = user();
  const session = await sessions.newSeededSession(author.id, "傍晚散步时听到了鸟叫。");
  for (let i = 0; i < 7; i++) await sessions.receiveMessage(session.id, author.id, "小音", "走了一段路。");
  const clientId = randomUUID();
  const content = "请根据这些内容生成音乐日记";
  const turn = () => sessions.receiveMessage(session.id, author.id, "小音", content, clientId);
  const result = await turn();
  assert.equal(result.job, null);
  const replay = await turn();
  assert.equal(replay.snapshot.draft.userTurnCount, 9);
  assert.equal(replay.snapshot.messages.filter(m => m.clientMessageId === clientId).length, 1);
  await assert.rejects(sessions.receiveMessage(session.id, author.id, "小音", "另一条消息", clientId), /已经发送/);
  assert.deepEqual(repo.listUnfinishedGenerations(author.id), []);
});

test("a rejected first message leaves the previous draft selected", async () => {
  const author = user();
  const previous = sessions.newSession(author.id);
  const { enforceRateLimit } = await import("../src/server/rate-limit");
  for (let i = 0; i < 40; i++) enforceRateLimit("message", author.id, { limit: 40, windowMs: 3600000 });
  await assert.rejects(sessions.newSeededSession(author.id, "随手记"), { code: "RATE_LIMITED" });
  assert.equal(repo.getLatestActiveSession(author.id)?.id, previous.id);
});

test("body edits include deletion, detect stale edits and feed subsequent writing and music", async () => {
  const author = user();
  const id = (await sessions.newSeededSession(author.id, "早上头疼")).id;
  assert.throws(() => sessions.editSessionBody(id, user().id, "早上头疼", ""), /已经结束/);
  sessions.editSessionBody(id, author.id, "早上头疼", "");
  assert.throws(() => generation.beginGeneration(id, author.id), /先写下/);
  const body = "下午在公园散步。";
  sessions.editSessionBody(id, author.id, "", body);
  assert.throws(() => sessions.editSessionBody(id, author.id, "", "旧稿"), /别处更新/);
  await sessions.receiveMessage(id, author.id, "小音", "  听到了鸟叫。  ", undefined, false);
  const job = await generation.beginGeneration(id, author.id);
  const finished = await waitForCompletion(job, author.id);
  assert.equal(finished.body, body + "\n\n  听到了鸟叫。  ");
  assert.equal(finished.titleOptions?.length, 3);
  const saved = generation.saveGeneration(finished.id, author.id, "公园 · 鸟鸣");
  assert.equal(saved.title, "公园 · 鸟鸣");
  assert.equal(saved.body, finished.body);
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

test("polishing uses the edited paper and last question, keeps the original receipt and respects opt-out", async () => {
  const author = user();
  const session = await sessions.newSeededSession(author.id, "今天去了海边。");
  sessions.editSessionBody(session.id, author.id, "今天去了海边。", "傍晚到了海边。");
  repo.addSessionMessage(session.id, "agent", "当时听到什么声音？");
  config.providerMode = "real";
  const polished = "傍晚在海边，我只听见了浪声。";
  const prompts: string[] = [];
  globalThis.fetch = async (_url, init) => {
    prompts.push(String(init?.body));
    const content = JSON.stringify({ replyParts: ["这一刻记下来了。"], diaryParagraph: polished });
    const chunk = { id: "test", object: "chat.completion.chunk", model: "test", created: 1 };
    const packets = [
      { ...chunk, choices: [{ index: 0, delta: { role: "assistant", content }, finish_reason: null }] },
      { ...chunk, choices: [{ index: 0, delta: {}, finish_reason: "stop" }] },
    ];
    return new Response(packets.map(packet => `data: ${JSON.stringify(packet)}\n\n`).join("") + "data: [DONE]\n\n", { headers: { "Content-Type": "text/event-stream" } });
  };
  const first = await sessions.receiveMessage(session.id, author.id, "小音", "就浪声吧");
  assert.equal(first.snapshot.draft.recentText, polished);
  assert.equal(first.snapshot.messages.at(-2)?.content, "就浪声吧");
  assert.match(prompts[0], /傍晚到了海边/);
  assert.match(prompts[0], /当时听到什么声音/);
  const second = await sessions.receiveMessage(session.id, author.id, "小音", "  后来下雨了  ", undefined, false);
  assert.equal(second.snapshot.draft.recentText, polished + "\n  后来下雨了  ");
  assert.equal(prompts.length, 2);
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
  assert.match(result.snapshot.messages.at(-1)!.content, /按原文记下/);
});

test("a music timeout waits for manual retry and a failed cover resumes without repeating successful music", async () => {
  const author = user();
  const job = await unscheduled(author.id);
  config.providerMode = "real";
  let finalizations = 0;
  let songs = 0;
  let covers = 0;
  globalThis.fetch = async input => {
    const url = String(input);
    if (url.endsWith("/chat/completions")) {
      finalizations++;
      return Response.json({ choices: [{ message: { content: JSON.stringify({
        titleOptions: ["公园 · 傍晚", "鸟鸣 · 日常", "散步 · 黄昏"], summary: "傍晚听鸟叫。", body: "今天在公园听到了鸟叫。", musicDirection: job.musicDirection,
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
  const timedOut = generation.getGeneration(job.id, author.id);
  assert.equal(timedOut.stage, "music");
  assert.equal(timedOut.status, "failed");
  assert.equal(songs, 1);
  const resumed = await generation.retryGeneration(job.id, author.id);
  const failed = await waitForCompletion(resumed, author.id);
  assert.equal(failed.status, "failed");
  assert.equal(failed.stage, "cover");
  assert.ok(failed.audioAssetId);
  assert.equal(songs, 2);
  assert.equal(covers, 2);
  const retry = await generation.retryGeneration(failed.id, author.id);
  assert.equal((await generation.retryGeneration(failed.id, author.id)).id, retry.id);
  const complete = await waitForCompletion(retry, author.id);
  assert.equal(complete.status, "succeeded", complete.errorMessage ?? "");
  assert.equal(complete.audioAssetId, failed.audioAssetId);
  assert.deepEqual([finalizations, songs, covers], [1, 2, 3]);
});

test("a cancelled in-flight task cannot attach its late response or unlock a newer task", async () => {
  const author = user();
  const job = await unscheduled(author.id);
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

test("music retries and manual recovery use the configured MiniMax gateway", async (t) => {
  const warnings = t.mock.method(console, "warn", () => {});
  const author = user();
  const job = await unscheduled(author.id);
  await generation.runGenerationStage(job.id);
  config.providerMode = "real";
  config.tokenHubBaseUrl = primary;
  const calls: string[] = [];
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    if (url === primary + "/wand/si-image/generation") {
      return Response.json({ data: [{ b64_json: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9WlE1jUAAAAASUVORK5CYII=" }] });
    }
    calls.push(url);
    assert.equal(init?.method, "POST");
    assert.equal(init?.redirect, "manual");
    assert.equal(new Headers(init?.headers).get("authorization"), "Bearer local-test-only");
    const request = JSON.parse(String(init?.body));
    assert.equal(request.output_format, "hex");
    assert.equal(request.model, config.musicModel);
    assert.equal(request.is_instrumental, true);
    assert.ok(init?.signal);
    if (calls.length <= 2) return new Response(null, { status: calls.length === 2 ? 524 : 429 });
    return Response.json({ data: { audio: sampleAudio.toString("hex"), status: 2 }, base_resp: { status_code: 0 } });
  };
  await generation.runGeneration(job.id);
  const failed = generation.getGeneration(job.id, author.id);
  assert.equal(failed.status, "failed");
  assert.equal(failed.stage, "music");
  assert.equal(failed.audioAssetId, null);
  assert.match(failed.errorMessage!, /音乐生成服务.*HTTP 524.*音乐阶段/);
  assert.match(failed.errorMessage!, /主入口，发送音乐生成请求，耗时 \d+ 毫秒/);
  const recorded = warnings.mock.calls.map(call => call.arguments[1]);
  assert.deepEqual(recorded.map(event => [event.entrance, event.operation, event.attempt]), [
    ["主入口", "发送音乐生成请求", 1], ["主入口", "发送音乐生成请求", 2],
  ]);
  assert.ok(recorded.every(event => event.elapsedMs >= 0 && event.attemptMs >= event.elapsedMs));
  assert.deepEqual(calls, [primary + musicPath, primary + musicPath]);

  const retry = await generation.retryGeneration(job.id, author.id);
  const complete = await waitForCompletion(retry, author.id);
  assert.equal(complete.status, "succeeded", complete.errorMessage ?? "");
  assert.equal(complete.body, failed.body);
  assert.deepEqual(calls, [primary + musicPath, primary + musicPath, primary + musicPath]);
  assert.match(upstreamError("minimax-music", "音乐生成服务", 504).message, /HTTP 504.*音乐阶段/);
  assert.equal(upstreamError("tokenhub", "文字服务", 524).message, "文字服务暂时没有响应，请稍后重试。");
});

test("replacing saved music retries once on its configured endpoint", async () => {
  const author = user();
  const job = await unscheduled(author.id);
  await generation.runGeneration(job.id);
  const entry = generation.saveGeneration(job.id, author.id);
  const replacement = repo.createDiaryRegeneration(entry.id, author.id, "music", "");
  config.providerMode = "real";
  config.tokenHubBaseUrl = primary;
  const urls: string[] = [];
  globalThis.fetch = async input => {
    urls.push(String(input));
    return urls.length === 1 ? new Response(null, { status: 429 })
      : Response.json({ data: { status: 2, audio: sampleAudio.toString("hex") } });
  };
  assert.equal(await runDiaryRegenerationStage(replacement.id), true);
  assert.equal(await runDiaryRegenerationStage(replacement.id), false);
  assert.equal(repo.getDiaryRegeneration(replacement.id, author.id)?.status, "succeeded");
  assert.notEqual(repo.getDiaryEntry(entry.id, author.id)?.audioAssetId, entry.audioAssetId);
  assert.deepEqual(urls, [primary + musicPath, primary + musicPath]);
});

test("custom gateways keep their address and returned URLs require a trusted credential-free download", async () => {
  config.providerMode = "real";
  const direction = DEFAULT_AGENT_STATE.musicDirection;
  const allowed = "https://127.0.0.1/example.mp3";
  let downloadUrl = allowed;
  let downloads = 0;
  let requests = 0;
  globalThis.fetch = async (input, init) => {
    if (init?.method === "POST") {
      requests++;
      assert.equal(String(input), configuredBase + musicPath);
      assert.equal(init.redirect, "manual");
      return Response.json({ data: { status: 2, audio: downloadUrl } });
    }
    downloads++;
    assert.equal(String(input), allowed);
    assert.equal(init?.redirect, "manual");
    assert.equal(new Headers(init?.headers).has("authorization"), false);
    return new Response(sampleAudio, { headers: { "content-type": "audio/mpeg" } });
  };
  assert.deepEqual((await generateMusic(direction)).buffer, sampleAudio);
  downloadUrl = "https://unknown.example/example.mp3";
  await assert.rejects(generateMusic(direction), /不受信任/);
  assert.deepEqual([requests, downloads], [2, 1]);
});

test("music generation and downloads reject 302 and 307 without following the redirect", async () => {
  config.providerMode = "real";
  const generationUrl = configuredBase + musicPath;
  const downloadUrl = "https://127.0.0.1/example.mp3";
  const redirectUrl = "https://other.example/redirected";
  for (const status of [302, 307]) {
    for (const phase of ["generation", "download"]) {
      const requests: Array<{ url: string; method: string; hasAuthorization: boolean; redirect?: RequestRedirect }> = [];
      globalThis.fetch = async (input, init) => {
        const url = String(input);
        requests.push({ url, method: init?.method ?? "GET", hasAuthorization: new Headers(init?.headers).has("authorization"), redirect: init?.redirect });
        if (phase === "download" && url === generationUrl) {
          return Response.json({ data: { status: 2, audio: downloadUrl } });
        }
        return new Response(null, { status, headers: { location: redirectUrl } });
      };
      await assert.rejects(generateMusic(DEFAULT_AGENT_STATE.musicDirection), (error) =>
        error instanceof ProviderError && error.status === 502 && !error.retryable &&
        error.musicDiagnostic?.upstreamHttpStatus === status && error.message.includes(`重定向（上游 HTTP ${status}）`));
      const expected = [{ url: generationUrl, method: "POST", hasAuthorization: true, redirect: "manual" }];
      if (phase === "download") expected.push({ url: downloadUrl, method: "GET", hasAuthorization: false, redirect: "manual" });
      assert.deepEqual(requests, expected, `${phase} HTTP ${status}`);
    }
  }
});

test("reported upstream HTTP status is the actual response from the music endpoint or download", async () => {
  config.providerMode = "real";
  const downloadUrl = "https://127.0.0.1/example.mp3";
  for (const status of [401, 429, 500, 503, 524]) {
    for (const operation of ["发送音乐生成请求", "下载返回的音频"]) {
      globalThis.fetch = async (_input, init) => {
        if (operation === "下载返回的音频" && init?.method === "POST") return Response.json({ data: { audio: downloadUrl } });
        return new Response("private upstream detail", { status });
      };
      await assert.rejects(generateMusic(DEFAULT_AGENT_STATE.musicDirection), error => {
        assert.ok(error instanceof ProviderError);
        assert.equal(error.musicDiagnostic?.operation, operation);
        assert.equal(error.musicDiagnostic?.upstreamHttpStatus, status);
        assert.equal(error.retryable, operation === "发送音乐生成请求" && status === 429);
        assert.ok(error.message.includes(`上游 HTTP ${status}`));
        assert.doesNotMatch(error.message, /private upstream detail/);
        return true;
      });
    }
  }
});

test("music transport failures reveal only safe native categories and allowlisted cause codes", async () => {
  config.providerMode = "real";
  config.tokenHubBaseUrl = primary;
  const privateText = "https://private.example/song?key=secret-diary-input";
  const withCode = (code: string) => new TypeError("fetch failed", { cause: Object.assign(new Error(privateText), { code }) });
  const cases: Array<[Error, string, number]> = [
    [new TypeError("Illegal invocation: " + privateText), "运行时调用方式无效", 502],
    [new TypeError("Unsupported redirect mode: " + privateText), "运行时拒绝请求", 502],
    [new Error("Cannot perform I/O on behalf of a different request. " + privateText), "跨请求 I/O 受限", 502],
    [withCode("ENOTFOUND"), "DNS 解析失败（ENOTFOUND）", 502],
    [withCode("ERR_TLS_CERT_ALTNAME_INVALID"), "TLS 握手或证书验证失败（ERR_TLS_CERT_ALTNAME_INVALID）", 502],
    [withCode("ECONNRESET"), "连接已断开（ECONNRESET）", 502],
    [new Error("Network connection lost. " + privateText), "连接已断开", 502],
    [new DOMException(privateText, "AbortError"), "请求已中止", 504],
    [new DOMException(privateText, "TimeoutError"), "请求超时", 504],
    [withCode("UND_ERR_CONNECT_TIMEOUT"), "请求超时（UND_ERR_CONNECT_TIMEOUT）", 504],
    [Object.assign(withCode(privateText), { name: privateText }), "TypeError", 502],
  ];
  let sends = 0;
  for (const [failure, label, status] of cases) {
    globalThis.fetch = async () => { sends++; throw failure; };
    await assert.rejects(generateMusic(DEFAULT_AGENT_STATE.musicDirection), error => {
      assert.ok(error instanceof ProviderError);
      assert.equal(error.status, status);
      assert.equal(error.retryable, false);
      assert.equal(error.musicDiagnostic?.transport, label);
      assert.equal(error.musicDiagnostic?.entrance, "主入口");
      assert.equal(error.musicDiagnostic?.operation, "发送音乐生成请求");
      assert.equal(error.musicDiagnostic?.upstreamHttpStatus, undefined);
      assert.match(error.message, /未收到上游 HTTP 响应/);
      assert.ok(error.message.includes(label));
      assert.doesNotMatch(error.message + JSON.stringify(error.musicDiagnostic), /https?:|private\.example|secret-diary-input|local-test-only/);
      return true;
    });
  }
  assert.equal(sends, cases.length);
});

test("music distinguishes local preparation, response streams and URL downloads without exposing their contents", async () => {
  config.providerMode = "real";
  const direction = DEFAULT_AGENT_STATE.musicDirection;
  const privateUrl = "https://127.0.0.1/music?token=private-link";
  const connectionLost = new Error("Network connection lost. " + privateUrl);
  let requests = 0;
  globalThis.fetch = async () => {
    requests++;
    return new Response(new ReadableStream({ start(controller) { controller.error(connectionLost); } }));
  };
  await assert.rejects(generateMusic({ ...direction, instruments: null! }), error =>
    error instanceof ProviderError && error.musicDiagnostic?.operation === "准备音乐参数" && error.musicDiagnostic.transport === "TypeError");
  assert.equal(requests, 0);
  await assert.rejects(generateMusic(direction), error =>
    error instanceof ProviderError && error.musicDiagnostic?.operation === "读取返回的音频数据" &&
    error.musicDiagnostic.transport === "连接已断开" && error.message.includes("已收到上游 HTTP 200"));
  assert.equal(requests, 1);

  globalThis.fetch = async (_input, init) => {
    requests++;
    if (init?.method === "POST") return Response.json({ data: { status: 2, audio: privateUrl } });
    throw connectionLost;
  };
  await assert.rejects(generateMusic(direction), error => {
    assert.ok(error instanceof ProviderError);
    assert.equal(error.musicDiagnostic?.entrance, "自定义入口");
    assert.equal(error.musicDiagnostic?.operation, "下载返回的音频");
    assert.match(error.message, /下载返回的音频失败，连接已断开/);
    assert.match(error.message, /未收到上游 HTTP 响应/);
    assert.doesNotMatch(error.message + JSON.stringify(error.musicDiagnostic), /https?:|127\.0\.0\.1|private-link/);
    return true;
  });
  assert.equal(requests, 3);
});

test("inline audio is decoded across network chunks and only complete successful audio is accepted", async () => {
  config.providerMode = "real";
  const direction = DEFAULT_AGENT_STATE.musicDirection;
  const bytes = Buffer.alloc(256 * 1024 + 5, 0xab);
  bytes.write("ID3");
  const json = Buffer.from(JSON.stringify({ trace_id: "音频", data: { status: 2, audio: bytes.toString("hex") }, base_resp: { status_code: 0 } }));
  let offset = 0;
  globalThis.fetch = async () => new Response(new ReadableStream({
    pull(controller) {
      if (offset >= json.length) { controller.close(); return; }
      const size = offset < 64 ? 1 : 4093;
      controller.enqueue(json.subarray(offset, offset + size));
      offset += size;
    },
  }));
  assert.deepEqual((await generateMusic(direction)).buffer, bytes);
  const audio = sampleAudio.toString("hex");
  globalThis.fetch = async () => Response.json({ data: { status: 1, audio } });
  await assert.rejects(generateMusic(direction), (error) => error instanceof ProviderError && !error.retryable && /完整音频/.test(error.message));
  globalThis.fetch = async () => Response.json({ data: { status: 2, audio }, base_resp: { status_code: 1, status_msg: "untrusted details" } });
  await assert.rejects(generateMusic(direction), (error) => error instanceof ProviderError && error.status === 502 &&
    error.musicDiagnostic?.upstreamHttpStatus === 200 && !/untrusted details|上游 HTTP 502/.test(error.message));
  globalThis.fetch = async () => Response.json({ data: { status: 2, audio: "a".repeat(70001) } });
  await assert.rejects(generateMusic(direction), /音频格式/);
});

test("oversized audio is rejected both with a declared length and while streaming", async () => {
  config.providerMode = "real";
  const direction = DEFAULT_AGENT_STATE.musicDirection;
  globalThis.fetch = async () => new Response(null, { headers: { "content-length": String(52 * 1024 * 1024) } });
  await assert.rejects(generateMusic(direction), /文件过大/);
  const hexChunk = Buffer.alloc(256 * 1024, "a");
  let cancelled = false;
  globalThis.fetch = async () => new Response(new ReadableStream({
    start(controller) { controller.enqueue(Buffer.from('{"data":{"audio":"')); },
    pull(controller) { controller.enqueue(hexChunk); },
    cancel() { cancelled = true; },
  }));
  await assert.rejects(generateMusic(direction), /文件过大/);
  assert.ok(cancelled);
});

import { draftText, type DiaryEntry, type GenerationJob, type MusicDirection } from "@/lib/types";
import { claimActiveSessionForGeneration, createGenerationJob, completeGeneration, failGeneration, getDiaryEntryByGeneration, getGenerationJob, getGenerationRow, getLatestGenerationForSession, getCapacity, mapGeneration, saveDiaryEntry, setGenerationAsset, setGenerationRunning, updateGenerationContent } from "./repositories";
import { submitGenerationJob } from "./generation-queue";
import { getDb } from "./db";
import { HttpError } from "./errors";
import { enforceRateLimit } from "./rate-limit";
import { assertSessionIdle, getSessionSnapshot, markSessionActive, newQuickMusicSession, type QuickMusicPreset } from "./session-service";
import { finalizeDiary, generateCover, generateMusic, ProviderError } from "./providers";
import { removeOrphanedMedia, writeMedia } from "./media";

export function getGeneration(id: string, userId: string): GenerationJob {
  const job = getGenerationJob(id, userId);
  if (!job) throw new HttpError(404, "GENERATION_NOT_FOUND", "生成任务不存在。");
  return job;
}

// Routes and the Worker alarm may be bundled separately within the same isolate.
const runtime = globalThis as typeof globalThis & { __melodayStages?: Map<string, AbortController> };
const activeStages = runtime.__melodayStages ??= new Map<string, AbortController>();

type SessionGenerationInput = {
  sessionId: string; userId: string; musicDirection: MusicDirection;
  feedback?: string | null; parentGenerationId?: string;
};

function createQueuedGeneration(input: SessionGenerationInput): GenerationJob {
  if (!claimActiveSessionForGeneration(input.sessionId, input.userId)) {
    throw new HttpError(409, "SESSION_NOT_ACTIVE", "当前日记不在可生成状态。");
  }
  enforceRateLimit("generation", input.userId, { limit: 6, windowMs: 60 * 60 * 1000 });
  return createGenerationJob(input);
}

export function queueSessionGeneration(input: SessionGenerationInput, onCreate?: (job: GenerationJob) => void) {
  return submitGenerationJob(() => {
    const job = createQueuedGeneration(input);
    onCreate?.(job);
    return onCreate ? getGeneration(job.id, input.userId) : job;
  }, runGeneration);
}

export function beginQuickGeneration(userId: string, preset: QuickMusicPreset) {
  return submitGenerationJob(() => {
    const session = newQuickMusicSession(userId, preset);
    return createQueuedGeneration({ sessionId: session.id, userId, musicDirection: session.state.musicDirection });
  }, runGeneration);
}

export function beginGeneration(sessionId: string, userId: string, feedback: string | null = null) {
  assertSessionIdle(sessionId);
  const session = getSessionSnapshot(sessionId, userId);
  if (!session) throw new HttpError(404, "SESSION_NOT_FOUND", "这段临时日记已经结束了。");
  if (session.status === "generating") {
    const existing = getLatestGenerationForSession(sessionId, userId);
    if (existing && (existing.status === "queued" || existing.status === "running")) return existing;
  }
  if (session.status !== "active") throw new HttpError(409, "SESSION_NOT_ACTIVE", "当前日记不在可生成状态。");
  if (!draftText(session.draft).trim()) throw new HttpError(400, "EMPTY_DIARY", "先写下一点今天的故事，再开始生成吧。");
  return queueSessionGeneration({ sessionId, userId, feedback, musicDirection: session.state.musicDirection });
}

export function beginRegeneration(generationId: string, userId: string, feedback: string) {
  const parent = getGeneration(generationId, userId);
  if (parent.status !== "succeeded") throw new HttpError(409, "GENERATION_NOT_READY", "当前卡片还不能重新生成。");
  assertSessionIdle(parent.sessionId);
  return queueSessionGeneration({ sessionId: parent.sessionId, userId, parentGenerationId: parent.id, feedback, musicDirection: parent.musicDirection });
}

export function retryGeneration(id: string, userId: string) {
  const job = getGeneration(id, userId);
  if (job.status !== "failed" && job.status !== "cancelled") throw new HttpError(409, "GENERATION_NOT_FAILED", "当前任务无需重试。");
  assertSessionIdle(job.sessionId);
  const session = getSessionSnapshot(job.sessionId, userId);
  if (!session || (session.status !== "active" && session.status !== "generating")) throw new HttpError(409, "SESSION_NOT_ACTIVE", "这段临时日记已经结束了。");
  const latest = getLatestGenerationForSession(job.sessionId, userId);
  if (latest?.parentGenerationId === job.id) return latest;
  if (latest?.id !== job.id) throw new HttpError(409, "GENERATION_SUPERSEDED", "请打开最新的任务继续。");
  return queueSessionGeneration({ sessionId: job.sessionId, userId, musicDirection: job.musicDirection, feedback: job.feedback, parentGenerationId: job.id }, next => {
    // Historical failed jobs cleared their audio even if failure occurred at the cover stage.
    if (job.body && job.body !== draftText(session.draft)) return;
    const stage = job.stage === "cover" && !job.audioAssetId ? "music" : job.stage;
    getDb().prepare("UPDATE generation_jobs SET stage = ?, title = ?, title_options_json = ?, summary = ?, body = ?, audio_asset_id = ? WHERE id = ?")
      .run(stage, job.title, JSON.stringify(job.titleOptions ?? [job.title]), job.summary, job.body, job.audioAssetId, next.id);
  });
}

export function cancelGeneration(id: string, userId: string) {
  const db = getDb();
  const result = db.transaction(() => {
    const job = getGeneration(id, userId);
    if (job.status === "cancelled") return job;
    if (job.status !== "queued" && job.status !== "running") throw new HttpError(409, "GENERATION_ALREADY_FINISHED", "该任务已经结束。");
    const now = new Date().toISOString();
    // Existing databases constrain status to four values. The timestamp distinguishes an explicit cancellation.
    db.prepare("UPDATE generation_jobs SET status = 'failed', cancelled_at = ?, updated_at = ?, error_message = NULL WHERE id = ?").run(now, now, id);
    markSessionActive(job.sessionId, userId);
    return getGeneration(id, userId);
  })();
  activeStages.get(id)?.abort();
  return result;
}

export async function runGeneration(jobId: string): Promise<void> {
  while (await runGenerationStage(jobId)) { /* run the persisted next stage */ }
}

function queueNextStage(id: string, stage: "music" | "cover"): void {
  getDb().prepare("UPDATE generation_jobs SET status = 'queued', stage = ?, stage_attempts = 0, error_message = NULL, updated_at = ? WHERE id = ?")
    .run(stage, new Date().toISOString(), id);
}

// A Durable Object alarm handles one provider call per job. A cancelled task must never
// publish its late result or release a session claimed by a newer job.
export async function runGenerationStage(jobId: string): Promise<boolean> {
  const row = getGenerationRow(jobId);
  if (!row || !["queued", "running"].includes(row.status) || activeStages.has(jobId)) return false;
  const db = getDb();
  const controller = new AbortController();
  activeStages.set(jobId, controller);
  const stillRunning = () => getGenerationRow(jobId)?.status === "running";
  try {
    if (row.status === "running") throw new HttpError(503, "GENERATION_INTERRUPTED", "服务重启中断了本阶段，可以从这里继续。");
    if (!setGenerationRunning(jobId)) return false;
    if (row.stage === "finalizing") {
      const session = getSessionSnapshot(row.session_id, row.user_id);
      if (!session || session.status !== "generating") throw new HttpError(409, "SESSION_ENDED", "临时日记已经结束。");
      const card = await finalizeDiary({ draftText: draftText(session.draft), state: session.state, feedback: row.feedback }, controller.signal);
      if (!stillRunning()) return false;
      db.transaction(() => {
        updateGenerationContent(jobId, card);
        queueNextStage(jobId, "music");
      })();
      return true;
    }

    const card = mapGeneration(row);
    const music = row.stage === "music";
    const parent = music && row.parent_generation_id ? getGenerationRow(row.parent_generation_id) : null;
    const retryingTimeout = parent?.stage === "music" && /HTTP (504|524)/.test(parent.error_message ?? "");
    const useDownload = retryingTimeout ? row.stage_attempts === 0 : row.stage_attempts > 0;
    const file = music ? await generateMusic(card.musicDirection, controller.signal, useDownload ? "url" : "hex")
      : await generateCover({ title: card.title, summary: card.summary, body: card.body, direction: card.musicDirection }, controller.signal);
    if (!stillRunning()) return false;
    const asset = await writeMedia(music ? "audio" : "cover", row.user_id, file.buffer, file.mimeType, file.extension);
    if (!stillRunning()) return false;
    db.transaction(() => {
      setGenerationAsset(jobId, music ? "audio" : "cover", asset);
      if (music) queueNextStage(jobId, "cover");
      else {
        completeGeneration(jobId);
        markSessionActive(row.session_id, row.user_id);
      }
    })();
    return music;
  } catch (error) {
    if (!stillRunning()) return false;
    if (error instanceof ProviderError) console.warn("[meloday] generation provider failure", { jobId, stage: row.stage, provider: error.provider, status: error.status, attempt: row.stage_attempts + 1, ...error.musicDiagnostic });
    if (error instanceof ProviderError && error.retryable && row.stage_attempts < 1) {
      db.prepare("UPDATE generation_jobs SET status = 'queued', error_message = ?, updated_at = ? WHERE id = ?")
        .run("服务暂时没有响应，正在自动重试本阶段。", new Date().toISOString(), jobId);
      return true;
    }
    db.transaction(() => {
      failGeneration(jobId, error instanceof HttpError ? error.message : "生成暂时遇到问题，可以从当前阶段重试。");
      markSessionActive(row.session_id, row.user_id);
    })();
    if (!(error instanceof HttpError)) console.error("[meloday] generation failed", jobId, row.stage, error instanceof Error ? error.name : "unknown");
    await removeOrphanedMedia().catch(() => undefined);
    return false;
  } finally {
    activeStages.delete(jobId);
  }
}

export function saveGeneration(generationId: string, userId: string, title?: string): DiaryEntry {
  const job = getGeneration(generationId, userId);
  if (job.status !== "succeeded") throw new HttpError(409, "GENERATION_NOT_READY", "生成完成后才能保存。");
  const existing = getDiaryEntryByGeneration(generationId, userId);
  if (existing) return existing;
  assertSessionIdle(job.sessionId);
  const session = getSessionSnapshot(job.sessionId, userId);
  if (!session || session.status !== "active") throw new HttpError(409, "SESSION_NOT_ACTIVE", "请等待当前任务完成，或在日记本中打开已保存的日记。");
  const capacity = getCapacity(userId);
  if (capacity.used >= capacity.limit) throw new HttpError(409, "CAPACITY_REACHED", `日记容量已用满（${capacity.limit} 篇）。扩容入口暂未开放。`);
  return saveDiaryEntry({ userId, generationId, title: title ?? job.title, summary: job.summary, body: job.body, musicDirection: job.musicDirection, audioAssetId: job.audioAssetId, coverAssetId: job.coverAssetId });
}

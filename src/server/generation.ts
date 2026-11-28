import { draftText, type DiaryEntry, type GenerationJob } from "@/lib/types";
import { createGenerationJob, completeGeneration, failGeneration, getDiaryEntryByGeneration, getGenerationJob, getGenerationRow, getCapacity, mapGeneration, saveDiaryEntry, setGenerationAsset, setGenerationRunning, updateGenerationContent } from "./repositories";
import { submitGenerationJob } from "./generation-queue";
import { getDb } from "./db";
import { HttpError } from "./errors";
import { enforceRateLimit } from "./rate-limit";
import { assertSessionIdle, getSessionSnapshot, markSessionActive, markSessionGenerating } from "./session-service";
import { finalizeDiary, generateCover, generateMusic } from "./providers";
import { removeOrphanedMedia, writeMedia } from "./media";

export function getGeneration(id: string, userId: string): GenerationJob {
  const job = getGenerationJob(id, userId);
  if (!job) throw new HttpError(404, "GENERATION_NOT_FOUND", "生成任务不存在。");
  return job;
}

export function beginGeneration(sessionId: string, userId: string, feedback: string | null = null) {
  const session = getSessionSnapshot(sessionId, userId);
  if (!session) throw new HttpError(404, "SESSION_NOT_FOUND", "这段临时日记已经结束了。");
  if (session.status !== "active") throw new HttpError(409, "SESSION_NOT_ACTIVE", "当前日记不在可生成状态。");
  if (!draftText(session.draft).trim()) throw new HttpError(400, "EMPTY_DIARY", "先写下一点今天的故事，再开始生成吧。");
  enforceRateLimit("generation", userId, { limit: 6, windowMs: 60 * 60 * 1000 });
  return submitGenerationJob(() => {
    markSessionGenerating(sessionId, userId);
    return createGenerationJob({ sessionId, userId, feedback, musicDirection: session.state.musicDirection });
  }, runGeneration);
}

export function beginRegeneration(generationId: string, userId: string, feedback: string) {
  const parent = getGeneration(generationId, userId);
  if (parent.status !== "succeeded") throw new HttpError(409, "GENERATION_NOT_READY", "当前卡片还不能重新生成。");
  const session = getSessionSnapshot(parent.sessionId, userId);
  if (!session || session.status === "completed" || session.status === "abandoned" || session.status === "expired") throw new HttpError(404, "SESSION_NOT_FOUND", "临时日记已经结束，无法重新生成。");
  enforceRateLimit("generation", userId, { limit: 6, windowMs: 60 * 60 * 1000 });
  return submitGenerationJob(() => {
    markSessionGenerating(parent.sessionId, userId);
    return createGenerationJob({ sessionId: parent.sessionId, userId, parentGenerationId: parent.id, feedback, musicDirection: parent.musicDirection });
  }, runGeneration);
}

async function runGeneration(jobId: string): Promise<void> {
  // The local Node queue owns this task through all three provider calls.
  while (await runGenerationStage(jobId)) { /* continue with the persisted next stage */ }
}

function queueNextStage(id: string, stage: "music" | "cover"): void {
  getDb().prepare("UPDATE generation_jobs SET status = 'queued', stage = ?, updated_at = ? WHERE id = ?")
    .run(stage, new Date().toISOString(), id);
}

// A Durable Object alarm handles one provider call per job so a slow request fits
// the event duration limit. Completed stages and their outputs commit together.
export async function runGenerationStage(jobId: string): Promise<boolean> {
  const row = getGenerationRow(jobId);
  if (!row || row.status === "succeeded" || row.status === "failed") return false;
  const db = getDb();
  try {
    if (row.status === "running") throw new Error("服务重启时生成被中断，请重新生成。");
    setGenerationRunning(jobId);
    if (row.stage === "finalizing") {
      const session = getSessionSnapshot(row.session_id, row.user_id);
      if (!session || session.status !== "generating") throw new Error("临时日记已经结束。");
      const card = await finalizeDiary({ draftText: draftText(session.draft), state: session.state, feedback: row.feedback });
      db.transaction(() => {
        updateGenerationContent(jobId, card);
        queueNextStage(jobId, "music");
      })();
      return true;
    }

    const card = mapGeneration(row);
    if (row.stage === "music") {
      const music = await generateMusic(card.musicDirection);
      const asset = await writeMedia("audio", row.user_id, music.buffer, music.mimeType, music.extension);
      db.transaction(() => {
        setGenerationAsset(jobId, "audio", asset);
        queueNextStage(jobId, "cover");
      })();
      return true;
    }

    const cover = await generateCover({ title: card.title, summary: card.summary, body: card.body, direction: card.musicDirection });
    const asset = await writeMedia("cover", row.user_id, cover.buffer, cover.mimeType, cover.extension);
    db.transaction(() => {
      setGenerationAsset(jobId, "cover", asset);
      completeGeneration(jobId);
      markSessionActive(row.session_id, row.user_id);
    })();
  } catch (error) {
    db.transaction(() => {
      failGeneration(jobId, error instanceof Error ? error.message : "生成失败，请稍后重试。");
      if (getSessionSnapshot(row.session_id, row.user_id)?.status === "generating") markSessionActive(row.session_id, row.user_id);
    })();
    await removeOrphanedMedia().catch(() => undefined);
  }
  return false;
}

export function saveGeneration(generationId: string, userId: string): DiaryEntry {
  const job = getGeneration(generationId, userId);
  if (job.status !== "succeeded") throw new HttpError(409, "GENERATION_NOT_READY", "生成完成后才能保存。");
  const existing = getDiaryEntryByGeneration(generationId, userId);
  if (existing) return existing;
  assertSessionIdle(job.sessionId);
  const session = getSessionSnapshot(job.sessionId, userId);
  if (!session || session.status !== "active") throw new HttpError(409, "SESSION_NOT_ACTIVE", "请等待当前任务完成，或在日记本中打开已保存的日记。");
  const capacity = getCapacity(userId);
  if (capacity.used >= capacity.limit) throw new HttpError(409, "CAPACITY_REACHED", `日记容量已用满（${capacity.limit} 篇）。扩容入口暂未开放。`);
  return saveDiaryEntry({ userId, generationId, title: job.title, summary: job.summary, body: job.body, musicDirection: job.musicDirection, audioAssetId: job.audioAssetId, coverAssetId: job.coverAssetId });
}

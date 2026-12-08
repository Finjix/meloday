import { submitGenerationJob } from "./generation-queue";
import { getDb } from "./db";
import { HttpError } from "./errors";
import { enforceRateLimit } from "./rate-limit";
import { createDiaryRegeneration, getDiaryEntry, getDiaryRegeneration, replaceDiaryAsset, setDiaryRegenerationAsset, setDiaryRegenerationStatus } from "./repositories";
import { generateCover, generateMusic, ProviderError } from "./providers";
import { removeOrphanedMedia, writeMedia } from "./media";

export function beginDiaryRegeneration(entryId: string, userId: string, kind: "music" | "cover", feedback: string) {
  if (feedback.length > 500) throw new HttpError(400, "FEEDBACK_TOO_LONG", "补充要求不能超过 500 字。");
  enforceRateLimit("generation", userId, { limit: 6, windowMs: 60 * 60 * 1000 });
  return submitGenerationJob(() => createDiaryRegeneration(entryId, userId, kind, feedback), runDiaryRegeneration);
}

export async function runDiaryRegeneration(jobId: string): Promise<void> {
  while (await runDiaryRegenerationStage(jobId)) { /* retry a temporary provider failure */ }
}

export async function runDiaryRegenerationStage(jobId: string): Promise<boolean> {
  const db = getDb();
  const job = db.prepare("SELECT entry_id, user_id, kind, feedback, status, attempts, source_updated_at FROM diary_regeneration_jobs WHERE id = ?")
    .get(jobId) as { entry_id: string; user_id: string; kind: "music" | "cover"; feedback: string; status: string; attempts: number; source_updated_at: string | null } | undefined;
  if (!job || job.status === "succeeded" || job.status === "failed") return false;
  const { entry_id: entryId, user_id: userId, kind, feedback } = job;
  try {
    if (job.status === "running") throw new HttpError(503, "GENERATION_INTERRUPTED", "服务重启中断了生成，可以再试一次。");
    db.prepare("UPDATE diary_regeneration_jobs SET status = 'running', attempts = attempts + 1, updated_at = ? WHERE id = ?").run(new Date().toISOString(), jobId);
    const entry = getDiaryEntry(entryId, userId);
    if (!entry) throw new HttpError(404, "DIARY_NOT_FOUND", "这一页已被删除。");
    if (job.source_updated_at && job.source_updated_at !== entry.updatedAt) throw new HttpError(409, "DIARY_CHANGED", "这一页刚刚更新过，请重新生成。");
    const direction = feedback ? { ...entry.musicDirection, mood: `${entry.musicDirection.mood}；补充要求：${feedback}` } : entry.musicDirection;
    const generated = kind === "music" ? await generateMusic(direction, undefined, job.attempts > 0 ? "url" : "hex") : await generateCover({
      title: entry.title, summary: feedback ? `${entry.summary}。补充要求：${feedback}` : entry.summary,
      body: entry.body, direction: entry.musicDirection,
    });
    const assetId = await writeMedia(kind === "music" ? "audio" : "cover", userId, generated.buffer, generated.mimeType, generated.extension);
    db.transaction(() => {
      setDiaryRegenerationAsset(jobId, assetId);
      replaceDiaryAsset(entryId, userId, kind, assetId, entry.updatedAt);
      setDiaryRegenerationStatus(jobId, "succeeded");
    })();
  } catch (error) {
    if (error instanceof ProviderError) console.warn("[meloday] diary regeneration provider failure", { jobId, kind, provider: error.provider, status: error.status, attempt: job.attempts + 1, ...error.musicDiagnostic });
    if (error instanceof ProviderError && error.retryable && job.attempts < 1) {
      setDiaryRegenerationStatus(jobId, "queued", "服务暂时没有响应，正在自动重试。");
      return true;
    }
    setDiaryRegenerationStatus(jobId, "failed", error instanceof HttpError ? error.message : "生成失败，请稍后再试。");
    await removeOrphanedMedia().catch(() => undefined);
  }
  return false;
}

export function readDiaryRegeneration(id: string, userId: string) {
  const job = getDiaryRegeneration(id, userId);
  if (!job) throw new HttpError(404, "REGENERATION_NOT_FOUND", "生成任务不存在。");
  return job;
}

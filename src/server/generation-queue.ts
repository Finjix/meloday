import { config } from "./config";
import { getDb } from "./db";
import { getDurableStorage } from "./durable-runtime";
import { runGenerationStage } from "./generation";
import { runDiaryRegeneration } from "./diary-regeneration";
import { HttpError } from "./errors";

const pending: Array<() => Promise<void>> = [];
let running = 0;

export function assertGenerationQueueCapacity(): void {
  let active = running + pending.length;
  if (getDurableStorage()) {
    const row = getDb().prepare(`
      SELECT (SELECT count(*) FROM generation_jobs WHERE status IN ('queued', 'running'))
           + (SELECT count(*) FROM diary_regeneration_jobs WHERE status IN ('queued', 'running')) AS count
    `).get() as { count: number };
    active = row.count;
  }
  if (active >= config.generationMaxConcurrent + config.generationQueueLimit) {
    throw new HttpError(503, "GENERATION_QUEUE_FULL", "当前生成任务较多，请稍后再试。");
  }
}

export function enqueueGenerationTask(task: () => Promise<void>): void {
  pending.push(task);
  drain();
}

function drain(): void {
  while (running < config.generationMaxConcurrent && pending.length) {
    const task = pending.shift()!;
    running += 1;
    void Promise.resolve().then(task).catch((error) => {
      console.error("[meloday] generation task failed", error instanceof Error ? error.message : "unknown error");
    }).finally(() => {
      running -= 1;
      drain();
    });
  }
}

// Persist the job and its wake-up together. An acknowledged job survives an isolate restart.
export function submitGenerationJob<T extends { id: string }>(create: () => T, run: (id: string) => Promise<void>): T | Promise<T> {
  const storage = getDurableStorage();
  if (storage) {
    return storage.transaction(async () => {
      assertGenerationQueueCapacity();
      const job = create();
      await storage.setAlarm(Date.now());
      return job;
    });
  }
  assertGenerationQueueCapacity();
  const job = getDb().transaction(create)();
  enqueueGenerationTask(() => run(job.id));
  return job;
}

type PendingJob = { id: string; kind: "generation" | "regeneration" };

function nextJobs(limit: number): PendingJob[] {
  return getDb().prepare(`
    SELECT id, 'generation' AS kind, created_at FROM generation_jobs WHERE status IN ('queued', 'running')
    UNION ALL
    SELECT id, 'regeneration' AS kind, created_at FROM diary_regeneration_jobs WHERE status IN ('queued', 'running')
    ORDER BY created_at, id LIMIT ?
  `).all(limit) as PendingJob[];
}

export async function runGenerationQueueAlarm(schedule: (at: number) => Promise<void>): Promise<void> {
  const jobs = nextJobs(config.generationMaxConcurrent);
  if (!jobs.length) return;
  // Only one alarm runs per object. A previously running stage was interrupted during a
  // potentially billable provider call. Its handler reports failure instead of duplicating it.
  const results = await Promise.allSettled(jobs.map(job =>
    job.kind === "generation" ? runGenerationStage(job.id) : runDiaryRegeneration(job.id)
  ));
  const failure = results.find(result => result.status === "rejected");
  if (failure) throw failure.reason;
  if (nextJobs(1).length) await schedule(Date.now());
}

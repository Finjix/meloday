"use client";

import Image from "next/image";

import Link from "next/link";
import { useEffect, useState } from "react";
import { apiFetch, formatDate, formatTime } from "@/lib/client";
import type { GenerationJob } from "@/lib/types";
import { useAuth } from "./AuthContext";
import "./creation.css";

const stages = { finalizing: "整理日记", music: "生成音乐", cover: "生成封面", complete: "完成" };

export function generationPending(job: GenerationJob | null): boolean {
  return job?.status === "queued" || job?.status === "running";
}

export function generationLabel(job: GenerationJob): string {
  if (job.status === "succeeded") return "已完成，待保存";
  if (job.status === "failed") return `${stages[job.stage]}失败`;
  if (job.status === "cancelled") return "已取消";
  return job.status === "queued" ? `等待${stages[job.stage]}` : `正在${stages[job.stage]}`;
}

export function changeGeneration(jobId: string, action: "cancel" | "retry") {
  const url = `/api/generations/${encodeURIComponent(jobId)}`;
  return action === "cancel" ? apiFetch<GenerationJob>(url, { method: "DELETE" }) : apiFetch<GenerationJob>(`${url}/retry`, { method: "POST" });
}

export function GenerationTasks() {
  const { user } = useAuth();
  return user ? <TaskList key={user.id} /> : null;
}

function TaskList() {
  const [jobs, setJobs] = useState<GenerationJob[]>([]);
  const [readError, setReadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let loading = false;
    const load = async () => {
      if (loading || document.hidden) return;
      loading = true;
      clearTimeout(timer);
      let poll = true;
      try {
        const next = await apiFetch<GenerationJob[]>("/api/generations", { signal: controller.signal });
        if (controller.signal.aborted) return;
        setJobs(next);
        setReadError("");
        poll = next.some(generationPending);
      } catch {
        if (!controller.signal.aborted) setReadError("暂时无法读取生成任务。");
      } finally {
        loading = false;
        if (!controller.signal.aborted && poll) timer = setTimeout(load, 5000);
      }
    };
    void load();
    window.addEventListener("focus", load);
    document.addEventListener("visibilitychange", load);
    return () => {
      controller.abort();
      clearTimeout(timer);
      window.removeEventListener("focus", load);
      document.removeEventListener("visibilitychange", load);
    };
  }, [revision]);

  const change = async (job: GenerationJob, action: "cancel" | "retry") => {
    setActionError("");
    setBusyId(job.id);
    try {
      const changed = await changeGeneration(job.id, action);
      setJobs((current) => current.map((item) => item.id === job.id ? changed : item));
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "任务状态更新失败。");
    } finally {
      setBusyId(null);
      setRevision((current) => current + 1);
    }
  };

  if (!jobs.length && !readError && !actionError) return null;
  return <section className="diary-review-panel generation-tasks" aria-label="生成任务">
    <h2>生成任务</h2>
    {readError && <p role="status">{readError} <button type="button" className="text-button" onClick={() => setRevision((current) => current + 1)}>刷新</button></p>}
    {actionError && <p role="alert">{actionError}</p>}
    <ul>{jobs.map((job) => <li key={job.id}>
      <div className="generation-task-copy">
        <strong>{job.title || "音乐日记"}</strong>
        {/* Mobile-only waveform beside the title; the desktop frame has none here. */}
        <Image className="generation-task-wave" width={58} height={18} unoptimized src="/brand/wave-mini-card.svg" alt="" aria-hidden="true" />
        <small>{formatDate(job.createdAt)} {formatTime(job.createdAt)} · {generationLabel(job)}</small>
        {job.errorMessage && (generationPending(job) || job.status === "failed") && <small>{job.errorMessage}</small>}
      </div>
      <div className="generation-task-actions">
        {generationPending(job) && <button type="button" className="button button-ghost" disabled={busyId !== null} onClick={() => void change(job, "cancel")}>取消生成</button>}
        {job.status === "failed" && <button type="button" className="button button-ghost" disabled={busyId !== null} onClick={() => void change(job, "retry")}>重试</button>}
        <Link className="button button-ghost" href={{ pathname: "/", query: { session: job.sessionId, ...(job.status === "succeeded" && { result: job.id }) } }}>{job.status === "succeeded" ? "查看成品" : "打开草稿"}</Link>
      </div>
    </li>)}</ul>
  </section>;
}

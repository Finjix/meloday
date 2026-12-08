"use client";

import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { apiFetch, ApiClientError, formatDate, mediaUrl } from "@/lib/client";
import { MAX_DIARY_BODY_LENGTH, type DiaryEntry, type DiaryRegeneration, type DiaryRevision } from "@/lib/types";
import { describeMood } from "@/lib/diary-mood";
import { validateImageFile } from "@/lib/image-file";
import { AudioPlayer } from "./AudioPlayer";
import { ConfirmDialog } from "./ConfirmDialog";
import { ImagePreview } from "./ImagePreview";
import { AppIcon } from "./AppIcon";
import { ShareDiaryButton } from "./ShareDiaryButton";
import { VinylArt } from "./VinylArt";

const revisionLabels: Record<DiaryRevision["reason"], string> = {
  edit: "文字或照片修改前", music: "音乐更新前", cover: "封面更新前", restore: "恢复版本前",
};

export function DiaryDetail({ id }: { id: string }) {
  const router = useRouter();
  const photoInput = useRef<HTMLInputElement>(null);
  const [entry, setEntry] = useState<DiaryEntry | null>(null);
  const [revisions, setRevisions] = useState<DiaryRevision[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({ title: "", summary: "", body: "", updatedAt: "" });
  const [feedback, setFeedback] = useState("");
  const [job, setJob] = useState<DiaryRegeneration | null>(null);
  const [error, setError] = useState("");
  const [progressError, setProgressError] = useState("");
  const [playing, setPlaying] = useState(false);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    const [nextEntry, nextRevisions] = await Promise.all([
      apiFetch<DiaryEntry | null>(`/api/diaries/${id}`, { signal }),
      apiFetch<DiaryRevision[]>(`/api/diaries/${id}/revisions`, { signal }),
    ]);
    if (signal?.aborted) return;
    setEntry(nextEntry);
    setRevisions(nextRevisions);
  }, [id]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void refresh(signal).catch(err => {
      if (!signal.aborted) setError(err instanceof Error ? err.message : "这一页暂时打不开。");
    }).finally(() => { if (!signal.aborted) setLoading(false); });
    void apiFetch<DiaryRegeneration | null>(`/api/diaries/${id}/regenerate`, { signal }).then(latest => {
      if (!signal.aborted) setJob(latest);
    }).catch(() => { if (!signal.aborted) setProgressError("无法读取生成进度。"); });
    return () => controller.abort();
  }, [id, refresh]);

  const jobId = job?.id;
  const generating = job?.status === "queued" || job?.status === "running";
  useEffect(() => {
    if (!jobId || !generating) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const next = await apiFetch<DiaryRegeneration>(`/api/diary-regenerations/${jobId}`, { signal });
        if (next.status === "succeeded") await refresh(signal);
        if (signal.aborted) return;
        setJob(next);
        setProgressError("");
        if (next.status !== "queued" && next.status !== "running") return;
      } catch {
        if (signal.aborted) return;
        setProgressError("进度连接暂时中断，正在重连。");
      }
      timer = setTimeout(poll, 2000);
    };
    timer = setTimeout(poll, 1300);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [jobId, generating, refresh]);

  const saveText = async () => {
    if (!entry) return;
    setBusy(true); setError("");
    try {
      const next = await apiFetch<DiaryEntry>(`/api/diaries/${id}`, { method: "PATCH", body: JSON.stringify({ ...form, updatedAt: entry.updatedAt }) });
      setEntry(next); setEditing(false);
      setRevisions(await apiFetch<DiaryRevision[]>(`/api/diaries/${id}/revisions`));
    } catch (err) {
      setError(err instanceof Error ? err.message : "修改没有保存成功。");
      if (err instanceof ApiClientError && err.code === "DIARY_CHANGED") await refresh().catch(() => undefined);
    }
    finally { setBusy(false); }
  };

  const regenerate = async (kind: "music" | "cover") => {
    setBusy(true); setError("");
    try {
      setJob(await apiFetch<DiaryRegeneration>(`/api/diaries/${id}/regenerate`, {
        method: "POST", body: JSON.stringify({ kind, feedback: feedback.trim() }),
      }));
    } catch (err) { setError(err instanceof Error ? err.message : "暂时无法开始生成。"); }
    finally { setBusy(false); }
  };

  const restore = async (revisionId: string) => {
    setBusy(true); setError("");
    try {
      await apiFetch<DiaryEntry>(`/api/diaries/${id}/revisions/${revisionId}/restore`, { method: "POST" });
      await refresh();
      setEditing(false);
    } catch (err) { setError(err instanceof Error ? err.message : "这个版本暂时无法恢复。"); }
    finally { setBusy(false); }
  };

  const upload = async (file: File) => {
    const invalid = validateImageFile(file, "photo");
    if (invalid) {
      setError(invalid);
      if (photoInput.current) photoInput.current.value = "";
      return;
    }
    const formData = new FormData(); formData.set("photo", file);
    setBusy(true); setError("");
    try {
      await apiFetch<DiaryEntry>(`/api/diaries/${id}/photo`, { method: "POST", body: formData });
      await refresh();
    } catch (err) { setError(err instanceof Error ? err.message : "照片上传失败。"); }
    finally { setBusy(false); if (photoInput.current) photoInput.current.value = ""; }
  };

  const removePhoto = async () => {
    setBusy(true); setError("");
    try { await apiFetch(`/api/diaries/${id}/photo`, { method: "DELETE" }); await refresh(); }
    catch (err) { setError(err instanceof Error ? err.message : "照片移除失败。"); }
    finally { setBusy(false); }
  };

  const remove = async () => {
    setBusy(true); setError("");
    try { await apiFetch(`/api/diaries/${id}`, { method: "DELETE" }); router.replace("/diary"); }
    catch (err) { setError(err instanceof Error ? err.message : "删除失败。"); setConfirmOpen(false); setBusy(false); }
  };

  if (loading) return <div className="page-scroll loading-panel"><span className="loading-orbit" />正在打开这一页…</div>;
  if (!entry) return <div className="page-scroll detail-page"><div className="notice">{error || "找不到这一页。"}</div><Link href="/diary" className="button button-primary">回到日记本</Link></div>;
  const cover = mediaUrl(entry.coverAssetId);
  const audio = mediaUrl(entry.audioAssetId);
  const photo = mediaUrl(entry.photoAssetId);
  const mood = describeMood(entry.musicDirection.mood);

  return <div className="page-scroll detail-page">
    <div className="detail-actions detail-actions-top">
      <Link href="/diary" className="button button-ghost"><AppIcon name="arrowLeft" />日记本</Link>
      <button className="button button-ghost danger-border detail-delete-button" onClick={() => setConfirmOpen(true)} disabled={busy} aria-label="删除这一页" title="删除这一页"><AppIcon name="trash" /></button>
      <ShareDiaryButton entry={entry} onChange={setEntry} disabled={busy} />
    </div>
    {error && <div className="notice" role="alert">{error}</div>}
    <article className="saved-card">
      <div className="saved-cover saved-cover--stage">
        {/* Stage decoration: mist wash, positioning ring, level ticks, wave. The
            desktop frame has none of these, so CSS hides it above 600px. */}
        <Image className="saved-cover__stage" width={351} height={316} unoptimized src="/brand/vinyl-stage.svg" alt="" aria-hidden="true" />
        <div className="saved-cover__disc">{cover ? <ImagePreview src={cover} alt="音乐日记封面" className="image-preview-fill"><div className={`vinyl-platter ${playing ? "vinyl-platter--spinning" : "vinyl-platter--paused"}`}><VinylArt src={cover} alt="音乐日记封面" /></div></ImagePreview> : <div className="cover-placeholder"><AppIcon name="disc" /></div>}</div>
      </div>
      <div className="saved-main"><span className="eyebrow">{formatDate(entry.createdAt)}</span><h1>{entry.title}</h1><p className="saved-summary">{entry.summary}</p>
        {entry.musicDirection.mood && <details><summary>音乐心情 · {mood.primary}{mood.intensity && `（${mood.intensity}）`}</summary>
          <p>{entry.musicDirection.mood}</p>
        </details>}
        {audio && <AudioPlayer src={audio} onPlayingChange={setPlaying} />}</div>
    </article>

    <section className="diary-editor-panel" aria-label="日记正文与编辑">
      <div className="diary-section-heading"><h2>日记正文</h2><button className="button button-ghost" type="button" onClick={() => { setForm({ title: entry.title, summary: entry.summary, body: entry.body, updatedAt: entry.updatedAt }); setEditing(!editing); }} disabled={busy}><AppIcon name={editing ? "close" : "edit"} />{editing ? "取消" : "编辑文字"}</button></div>
      {editing ? <form onSubmit={(event) => { event.preventDefault(); void saveText(); }} className="diary-edit-form">
        <label>标题<input value={form.title} maxLength={100} required onChange={(event) => setForm({ ...form, title: event.target.value })} /></label>
        <label>摘要<textarea value={form.summary} maxLength={300} rows={2} onChange={(event) => setForm({ ...form, summary: event.target.value })} /></label>
        <label>正文<textarea value={form.body} maxLength={Math.max(MAX_DIARY_BODY_LENGTH, entry.body.length)} rows={9} required onChange={(event) => setForm({ ...form, body: event.target.value })} /></label>
        {form.updatedAt !== entry.updatedAt && <details open><summary>查看已保存的最新版本</summary>
          <strong>{entry.title}</strong><p>{entry.summary}</p><p className="diary-body-text">{entry.body}</p>
        </details>}
        <button className="button button-primary" disabled={busy} type="submit"><AppIcon name="check" />{busy ? "正在保存…" : form.updatedAt !== entry.updatedAt ? "确认用我的文字覆盖" : "保存修改"}</button>
      </form> : <p className="diary-body-text">{entry.body}</p>}
    </section>

    <section className="diary-editor-panel" aria-label="这一天的照片">
      <div className="diary-section-heading"><h2>私人照片</h2><button className="button button-ghost" type="button" disabled={busy} onClick={() => photoInput.current?.click()}><AppIcon name="photo" />{photo ? "换一张" : "添加照片"}</button></div>
      <input ref={photoInput} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(event) => { const file = event.target.files?.[0]; if (file) void upload(file); }} />
      {photo && <><div className="diary-private-photo"><Image src={photo} alt="这一天的照片" fill sizes="(max-width: 700px) 100vw, 520px" unoptimized /></div><button className="button button-ghost" disabled={busy} type="button" onClick={() => void removePhoto()}>移除照片</button></>}
    </section>

    <section className="diary-editor-panel" aria-label="重新生成">
      <div className="diary-section-heading"><h2>重新生成</h2></div>
      <label className="diary-feedback-label">想调整的感觉（可选）<input value={feedback} maxLength={500} onChange={(event) => setFeedback(event.target.value)} placeholder="例如：更轻盈一些，像雨后的早晨" /></label>
      <div className="diary-edit-actions"><button className="button button-ghost" disabled={busy || generating} onClick={() => void regenerate("music")}><AppIcon name="music" />重做音乐</button><button className="button button-ghost" disabled={busy || generating} onClick={() => void regenerate("cover")}><AppIcon name="photo" />重做封面</button></div>
      {progressError && <p role="status">{progressError}</p>}
      {job?.status === "failed" && <p role="alert">{job.errorMessage || "生成失败，请重试。"}</p>}
      {generating && <p role="status">正在{job.kind === "music" ? "谱写音乐" : "绘制封面"}…</p>}
    </section>

    {revisions.length > 0 && <section className="diary-editor-panel" aria-label="历史版本"><div className="diary-section-heading"><h2>历史版本</h2></div><div className="diary-revision-list">{revisions.map((revision) => <div key={revision.id} className="diary-revision"><div className="diary-revision-main"><strong>{revisionLabels[revision.reason]}</strong><small>{new Date(revision.createdAt).toLocaleString("zh-CN")}</small><span>{revision.title}</span><details><summary>查看旧版内容</summary><p>{revision.summary}</p><p className="diary-body-text">{revision.body}</p>{revision.coverAssetId && <Image src={mediaUrl(revision.coverAssetId)!} alt="旧版封面" width={110} height={110} unoptimized />}{revision.photoAssetId && <Image src={mediaUrl(revision.photoAssetId)!} alt="旧版私人照片" width={110} height={110} unoptimized />}{revision.audioAssetId && <AudioPlayer src={mediaUrl(revision.audioAssetId)!} />}</details></div><button className="button button-ghost" disabled={busy || generating} onClick={() => void restore(revision.id)}>恢复此版</button></div>)}</div></section>}
    <ConfirmDialog open={confirmOpen} title="确定删除这一页吗？" confirmLabel="删除这一页" busy={busy} onCancel={() => setConfirmOpen(false)} onConfirm={() => void remove()} />
  </div>;
}

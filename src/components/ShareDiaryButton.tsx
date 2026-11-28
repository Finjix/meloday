"use client";

import Image from "next/image";
import { useEffect, useId, useRef, useState } from "react";
import { apiFetch, mediaUrl } from "@/lib/client";
import type { DiaryEntry, User } from "@/lib/types";
import { AppIcon } from "./AppIcon";
import { AudioPlayer } from "./AudioPlayer";
import styles from "./ShareDiaryButton.module.css";

type ShareButtonProps = {
  entry: DiaryEntry;
  onChange: (updated: DiaryEntry) => void;
  disabled?: boolean;
};

function SharePreview({ id, onClose, onPublished }: {
  id: string;
  onClose: () => void;
  onPublished: (updated: DiaryEntry) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const headingId = useId();
  const [preview, setPreview] = useState<{ entry: DiaryEntry; author: User } | null>(null);
  const [reload, setReload] = useState(0);
  const [error, setError] = useState("");
  const [publishing, setPublishing] = useState(false);

  useEffect(() => {
    const element = dialog.current!;
    element.showModal();
    return () => element.close();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const init = { signal: controller.signal, cache: "no-store" as const };
    setPreview(null);
    setError("");
    void Promise.all([
      apiFetch<DiaryEntry | null>(`/api/diaries/${id}`, init),
      apiFetch<{ user: User } | null>("/api/me", init),
    ]).then(([entry, me]) => {
      if (!entry || !me) throw new Error("无法读取这篇日记，请重新打开日记本。");
      setPreview({ entry, author: me.user });
    }).catch((err) => {
      if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "暂时无法读取预览。");
    });
    return () => controller.abort();
  }, [id, reload]);

  const publish = async () => {
    if (!preview || publishing) return;
    setPublishing(true);
    setError("");
    try {
      const { entry, author } = preview;
      const next = await apiFetch<DiaryEntry>(`/api/diaries/${id}/publish`, {
        method: "POST",
        body: JSON.stringify({ confirmed: true, updatedAt: entry.updatedAt, displayName: author.displayName, avatarAssetId: author.avatarAssetId }),
      });
      onPublished(next);
      onClose();
    } catch (err) {
      setPreview(null);
      setError(err instanceof Error ? err.message : "分享失败，请重新读取预览。");
      setPublishing(false);
    }
  };

  return <dialog ref={dialog} className={styles.preview} aria-labelledby={headingId}
    onKeyDown={(event) => { if (event.key === "Escape") event.stopPropagation(); }}
    onCancel={(event) => { event.preventDefault(); if (!publishing) onClose(); }}>
    <h2 id={headingId}>分享到社区？</h2>
    <p>所有访客都可以查看下方的卡片。</p>
    {preview && <div className={styles.card}>
      <div className={styles.author}>
        {preview.author.avatarAssetId && <Image src={mediaUrl(preview.author.avatarAssetId)!} width={30} height={30} unoptimized alt="公开头像" />}
        <span>公开昵称 · {preview.author.displayName}</span>
      </div>
      {preview.entry.coverAssetId && <Image className={styles.cover} src={mediaUrl(preview.entry.coverAssetId)!} width={112} height={112} unoptimized alt="公开封面" />}
      <h3>{preview.entry.title}</h3>
      {preview.entry.summary && <p>{preview.entry.summary}</p>}
      {preview.entry.audioAssetId && <AudioPlayer src={mediaUrl(preview.entry.audioAssetId)!} />}
    </div>}
    {!preview && !error && <p role="status">正在读取分享预览…</p>}
    {error && <p role="alert">{error}</p>}
    <p>日记正文、私人照片和对话仅自己可见。分享期间，公开昵称、头像、标题、摘要、封面和音乐的修改会同步到社区。</p>
    <div className="confirm-dialog-actions">
      <button type="button" className="button button-ghost" disabled={publishing} onClick={onClose}>取消</button>
      {error ? <button type="button" className="button button-primary" onClick={() => setReload((value) => value + 1)}>重新读取预览</button>
        : <button type="button" className="button button-primary" disabled={!preview || publishing} onClick={() => void publish()}>{publishing ? "分享中…" : "确认公开分享"}</button>}
    </div>
  </dialog>;
}

export function ShareDiaryButton({ entry, onChange, disabled }: ShareButtonProps) {
  const [previewOpen, setPreviewOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const toggle = async () => {
    setError("");
    if (!entry.publishedAt) {
      setPreviewOpen(true);
      return;
    }
    setBusy(true);
    try {
      onChange(await apiFetch<DiaryEntry>(`/api/diaries/${entry.id}/unpublish`, { method: "POST" }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "暂时无法取消分享。");
    } finally {
      setBusy(false);
    }
  };

  return <>
    <button type="button" className="button button-primary" onClick={() => void toggle()} disabled={disabled || busy}>
      <AppIcon name={entry.publishedAt ? "lock" : "share"} />{entry.publishedAt ? "取消分享" : "分享"}
    </button>
    {error && <span role="alert">{error}</span>}
    {previewOpen && <SharePreview id={entry.id} onClose={() => setPreviewOpen(false)} onPublished={onChange} />}
  </>;
}

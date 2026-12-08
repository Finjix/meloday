"use client";

import Image from "next/image";
import { useEffect, useState } from "react";
import { apiFetch, formatDate, mediaUrl } from "@/lib/client";
import type { CommunityItem } from "@/lib/types";
import { EmptyState } from "./EmptyState";
import { SharedDiaryDialog } from "./SharedDiaryDialog";
import { AppIcon } from "./AppIcon";
import { DiaryCover } from "./DiaryCover";

type CommunityPage = { items: CommunityItem[]; nextOffset: number | null };

export function Community() {
  const [page, setPage] = useState<CommunityPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [offset, setOffset] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState("");
  const [selectedEntryId, setSelectedEntryId] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    void apiFetch<CommunityPage>(`/api/community?offset=${offset}`, { signal: controller.signal }).then(result => {
      if (controller.signal.aborted) return;
      setPage(previous => {
        if (!previous || offset === 0) return result;
        const seen = new Set(previous.items.map(item => item.entryId));
        return { ...result, items: [...previous.items, ...result.items.filter(item => !seen.has(item.entryId))] };
      });
    }).catch(err => {
      if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "圈子暂时打不开。");
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [offset, attempt]);

  if (!page && loading) return <div className="page-scroll loading-panel" role="status"><span className="loading-orbit" />正在查看圈子…</div>;
  return <div className="page-scroll community-page">
    <div className="page-intro"><h1>圈子</h1><span className="community-mark"><AppIcon name="circle" /></span></div>
    {error && <div className="notice" role="alert">{error} <button type="button" className="text-button" onClick={() => setAttempt(value => value + 1)}>重试</button></div>}
    {page && (page.items.length === 0 ? <EmptyState icon="circle" title="还没有公开的日记" /> : <>
      <div className="community-grid">{page.items.map((item) => {
        const cover = mediaUrl(item.coverAssetId);
        const authorAvatar = mediaUrl(item.authorAvatarAssetId);
        return <button type="button" className="community-card" onClick={() => setSelectedEntryId(item.entryId)} key={item.entryId} aria-label={`查看${item.authorName}分享的《${item.title}》`}>
          <div className="community-cover"><DiaryCover src={cover} alt="" sizes="(max-width: 700px) 50vw, 320px" /><span className="community-open"><AppIcon name="arrowRight" /></span></div>
          <div className="community-copy"><div className="author-line"><span className="avatar-mini">{authorAvatar ? <Image src={authorAvatar} alt="" fill sizes="28px" unoptimized /> : item.authorName.slice(0, 1)}</span><span>{item.authorName}</span><time>{formatDate(item.publishedAt)}</time></div><h2>{item.title}</h2><p>{item.summary}</p></div>
        </button>;
      })}</div>
      {!error && page.nextOffset !== null && <div className="community-load-more"><button type="button" className="button button-ghost" onClick={() => setOffset(page.nextOffset!)} disabled={loading}>{loading ? "正在加载…" : "继续加载"}</button></div>}
    </>)}
    {selectedEntryId && <SharedDiaryDialog id={selectedEntryId} onClose={() => setSelectedEntryId(null)} />}
  </div>;
}

"use client";

import Image from "next/image";
import { useEffect, useState } from "react";
import { apiFetch, formatDate, mediaUrl } from "@/lib/client";
import type { CommunityItem } from "@/lib/types";
import { EmptyState } from "./EmptyState";
import { SharedDiaryDialog } from "./SharedDiaryDialog";
import { AppIcon } from "./AppIcon";

type CommunityPage = { items: CommunityItem[]; nextOffset: number | null };

export function Community() {
  const [items, setItems] = useState<CommunityItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [nextOffset, setNextOffset] = useState<number | null>(0);
  const [error, setError] = useState("");
  const [selectedEntryId, setSelectedEntryId] = useState<string | null>(null);

  useEffect(() => {
    void apiFetch<CommunityPage>("/api/community?offset=0").then((result) => {
      setItems(result.items);
      setNextOffset(result.nextOffset);
    }).catch((err) => setError(err instanceof Error ? err.message : "社区暂时打不开。")).finally(() => setLoading(false));
  }, []);

  const loadMore = async () => {
    if (nextOffset === null || loadingMore) return;
    setLoadingMore(true);
    try {
      const result = await apiFetch<CommunityPage>(`/api/community?offset=${nextOffset}`);
      setItems((current) => [...current, ...result.items]);
      setNextOffset(result.nextOffset);
    } catch (err) {
      setError(err instanceof Error ? err.message : "继续加载失败，请稍后再试。");
    } finally {
      setLoadingMore(false);
    }
  };

  if (loading) return <div className="page-scroll loading-panel"><span className="loading-orbit" />正在查看分享…</div>;
  return <div className="page-scroll community-page">
    <div className="page-intro"><div><h1>分享</h1><p>听听大家用日记写成的音乐。</p></div><span className="community-mark"><AppIcon name="share" /></span></div>
    {error && <div className="notice">{error}</div>}
    {items.length === 0 ? <EmptyState icon="share" title="还没有公开的日记" text="公开的音乐日记会显示在这里。" /> : <>
      <div className="community-grid">{items.map((item) => {
        const cover = mediaUrl(item.coverAssetId);
        const authorAvatar = mediaUrl(item.authorAvatarAssetId);
        return <button type="button" className="community-card" onClick={() => setSelectedEntryId(item.entryId)} key={item.entryId} aria-label={`查看${item.authorName}分享的《${item.title}》`}>
          <div className="community-cover">{cover ? <Image src={cover} alt="" fill sizes="(max-width: 700px) 50vw, 320px" unoptimized /> : <span className="cover-glyph"><AppIcon name="disc" /></span>}<span className="community-open"><AppIcon name="arrowRight" /></span></div>
          <div className="community-copy"><div className="author-line"><span className="avatar-mini">{authorAvatar ? <Image src={authorAvatar} alt="" fill sizes="28px" unoptimized /> : item.authorName.slice(0, 1)}</span><span>{item.authorName}</span><time>{formatDate(item.publishedAt)}</time></div><h2>{item.title}</h2><p>{item.summary}</p></div>
        </button>;
      })}</div>
      {nextOffset !== null && <div className="community-load-more"><button type="button" className="button button-ghost" onClick={() => void loadMore()} disabled={loadingMore}>{loadingMore ? "正在加载…" : "继续加载"}</button></div>}
    </>}
    {selectedEntryId && <SharedDiaryDialog id={selectedEntryId} onClose={() => setSelectedEntryId(null)} />}
  </div>;
}

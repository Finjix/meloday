"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useState } from "react";
import { apiFetch, formatDate, mediaUrl } from "@/lib/client";
import type { DiaryEntry } from "@/lib/types";
import { AppIcon } from "./AppIcon";

export function RecentDiaries() {
  const [entries, setEntries] = useState<DiaryEntry[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    void apiFetch<{ entries: DiaryEntry[] }>("/api/diaries?limit=3", { signal: controller.signal })
      .then(({ entries }) => setEntries(entries))
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, []);

  return (
    <section className="studio-recent" aria-labelledby="recent-diaries-title">
      <div className="studio-recent-heading">
        <h2 id="recent-diaries-title">最近的音乐日记</h2>
        <Link href="/diary">查看全部 <AppIcon name="arrowRight" /></Link>
      </div>
      {entries?.length ? (
        <ul className="studio-recent-list">
          {entries.map((entry) => {
            const cover = mediaUrl(entry.coverAssetId);
            return (
              <li key={entry.id}>
                <Link href={`/diary/${entry.id}`}>
                  <span className="studio-recent-cover">{cover ? <Image src={cover} alt="" fill sizes="40px" unoptimized />
                    : <AppIcon name="diary" />}</span>
                  <strong>{entry.title}</strong>
                  <time dateTime={entry.createdAt}>{formatDate(entry.createdAt)}</time>
                </Link>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="studio-recent-empty" role="status">
          <AppIcon name="diary" />
          {failed ? "暂时无法加载最近的日记。" : entries === null ? "正在读取日记…" : "保存第一篇音乐日记后，就能在这里回听。"}
        </p>
      )}
    </section>
  );
}

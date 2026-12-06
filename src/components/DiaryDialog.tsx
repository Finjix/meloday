"use client";

import Link from "next/link";
import { useEffect, useId, useRef } from "react";
import { createPortal } from "react-dom";
import { formatDate, mediaUrl } from "@/lib/client";
import type { DiaryEntry } from "@/lib/types";
import { useDialogFocus } from "@/lib/use-dialog-focus";
import { AudioPlayer } from "./AudioPlayer";
import { AppIcon } from "./AppIcon";
import { DiaryCover } from "./DiaryCover";
import { ShareDiaryButton } from "./ShareDiaryButton";

export function DiaryDialog({ entry, onClose, onUpdate }: { entry: DiaryEntry; onClose: () => void; onUpdate: (entry: DiaryEntry) => void }) {
  const titleId = useId();
  const panelRef = useRef<HTMLElement>(null);
  const cover = mediaUrl(entry.coverAssetId);
  const audio = mediaUrl(entry.audioAssetId);

  useDialogFocus(true, panelRef);

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === "Escape" && !document.querySelector("dialog[open]")) onClose(); };
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [onClose]);

  return createPortal(<div className="shared-diary-backdrop" role="dialog" aria-modal="true" aria-labelledby={titleId} onClick={onClose}>
    <article ref={panelRef} className="shared-diary-dialog" onClick={(event) => event.stopPropagation()}>
      <button type="button" className="shared-diary-close" onClick={onClose} aria-label="关闭详情"><AppIcon name="close" /></button>
      <DiaryCover className="shared-diary-cover" src={cover} alt="日记封面" />
      <div className="shared-diary-copy"><div className="diary-dialog-meta"><span className="eyebrow">{formatDate(entry.createdAt)}</span><ShareDiaryButton entry={entry} onChange={onUpdate} /></div><h2 id={titleId}>{entry.title}</h2><p className="shared-diary-summary">{entry.summary}</p>{audio && <AudioPlayer src={audio} cover={cover} coverAlt="" />}<Link className="button button-ghost" href={`/diary/${entry.id}`} onClick={onClose}>打开完整日记<AppIcon name="arrowRight" /></Link></div>
    </article>
  </div>, document.body);
}

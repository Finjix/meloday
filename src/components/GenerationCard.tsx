"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { GenerationJob } from "@/lib/types";
import { formatDate, mediaUrl } from "@/lib/client";
import { useDialogFocus } from "@/lib/use-dialog-focus";
import { AudioPlayer } from "./AudioPlayer";
import { AppIcon } from "./AppIcon";
import { VinylArt } from "./VinylArt";

export function GenerationCard({ job, onSave, onBack, saving, error }: { job: GenerationJob; onSave: (title: string) => void; onBack: () => void; saving: boolean; error: string }) {
  const [title, setTitle] = useState(job.title);
  const [leaving, setLeaving] = useState(false);
  const [playing, setPlaying] = useState(false);
  const panelRef = useRef<HTMLElement>(null);
  const cover = mediaUrl(job.coverAssetId);
  const audio = mediaUrl(job.audioAssetId);

  useDialogFocus(true, panelRef);

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === "Escape") onBack(); };
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [onBack]);

  const closeAfterFade = (callback: () => void) => {
    if (leaving) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      callback();
      return;
    }
    setLeaving(true);
    window.setTimeout(callback, 240);
  };

  return createPortal(<div className={`generation-backdrop${leaving ? " generation-backdrop--leaving" : ""}`} role="dialog" aria-modal="true" aria-label="生成的音乐日记"><article ref={panelRef} className={`generation-dialog${leaving ? " generation-dialog--leaving" : ""}`}>
    <button type="button" className="generation-card-close" onClick={() => closeAfterFade(onBack)} disabled={leaving} aria-label="关闭音乐日记"><AppIcon name="close" /></button>
    <div className="generation-cover">
      <div className="vinyl-stage">
        <div className="vinyl-disc">
          <div className={`vinyl-platter ${playing ? "vinyl-platter--spinning" : "vinyl-platter--paused"}`}>
            <VinylArt src={cover} alt="音乐日记封面" />
          </div>
        </div>
      </div>
    </div>
    <div className="generation-content">
      <div className="generation-card-meta"><span className="eyebrow">{formatDate(job.createdAt)}</span><button className="button button-primary" onClick={() => onSave(title.trim())} disabled={saving || leaving || !title.trim()}>{saving ? "正在保存…" : "保存到日记本"}</button></div>
      {error && <p className="notice" role="alert">{error}</p>}
      <label className="generation-title">日记标题<input value={title} maxLength={100} onChange={event => setTitle(event.target.value)} disabled={saving} /></label>
      {(job.titleOptions?.length ?? 0) > 1 && <div className="title-options" role="group" aria-label="备选标题">
        {job.titleOptions?.map(option => <button key={option} type="button" className="button button-ghost" aria-pressed={option === title} disabled={saving} onClick={() => setTitle(option)}>{option}</button>)}
      </div>}
      <p className="card-summary">{job.summary}</p>
      {audio && <AudioPlayer src={audio} onPlayingChange={setPlaying} />}
    </div>
  </article></div>, document.body);
}

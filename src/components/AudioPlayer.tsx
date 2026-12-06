"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import { AppIcon } from "./AppIcon";
import { VinylArt } from "./VinylArt";

function formatTime(value: number): string {
  if (!Number.isFinite(value) || value < 0) return "0:00";
  const totalSeconds = Math.floor(value);
  return `${Math.floor(totalSeconds / 60)}:${String(totalSeconds % 60).padStart(2, "0")}`;
}

const BAR_COUNT = 32;

/** Pause every other player on the page so two tracks never overlap. */
const PLAY_EVENT = "meloday:audio-play";

type AnalyserHandle = {
  context: AudioContext;
  analyser: AnalyserNode;
  data: Uint8Array<ArrayBuffer>;
};

export function AudioPlayer({ src, trackLabel, autoPlay = false, onEnded, cover = null, coverAlt = "", onPlayingChange }: {
  src: string;
  trackLabel?: ReactNode;
  autoPlay?: boolean;
  onEnded?: () => void;
  cover?: string | null;
  coverAlt?: string;
  onPlayingChange?: (playing: boolean) => void;
}) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const waveRef = useRef<HTMLDivElement>(null);
  const barsRef = useRef<Array<HTMLSpanElement | null>>([]);
  const analyserRef = useRef<AnalyserHandle | null>(null);
  const frameRef = useRef<number | null>(null);
  const fallbackPhase = useRef(0);
  const playerId = useId();

  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [error, setError] = useState("");

  const barIndices = useMemo(() => Array.from({ length: BAR_COUNT }, (_, index) => index), []);

  /* ---- Reset whenever the source changes ---- */
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.volume = 1;
    setPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    setError("");

    const syncProgress = () => {
      setCurrentTime(audio.currentTime);
      setDuration(Number.isFinite(audio.duration) ? audio.duration : 0);
    };
    const markPlaying = () => { setPlaying(true); setError(""); };
    const markPaused = () => setPlaying(false);
    const resetAfterEnded = () => { setPlaying(false); setCurrentTime(0); };
    audio.addEventListener("loadedmetadata", syncProgress);
    audio.addEventListener("durationchange", syncProgress);
    audio.addEventListener("timeupdate", syncProgress);
    audio.addEventListener("playing", markPlaying);
    audio.addEventListener("pause", markPaused);
    audio.addEventListener("ended", resetAfterEnded);
    // Metadata can resolve before this effect attaches its listeners.
    if (audio.readyState >= 1) syncProgress();
    return () => {
      audio.pause();
      audio.removeEventListener("loadedmetadata", syncProgress);
      audio.removeEventListener("durationchange", syncProgress);
      audio.removeEventListener("timeupdate", syncProgress);
      audio.removeEventListener("playing", markPlaying);
      audio.removeEventListener("pause", markPaused);
      audio.removeEventListener("ended", resetAfterEnded);
    };
  }, [src]);

  /* ---- Web Audio graph, built lazily on the first user gesture ---- */
  const ensureAnalyser = useCallback(() => {
    if (analyserRef.current) return analyserRef.current;
    const audio = audioRef.current;
    if (!audio) return null;
    const Ctor = window.AudioContext ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    try {
      const context = new Ctor();
      const source = context.createMediaElementSource(audio);
      const analyser = context.createAnalyser();
      analyser.fftSize = 128;
      analyser.smoothingTimeConstant = 0.78;
      source.connect(analyser);
      analyser.connect(context.destination);
      analyserRef.current = { context, analyser, data: new Uint8Array(analyser.frequencyBinCount) };
      return analyserRef.current;
    } catch {
      return null;
    }
  }, []);

  useEffect(() => () => {
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
    const handle = analyserRef.current;
    analyserRef.current = null;
    if (handle && handle.context.state !== "closed") void handle.context.close().catch(() => undefined);
  }, []);

  /* ---- Drive the spectrum bars ---- */
  useEffect(() => {
    const wave = waveRef.current;
    if (!wave) return;
    const bars = barsRef.current;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    const paint = (levels: number[]) => {
      for (let index = 0; index < bars.length; index += 1) {
        const bar = bars[index];
        if (!bar) continue;
        const level = levels[index] ?? 0;
        bar.style.transform = `scaleY(${Math.max(0.12, Math.min(1, level)).toFixed(3)})`;
      }
    };

    const paintIdle = () => {
      for (let index = 0; index < bars.length; index += 1) {
        const bar = bars[index];
        if (!bar) continue;
        bar.style.transform = "scaleY(0.16)";
      }
    };

    if (!playing || reduced) { paintIdle(); return; }

    let cancelled = false;
    const tick = () => {
      if (cancelled) return;
      const handle = analyserRef.current;
      const levels: number[] = [];
      if (handle) {
        handle.analyser.getByteFrequencyData(handle.data);
        const usable = Math.max(8, Math.floor(handle.data.length * 0.72));
        let peak = 0;
        for (let index = 0; index < BAR_COUNT; index += 1) {
          const start = Math.floor((index / BAR_COUNT) * usable);
          const end = Math.max(start + 1, Math.floor(((index + 1) / BAR_COUNT) * usable));
          let sum = 0;
          for (let cursor = start; cursor < end; cursor += 1) sum += handle.data[cursor] ?? 0;
          const level = (sum / (end - start)) / 255;
          levels.push(level);
          if (level > peak) peak = level;
        }
        // Silent or near-silent audio (the fake provider emits a silent file):
        // keep the visualiser alive rather than showing a dead flat line.
        if (peak < 0.04) {
          fallbackPhase.current += 0.09;
          for (let index = 0; index < BAR_COUNT; index += 1) {
            const base = Math.sin(fallbackPhase.current + index * 0.55) * 0.5 + 0.5;
            const ripple = Math.sin(fallbackPhase.current * 1.7 + index * 1.3) * 0.5 + 0.5;
            levels[index] = 0.18 + base * 0.42 + ripple * 0.26;
          }
        }
      } else {
        // No Web Audio available: synthesise a plausible, still-alive curve.
        fallbackPhase.current += 0.09;
        for (let index = 0; index < BAR_COUNT; index += 1) {
          const base = Math.sin(fallbackPhase.current + index * 0.55) * 0.5 + 0.5;
          const ripple = Math.sin(fallbackPhase.current * 1.7 + index * 1.3) * 0.5 + 0.5;
          levels.push(0.18 + base * 0.42 + ripple * 0.26);
        }
      }
      paint(levels);
      frameRef.current = requestAnimationFrame(tick);
    };
    frameRef.current = requestAnimationFrame(tick);
    return () => {
      cancelled = true;
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
    };
  }, [playing]);

  /* ---- Stop when another player starts ---- */
  useEffect(() => {
    const onOtherPlay = (event: Event) => {
      const detail = (event as CustomEvent<{ id: string }>).detail;
      if (detail?.id === playerId) return;
      audioRef.current?.pause();
    };
    window.addEventListener(PLAY_EVENT, onOtherPlay);
    return () => window.removeEventListener(PLAY_EVENT, onOtherPlay);
  }, [playerId]);

  useEffect(() => { onPlayingChange?.(playing); }, [playing, onPlayingChange]);

  useEffect(() => {
    if (!autoPlay) return;
    const audio = audioRef.current;
    if (!audio) return;
    window.dispatchEvent(new CustomEvent(PLAY_EVENT, { detail: { id: playerId } }));
    void audio.play().catch(() => {
      // Autoplay is only ever requested right after a tap, so a rejection
      // here is a real failure (missing/unsupported source) rather than a
      // browser policy block — surface it instead of leaving a dead button.
      setPlaying(false);
      setError("这段音乐暂时无法播放，请重试。");
    });
  }, [autoPlay, src, playerId]);

  const togglePlay = async () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (audio.paused) {
      audio.volume = 1;
      if (audio.error) audio.load();
      setError("");
      const handle = ensureAnalyser();
      if (handle && handle.context.state === "suspended") await handle.context.resume().catch(() => undefined);
      window.dispatchEvent(new CustomEvent(PLAY_EVENT, { detail: { id: playerId } }));
      try { await audio.play(); }
      catch { setPlaying(false); setError("这段音乐暂时无法播放，请重试。"); }
    } else {
      audio.pause();
    }
  };

  const seekToTime = (nextTime: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    const boundedTime = Math.min(duration, Math.max(0, nextTime));
    audio.currentTime = boundedTime;
    setCurrentTime(boundedTime);
  };

  const seekToPosition = (clientX: number, bounds: DOMRect) => {
    if (!duration || !bounds.width || !Number.isFinite(clientX) || clientX < bounds.left || clientX > bounds.right) return;
    seekToTime((clientX - bounds.left) / bounds.width * duration);
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!duration) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    seekToPosition(event.clientX, event.currentTarget.getBoundingClientRect());
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) seekToPosition(event.clientX, event.currentTarget.getBoundingClientRect());
  };

  const handlePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };

  const handleProgressClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    event.preventDefault();
    const bounds = event.currentTarget.getBoundingClientRect();
    if (event.clientX >= bounds.left && event.clientX <= bounds.right) seekToPosition(event.clientX, bounds);
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!duration) return;
    const displayedTime = Number(event.currentTarget.getAttribute("aria-valuenow"));
    const baseTime = Number.isFinite(displayedTime) ? displayedTime : currentTime;
    if (event.key === "ArrowLeft") seekToTime(baseTime - 5);
    else if (event.key === "ArrowRight") seekToTime(baseTime + 5);
    else if (event.key === "Home") seekToTime(0);
    else if (event.key === "End") seekToTime(duration);
    else return;
    event.preventDefault();
  };

  const progressPercent = duration ? Math.min(100, Math.max(0, currentTime / duration * 100)) : 0;

  return <>
    {trackLabel && <p aria-live="polite">{playing ? "正在播放" : "当前曲目"} · {trackLabel}</p>}
    <div className={`audio-player${cover ? " audio-player--with-vinyl" : ""}`}>
      {cover && <div className="vinyl-disc vinyl-disc--small" aria-hidden="true">
        <div className={`vinyl-platter ${playing ? "vinyl-platter--spinning" : "vinyl-platter--paused"}`}>
          <VinylArt src={cover} alt={coverAlt} />
        </div>
      </div>}
      <div className="custom-audio-player" data-playing={playing}>
        <audio ref={audioRef} className="custom-audio-source" preload="metadata" src={src} onEnded={onEnded}
          onLoadedMetadata={(event) => { const el = event.currentTarget; setDuration(Number.isFinite(el.duration) ? el.duration : 0); setCurrentTime(el.currentTime); }}
          onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)}
          onError={() => { setPlaying(false); setError("这段音乐暂时无法播放，请重试。"); }} />
        <button type="button" className="custom-audio-play" onClick={() => void togglePlay()} aria-label={playing ? "暂停播放" : "开始播放"}>
          <span className="playback-icon" key={playing ? "pause" : "play"}><AppIcon name={playing ? "pause" : "play"} /></span>
        </button>
        <div ref={waveRef} className="custom-audio-progress-wrap" role="slider" tabIndex={duration ? 0 : -1} aria-label="调整播放进度" aria-valuemin={0} aria-valuemax={Math.round(duration)} aria-valuenow={Math.round(currentTime)} aria-valuetext={`${formatTime(currentTime)} / ${formatTime(duration)}`} onPointerDown={handlePointerDown} onPointerMove={handlePointerMove} onPointerUp={handlePointerUp} onPointerCancel={handlePointerUp} onClick={handleProgressClick} onKeyDown={handleKeyDown}>
          <div className="audio-spectrum" aria-hidden="true">
            {barIndices.map((index) => <i key={index} ref={(node) => { barsRef.current[index] = node; }} className={index / BAR_COUNT * 100 <= progressPercent ? "is-played" : undefined} />)}
          </div>
          <div className="custom-audio-track" aria-hidden="true"><span style={{ width: `${progressPercent}%` }} /></div>
          <span className="custom-audio-progress-thumb" style={{ left: `${progressPercent}%` }} aria-hidden="true" />
        </div>
        <span className="custom-audio-time" aria-live="off">{formatTime(currentTime)} / {formatTime(duration)}</span>
      </div>
    </div>
    {error && <p role="alert">{error}</p>}
  </>;
}

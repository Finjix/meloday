"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { useRouter } from "next/navigation";
import { createPortal } from "react-dom";
import Image from "next/image";
import { apiFetch, cacheHomeInput, cacheHomeState, formatDate, formatTime, mediaUrl, restoreHomeState } from "@/lib/client";
import { draftText, type GenerationJob, type SessionSnapshot } from "@/lib/types";
import { useAuth } from "./AuthContext";
import { AnimatedAgentMessage } from "./AnimatedAgentMessage";
import { AppIcon } from "./AppIcon";
import { GenerationCard } from "./GenerationCard";
import { RecentDiaries } from "./RecentDiaries";

const generationLabels = {
  finalizing: "整理日记",
  music: "生成音乐",
  cover: "生成封面",
  complete: "保存成品",
} satisfies Record<GenerationJob["stage"], string>;

function currentGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 6) return "夜深了，";
  if (hour < 12) return "早上好，";
  if (hour < 18) return "下午好，";
  return "晚上好，";
}

let cachedSession: SessionSnapshot | null = null;
let cachedJob: GenerationJob | null = null;
let cachedInput = "";

export function resetHomeCache(): void {
  cachedSession = null;
  cachedJob = null;
  cachedInput = "";
  cacheHomeState(null, null);
}

type SpeechRecognitionLike = {
  lang: string;
  interimResults: boolean;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};

export function HomeApp() {
  const { user, refresh } = useAuth();
  const router = useRouter();
  const [session, setSessionState] = useState<SessionSnapshot | null>(cachedSession);
  const [job, setJobState] = useState<GenerationJob | null>(cachedJob);
  const [input, setInputState] = useState(cachedInput);
  const [quickLine, setQuickLine] = useState("");
  const [quickPhoto, setQuickPhoto] = useState<File | null>(null);
  const [listening, setListening] = useState<"quick" | "composer" | null>(null);
  const [creating, setCreating] = useState(false);
  const [sending, setSending] = useState(false);
  const [saving, setSaving] = useState(false);
  const [generationCardOpen, setGenerationCardOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const [agentReplyError, setAgentReplyError] = useState("");
  const [retryAgentContent, setRetryAgentContent] = useState<string | null>(null);
  const [keyboardOffset, setKeyboardOffset] = useState(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const quickPhotoRef = useRef<HTMLInputElement>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const pollVersion = useRef(0);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const generationInFlight = Boolean(job && (job.status === "queued" || job.status === "running"));

  const setSession = (next: SessionSnapshot | null) => {
    cachedSession = next;
    cacheHomeState(next, cachedJob);
    setSessionState(next);
  };
  const setJob = (next: GenerationJob | null) => {
    cachedJob = next;
    cacheHomeState(cachedSession, next);
    setJobState(next);
  };
  const setInput = (next: string) => {
    cachedInput = next;
    cacheHomeInput(next);
    setInputState(next);
  };

  const resizeTextarea = useCallback(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.style.height = "auto";
    textarea.style.height = `${Math.min(textarea.scrollHeight, 160)}px`;
  }, []);

  const loadSession = useCallback(async () => {
    try {
      const active = await apiFetch<SessionSnapshot | null>("/api/sessions");
      setSession(active);
      if (!active) {
        setJob(null);
      } else {
        try {
          const latest = await apiFetch<GenerationJob | null>(`/api/sessions/${active.id}/generate`);
          setJob(latest);
        } catch { /* no generation may exist yet */ }
      }
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "无法读取临时日记。");
    }
  }, []);

  useEffect(() => { resizeTextarea(); }, [input, resizeTextarea]);
  useEffect(() => () => recognitionRef.current?.stop(), []);
  useEffect(() => { void loadSession(); return () => { pollVersion.current += 1; }; }, [loadSession]);

  const dictate = (target: "quick" | "composer") => {
    if (listening) { recognitionRef.current?.stop(); return; }
    const speechWindow = window as Window & { SpeechRecognition?: new () => SpeechRecognitionLike; webkitSpeechRecognition?: new () => SpeechRecognitionLike };
    const Constructor = speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition;
    if (!Constructor) { setNotice("当前浏览器暂不支持语音转文字，可以直接输入，或换用支持语音识别的浏览器。"); return; }
    const recognition = new Constructor();
    recognition.lang = "zh-CN";
    recognition.interimResults = false;
    recognition.onresult = (event) => {
      const transcript = Array.from(event.results).map((result) => result[0]?.transcript ?? "").join(" ").trim();
      if (target === "quick") setQuickLine((current) => [current, transcript].filter(Boolean).join(" "));
      else setInput([cachedInput, transcript].filter(Boolean).join(" "));
    };
    recognition.onerror = () => setNotice("没有听清这次录音，请检查麦克风权限后重试。");
    recognition.onend = () => { setListening(null); recognitionRef.current = null; };
    recognitionRef.current = recognition;
    try { recognition.start(); setListening(target); setNotice(""); }
    catch { setListening(null); setNotice("语音识别暂时无法启动，请检查麦克风权限。"); }
  };

  useEffect(() => {
    if (job?.status === "succeeded") setGenerationCardOpen(true);
  }, [job?.id, job?.status]);

  useEffect(() => {
    const restored = restoreHomeState();
    if (!restored) {
      if (!cachedSession) {
        cachedInput = "";
        cacheHomeState(null, null);
      }
      return;
    }
    if (cachedSession) return;
    cachedSession = restored.session;
    cachedJob = restored.job;
    cachedInput = restored.input;
    setSessionState(restored.session);
    setJobState(restored.job);
    setInputState(restored.input);
  }, []);

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const updateKeyboardOffset = () => {
      const nextOffset = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
      setKeyboardOffset((current) => current === nextOffset ? current : nextOffset);
    };
    updateKeyboardOffset();
    viewport.addEventListener("resize", updateKeyboardOffset);
    viewport.addEventListener("scroll", updateKeyboardOffset);
    return () => {
      viewport.removeEventListener("resize", updateKeyboardOffset);
      viewport.removeEventListener("scroll", updateKeyboardOffset);
    };
  }, []);

  const startSession = async () => {
    setCreating(true); setNotice(""); setAgentReplyError(""); setRetryAgentContent(null); setGenerationCardOpen(false); setJob(null);
    try {
      const next = await apiFetch<SessionSnapshot>("/api/sessions", { method: "POST", body: JSON.stringify({}) });
      setSession(next);
      setInput("");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "暂时无法开始新的日记。");
    } finally {
      setCreating(false);
    }
  };

  const startQuickMusic = async (preset: "relax" | "move") => {
    setCreating(true); setNotice(""); setAgentReplyError(""); setRetryAgentContent(null); setGenerationCardOpen(false); setJob(null);
    try {
      const result = await apiFetch<{ session: SessionSnapshot; job: GenerationJob }>("/api/quick-music", { method: "POST", body: JSON.stringify({ preset }) });
      setSession(result.session);
      setJob(result.job);
      setInput("");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "暂时无法开始生成音乐。");
    } finally {
      setCreating(false);
    }
  };

  const startFromLine = async (mode: "generate" | "chat") => {
    const seed = quickLine.trim();
    if (!seed || creating) return;
    setCreating(true); setNotice(""); setJob(null);
    try {
      let next = await apiFetch<SessionSnapshot>("/api/sessions", { method: "POST", body: JSON.stringify({ seed }) });
      setSession(next);
      setQuickLine("");
      if (quickPhoto) {
        const form = new FormData(); form.set("photo", quickPhoto);
        try {
          next = await apiFetch<SessionSnapshot>(`/api/sessions/${next.id}/photo`, { method: "POST", body: form });
          setSession(next); setQuickPhoto(null);
        } catch (error) {
          setNotice(error instanceof Error ? `${error.message} 请先重新添加照片，再开始生成。` : "照片上传失败，请重试。");
          return;
        }
      }
      if (mode === "generate") await startGeneration(next.id);
    } catch (error) { setNotice(error instanceof Error ? error.message : "暂时无法开始记录。"); }
    finally { setCreating(false); }
  };

  const uploadSessionPhoto = async (file: File) => {
    if (!session || uploadingPhoto) return;
    setUploadingPhoto(true);
    const form = new FormData(); form.set("photo", file);
    setNotice("");
    try { setSession(await apiFetch<SessionSnapshot>(`/api/sessions/${session.id}/photo`, { method: "POST", body: form })); }
    catch (error) { setNotice(error instanceof Error ? error.message : "照片上传失败。"); }
    finally { setUploadingPhoto(false); if (photoInputRef.current) photoInputRef.current.value = ""; }
  };

  const removeSessionPhoto = async () => {
    if (!session) return;
    try { setSession(await apiFetch<SessionSnapshot>(`/api/sessions/${session.id}/photo`, { method: "DELETE" })); }
    catch (error) { setNotice(error instanceof Error ? error.message : "照片移除失败。"); }
  };

  const sendMessage = async (contentToRetry?: string) => {
    const content = (contentToRetry ?? input).trim();
    if (!content || !session || uploadingPhoto || session.status !== "active" || sending || generationInFlight) return;
    const previousSession = session;
    const sentAt = new Date().toISOString();
    const optimisticSession: SessionSnapshot = {
      ...session,
      lastActivityAt: sentAt,
      draft: {
        ...session.draft,
        userTurnCount: session.draft.userTurnCount + 1,
        turnsSinceOrganization: 0,
        recentText: [session.draft.recentText, content].filter(Boolean).join("\n"),
      },
      messages: [...session.messages, { id: `pending-${sentAt}`, role: "user", content, createdAt: sentAt }],
    };
    setSending(true); setNotice(""); setAgentReplyError(""); setRetryAgentContent(null); setSession(optimisticSession); setInput("");
    try {
      const result = await apiFetch<{ snapshot: SessionSnapshot; shouldGenerate: boolean; generationReason: string | null }>(`/api/sessions/${session.id}/messages`, { method: "POST", body: JSON.stringify({ content }) });
      setSession(result.snapshot);
      if (result.shouldGenerate) await startGeneration(result.snapshot.id);
    } catch (error) {
      setSession(previousSession);
      setInput(content);
      setRetryAgentContent(content);
      setAgentReplyError(error instanceof Error ? error.message : "这次没有发送成功，请再试一次。");
    } finally {
      setSending(false);
    }
  };

  const startGeneration = async (sessionId: string) => {
    if (uploadingPhoto) return;
    setNotice(""); setGenerationCardOpen(false);
    try {
      const nextJob = await apiFetch<GenerationJob>(`/api/sessions/${sessionId}/generate`, { method: "POST", body: JSON.stringify({}) });
      setJob(nextJob);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "暂时无法开始生成。");
    }
  };

  const pollGeneration = async (generationId: string) => {
    const version = ++pollVersion.current;
    for (let attempt = 0; attempt < 240; attempt += 1) {
      await new Promise((resolve) => window.setTimeout(resolve, 1200));
      if (version !== pollVersion.current) return;
      try {
        const next = await apiFetch<GenerationJob>(`/api/generations/${generationId}`);
        if (version !== pollVersion.current) return;
        setJob(next);
        if (next.status === "succeeded" || next.status === "failed") {
          await loadSession();
          return;
        }
      } catch (error) {
        setNotice(error instanceof Error ? error.message : "无法读取生成进度。");
        return;
      }
    }
    setNotice("生成时间有些久，你可以稍后回到首页查看。");
  };

  useEffect(() => {
    if (job && (job.status === "queued" || job.status === "running")) void pollGeneration(job.id);
    return () => { pollVersion.current += 1; };
    // Only a change of job starts a new polling loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [job?.id]);

  const saveJob = async () => {
    if (!job || job.status !== "succeeded") return;
    setSaving(true); setNotice("");
    try {
      await apiFetch<{ id: string }>(`/api/generations/${job.id}/save`, { method: "POST" });
      resetHomeCache();
      setSession(null); setJob(null); setInput("");
      await refresh();
      router.push("/diary");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "保存失败，请稍后再试。");
    } finally {
      setSaving(false);
    }
  };

  const returnToWriting = () => {
    setNotice("");
    setGenerationCardOpen(false);
  };

  if (!user) return null;

  const latestAgentMessage = session ? [...session.messages].reverse().find((message) => message.role === "agent") : undefined;
  const generating = generationInFlight;
  const generationReady = job?.status === "succeeded";
  const sessionText = session ? draftText(session.draft) : "";
  const today = new Date();
  const noticeView = notice && <div className="notice home-notice" role="status">{notice}</div>;
  const pageStyle = { "--keyboard-offset": `${keyboardOffset}px` } as CSSProperties;
  const topbarStatusTarget = typeof document === "undefined" ? null : document.getElementById("topbar-status");

  return <div className={`page-scroll home-page${session ? " home-page--session" : ""}`} style={pageStyle}>
    {(generating || generationReady) && topbarStatusTarget && createPortal(
      generating && job ? <span className="generation-topbar" role="status"><span className="loading-orbit" aria-hidden="true" />
        {job.status === "queued" ? "排队中" : generationLabels[job.stage]}
      </span>
        : <button type="button" className="generation-topbar generation-topbar--ready" onClick={() => setGenerationCardOpen(true)}><AppIcon name="check" />查看成品</button>,
      topbarStatusTarget
    )}
    {!session && <div className="home-heading">
      <div className="studio-hero-content">
        <p className="studio-greeting">{currentGreeting()}{user.agentName}</p>
        <h1>把今天写成歌<span>。</span></h1>
      </div>
      <time className="studio-date" dateTime={today.toISOString()} aria-label={formatDate(today.toISOString())}>
        <span className="studio-date-day">{String(today.getDate()).padStart(2, "0")}</span>
        <span className="studio-date-caption">{today.getMonth() + 1}月 · {today.toLocaleDateString("zh-CN", { weekday: "short" })}</span>
      </time>
    </div>}

    {!session && <>
      <section className="studio-desk" aria-label="记录方式">
        <div className="studio-desk-intro">
          <div className="studio-desk-copy">
            <h2>聊聊今天</h2>
            <p>边聊边整理，把值得记住的片段写进日记。</p>
            <button className="button button-large button-primary studio-write-button" onClick={startSession} disabled={creating} aria-busy={creating}>
              {creating ? "正在准备…" : "开始写日记"}
              {creating ? <span className="loading-orbit" aria-hidden="true" /> : <AppIcon name="chat" />}
            </button>
          </div>
        </div>
        <section className="quick-entry-panel" aria-labelledby="quick-entry-title">
          <h2 id="quick-entry-title">随手记</h2>
          <textarea aria-label="日记片段" value={quickLine} maxLength={5000} rows={3} onChange={(event) => setQuickLine(event.target.value)} placeholder="今天有什么值得留住的瞬间？" />
          <div className="studio-entry-actions">
            <div className="quick-entry-tools">
              <button className="button button-ghost dictation-button" type="button" onClick={() => dictate("quick")} aria-pressed={listening === "quick"}>
                <AppIcon name={listening === "quick" ? "stop" : "mic"} />{listening === "quick" ? "停止" : "语音"}
              </button>
              <button className="button button-ghost" type="button" onClick={() => quickPhotoRef.current?.click()} title={quickPhoto?.name}>
                <AppIcon name={quickPhoto ? "check" : "photo"} />{quickPhoto ? "已附照片" : "照片"}
              </button>
              <input ref={quickPhotoRef} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(event) => setQuickPhoto(event.target.files?.[0] ?? null)} />
            </div>
            <div className="quick-entry-choices">
              <button className="button button-ghost" disabled={creating || !quickLine.trim()} onClick={() => void startFromLine("chat")}><AppIcon name="chat" />继续聊聊</button>
              <button className="button button-primary" disabled={creating || !quickLine.trim()} onClick={() => void startFromLine("generate")}><AppIcon name="music" />生成音乐</button>
            </div>
          </div>
        </section>
      </section>
      <div className="studio-home-shelf">
        <section className="quick-music-actions" aria-labelledby="quick-music-title">
          <h2 id="quick-music-title">即兴音乐</h2>
          <button type="button" className="quick-music-card quick-music-card--relax"
            onClick={() => void startQuickMusic("relax")} disabled={creating} aria-label="放松片刻，生成舒缓音乐">
            <span className="quick-music-icon"><AppIcon name="breeze" /></span>
            <span><strong>放松片刻</strong><small>舒缓 · 慢节奏</small></span>
          </button>
          <button type="button" className="quick-music-card quick-music-card--move"
            onClick={() => void startQuickMusic("move")} disabled={creating} aria-label="轻快出发，生成轻快音乐">
            <span className="quick-music-icon"><AppIcon name="bolt" /></span>
            <span><strong>轻快出发</strong><small>明亮 · 轻快节奏</small></span>
          </button>
        </section>
        <RecentDiaries />
      </div>
    </>}

    {session && <>
      {generationReady && generationCardOpen && <GenerationCard job={job} onSave={saveJob} onBack={returnToWriting} saving={saving} />}
      <div key={session.id} className="home-writing home-writing--enter">
        <section className="agent-panel" aria-label={`${user.agentName} 的当前回复`}>
          <div className="agent-avatar" aria-hidden="true"><AppIcon name="chat" /></div>
          <div className="agent-bubble">
            <div className="agent-bubble-content" aria-live="polite" aria-atomic="true">
              {sending ? <div className="agent-thinking" role="status"><span className="typing-dots" aria-hidden="true"><i /><i /><i /></span><span>正在倾听…</span></div> : agentReplyError ? <div className="agent-reply-error" role="alert"><span>{agentReplyError}</span>{retryAgentContent && <button type="button" onClick={() => void sendMessage(retryAgentContent)}>重试</button>}</div> : latestAgentMessage ? <AnimatedAgentMessage key={latestAgentMessage.id} content={latestAgentMessage.content} /> : <div className="agent-message"><p>今天有什么值得记下来的？</p></div>}
            </div>
          </div>
        </section>
        <section className="paper-card">
          <div className="paper-meta"><span><AppIcon name="diary" />日记草稿</span><time dateTime={session.createdAt}>{formatDate(session.createdAt)} · {formatTime(session.createdAt)}</time></div>
          <div className="paper-lines"><p className={!sessionText ? "paper-placeholder" : ""}>{sessionText || "从一句话开始，写下你想留住的片段。"}</p></div>
          {session.photoAssetId && <div className="paper-photo"><Image src={mediaUrl(session.photoAssetId)!} alt="今天的照片" width={180} height={135} unoptimized /><button type="button" onClick={() => void removeSessionPhoto()} aria-label="移除照片"><AppIcon name="close" /></button></div>}
        </section>
        <div className="home-session-footer">
          {job?.status === "failed" && <section className="generation-failed" role="alert"><div><strong>这次生成没有完成</strong><p>{job.errorMessage || "服务暂时没有接住这段故事。"}</p></div><button className="button button-ghost" onClick={() => void startGeneration(session.id)}>再试一次</button></section>}
          {noticeView}
          <form className="composer" onSubmit={(event) => { event.preventDefault(); void sendMessage(); }}>
            <div className="composer-input">
              <textarea ref={textareaRef} aria-label="日记消息" value={input} onChange={(event) => setInput(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void sendMessage(); } }} placeholder="写下此刻想说的话…" maxLength={5000} rows={1} disabled={sending || generating || session.status !== "active"} />
              <div className="composer-actions">
                <input ref={photoInputRef} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(event) => { const file = event.target.files?.[0]; if (file) void uploadSessionPhoto(file); }} />
                <button type="button" className="composer-tool-button" onClick={() => photoInputRef.current?.click()} disabled={creating || sending || generating || uploadingPhoto} title="添加照片"><AppIcon name="photo" /><span>照片</span></button>
                <button type="button" className="composer-tool-button dictation-button" onClick={() => dictate("composer")} disabled={creating || sending || generating || uploadingPhoto} aria-pressed={listening === "composer"} title="语音转文字"><AppIcon name={listening === "composer" ? "stop" : "mic"} /><span>{listening === "composer" ? "停止" : "语音"}</span></button>
                <button type="button" className="composer-tool-button" onClick={() => void startSession()} disabled={creating || sending || generating || uploadingPhoto} title="新开日记"><AppIcon name="newDiary" /><span>新日记</span></button>
                <button type="submit" className="composer-send-button" disabled={!input.trim() || sending || generating || uploadingPhoto} title="发送消息"><AppIcon name="send" /><span>发送</span></button>
              </div>
            </div>
          </form>
        </div>
      </div>
    </>}
    {!session && noticeView}
  </div>;

}

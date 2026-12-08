"use client";

import { Suspense, useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Image from "next/image";
import Link from "next/link";
import { ApiClientError, apiFetch, formatDate, formatTime, mediaUrl } from "@/lib/client";
import { readDraftPhoto, readWritingDraft, rememberSession, selectedSession, writeDraftPhoto, writeWritingDraft, type WritingDraft } from "@/lib/home-drafts";
import { validateImageFile } from "@/lib/image-file";
import { useDraftBody } from "@/lib/use-draft-body";
import { MAX_DIARY_BODY_LENGTH, draftText, type GenerationJob, type SavedDraft, type SessionSnapshot, type User } from "@/lib/types";
import { useAuth } from "./AuthContext";
import { AnimatedAgentMessage } from "./AnimatedAgentMessage";
import { AppIcon } from "./AppIcon";
import { GenerationCard } from "./GenerationCard";
import { changeGeneration, generationLabel, generationPending } from "./GenerationTasks";
import { RecentDiaries } from "./RecentDiaries";

type SentTurn = { snapshot: SessionSnapshot; job: GenerationJob | null; generationError: string | null };
const pendingTurns = new Map<string, Promise<SentTurn>>();

function currentGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 6) return "夜深了，";
  if (hour < 12) return "早上好，";
  if (hour < 18) return "下午好，";
  return "晚上好，";
}

type SpeechRecognitionLike = {
  lang: string;
  interimResults: boolean;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};

function LoadingDraft() {
  return <div className="page-scroll loading-panel" role="status"><span className="loading-orbit" />正在打开草稿…</div>;
}

export function HomeApp() {
  return <Suspense fallback={<LoadingDraft />}><SelectedDraft /></Suspense>;
}

function SelectedDraft() {
  const { user } = useAuth();
  const requestedId = useSearchParams().get("session");
  return user ? <HomeWorkspace key={JSON.stringify([user.id, requestedId])} user={user} requestedId={requestedId} /> : null;
}

function HomeWorkspace({ user, requestedId }: { user: User; requestedId: string | null }) {
  const { refresh } = useAuth();
  const router = useRouter();
  const [session, setSession] = useState<SessionSnapshot | null>(null);
  const [job, setJob] = useState<GenerationJob | null>(null);
  const [composer, setComposer] = useState<WritingDraft>({ text: "" });
  const [quickLine, setQuickLine] = useState(() => readWritingDraft(user.id, null).text);
  const [pendingPhoto, setPendingPhoto] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [listening, setListening] = useState<"quick" | "composer" | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [creating, setCreating] = useState(false);
  const [sending, setSending] = useState(false);
  const [saving, setSaving] = useState(false);
  const [changingJob, setChangingJob] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [generationCardOpen, setGenerationCardOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const [agentReplyError, setAgentReplyError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [pollError, setPollError] = useState("");
  const [textStorageFailed, setTextStorageFailed] = useState(false);
  const [photoStorageFailed, setPhotoStorageFailed] = useState(false);
  const [keyboardOffset, setKeyboardOffset] = useState(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const quickPhotoRef = useRef<HTMLInputElement>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const applySavedBody = useCallback((saved: SavedDraft) => {
    setSession(current => current?.id === saved.id && current.lastActivityAt <= saved.lastActivityAt ? { ...current, ...saved } : current);
  }, []);
  const applyReply = useCallback((reply: SessionSnapshot) => {
    setSession(current => {
      if (current?.id === reply.id && (current.draft.bodyRevision ?? 0) > (reply.draft.bodyRevision ?? 0)) {
        return { ...reply, draft: current.draft, lastActivityAt: current.lastActivityAt };
      }
      return reply;
    });
  }, []);
  const editor = useDraftBody(user.id, session, applySavedBody);
  const [polish, setPolish] = useState(() => {
    try { return localStorage.getItem(`meloday:polish:${user.id}`) !== "off"; } catch { return true; }
  });
  const polishMenu = <details className="writing-options"><summary>写作选项</summary>
    <label><input type="checkbox" checked={polish} onChange={event => {
      const enabled = event.target.checked;
      setPolish(enabled);
      try { localStorage.setItem(`meloday:polish:${user.id}`, enabled ? "on" : "off"); } catch { /* This visit still uses the selection. */ }
    }} /> AI 润色</label></details>;
  const input = composer.text;
  const generating = generationPending(job);
  const busy = creating || sending || saving || changingJob || uploadingPhoto;
  const editingDisabled = busy || generating || Boolean(listening) || session?.status !== "active";
  const storageWarning = photoStorageFailed && pendingPhoto ? "浏览器无法保存照片草稿，离开前请先完成上传。" :
    textStorageFailed && (input || quickLine) ? "浏览器无法保存草稿，离开前请先提交文字。" : "";

  useEffect(() => {
    const controller = new AbortController();
    const load = async () => {
      setLoading(true);
      setLoadError("");
      try {
        const pinned = requestedId || selectedSession(user.id);
        const endpoint = pinned ? `/api/sessions/${encodeURIComponent(pinned)}` : "/api/sessions";
        const pending = pinned ? pendingTurns.get(pinned) : undefined;
        let snapshot = await apiFetch<SessionSnapshot | null>(endpoint, { signal: controller.signal });
        if (!requestedId && pinned && snapshot?.status !== "active" && snapshot?.status !== "generating") {
          snapshot = await apiFetch<SessionSnapshot | null>("/api/sessions", { signal: controller.signal });
        }
        const active = snapshot && (snapshot.status === "active" || snapshot.status === "generating") ? snapshot : null;
        const [latest, photo] = await Promise.all([
          active ? apiFetch<GenerationJob | null>(`/api/sessions/${active.id}/generate`, { signal: controller.signal }) : null,
          readDraftPhoto(user.id, active?.id ?? null).catch(() => null),
        ]);
        if (controller.signal.aborted) return;
        rememberSession(user.id, active?.id ?? null);
        setSession(active && active.status === "generating" && latest && !generationPending(latest) ? { ...active, status: "active" } : active);
        setJob(latest);
        // A finished job from a previous visit stays collapsed behind the
        // "查看成品" button: auto-opening it on every home entry would cover
        // the composer the user came back to write in. Only a job that
        // finishes while this page is watching pops the card open (see poll).
        setGenerationCardOpen(false);
        setPendingPhoto(photo);
        if (active) {
          let draft = readWritingDraft(user.id, active.id);
          if (draft.clientMessageId && active.messages.some((message) => message.clientMessageId === draft.clientMessageId)) {
            draft = { text: "" };
            writeWritingDraft(user.id, active.id, draft);
          }
          setComposer(draft);
          if (pending && active.id === pinned) {
            setSending(true);
            void pending.then(result => {
              if (controller.signal.aborted) return;
              applyReply(result.snapshot);
              setComposer({ text: "" });
              if (result.job) setJob(result.job);
            }).catch(err => {
              if (!controller.signal.aborted) setAgentReplyError(err instanceof Error ? err.message : "发送失败，可以重试。");
            }).finally(() => { if (!controller.signal.aborted) setSending(false); });
          }
        }
      } catch (err) {
        if (!controller.signal.aborted) setLoadError(err instanceof Error ? err.message : "暂时无法打开草稿。");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    };
    void load();
    return () => controller.abort();
  }, [requestedId, user.id, loadAttempt, applyReply]);

  useEffect(() => {
    if (!pendingPhoto) { setPreviewUrl(""); return; }
    const url = URL.createObjectURL(pendingPhoto);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [pendingPhoto]);

  useEffect(() => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    textarea.style.height = "auto";
    textarea.style.height = `${Math.min(textarea.scrollHeight, 160)}px`;
  }, [input, loading, session?.id]);

  useEffect(() => () => {
    const recognition = recognitionRef.current;
    if (recognition) {
      recognition.onresult = recognition.onend = recognition.onerror = null;
      recognition.stop();
    }
  }, []);

  useEffect(() => {
    if (!storageWarning && !uploadingPhoto) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [storageWarning, uploadingPhoto]);

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const update = () => setKeyboardOffset(Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop));
    update();
    viewport.addEventListener("resize", update);
    viewport.addEventListener("scroll", update);
    return () => {
      viewport.removeEventListener("resize", update);
      viewport.removeEventListener("scroll", update);
    };
  }, []);

  const jobId = job?.id;
  useEffect(() => {
    if (!jobId || !generating || changingJob) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      let delay = 2000;
      try {
        const next = await apiFetch<GenerationJob>(`/api/generations/${jobId}`, { signal: controller.signal });
        if (controller.signal.aborted) return;
        setJob(next);
        setPollError("");
        if (!generationPending(next)) {
          setSession((current) => current?.id === next.sessionId ? { ...current, status: "active" } : current);
          setGenerationCardOpen(next.status === "succeeded");
          return;
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        if (err instanceof ApiClientError && [401, 404, 410].includes(err.status)) {
          setLoadError(err.message);
          return;
        }
        setPollError("进度连接暂时中断，正在重连。");
        delay = 5000;
      }
      timer = setTimeout(poll, delay);
    };
    timer = setTimeout(poll, 1000);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [jobId, generating, changingJob]);

  const rememberText = (value: string, target: "quick" | "composer") => {
    const draft: WritingDraft = { text: value };
    if (target === "quick") setQuickLine(value);
    else { setComposer(draft); setAgentReplyError(""); }
    const stored = writeWritingDraft(user.id, target === "quick" ? null : session!.id, draft);
    setTextStorageFailed(!stored);
  };

  const dictate = (target: "quick" | "composer") => {
    if (listening) { recognitionRef.current?.stop(); return; }
    const speechWindow = window as Window & { SpeechRecognition?: new () => SpeechRecognitionLike; webkitSpeechRecognition?: new () => SpeechRecognitionLike };
    const Constructor = speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition;
    if (!Constructor) { setNotice("当前浏览器暂不支持语音转文字，可以直接输入。"); return; }
    const recognition = new Constructor();
    recognition.lang = "zh-CN";
    recognition.interimResults = false;
    const initialText = target === "quick" ? quickLine : input;
    recognition.onresult = (event) => {
      const transcript = Array.from(event.results).map((result) => result[0]?.transcript ?? "").join(" ").trim();
      rememberText([initialText, transcript].filter(Boolean).join(" ").slice(0, 5000), target);
    };
    recognition.onerror = ({ error }) => {
      if (error === "aborted") return;
      setNotice(error === "not-allowed" || error === "service-not-allowed" ? "未获得麦克风权限，可以在浏览器设置中允许使用麦克风或直接输入。" :
        error === "audio-capture" ? "未检测到可用的麦克风，可以直接输入。" : "这次没能识别语音，请再试一次或直接输入。");
    };
    recognition.onend = () => { setListening(null); recognitionRef.current = null; };
    recognitionRef.current = recognition;
    try { recognition.start(); setListening(target); setNotice(""); }
    catch { recognitionRef.current = null; setListening(null); setNotice("语音识别暂时无法启动，请检查麦克风权限。"); }
  };

  const persistPhoto = async (sessionId: string | null, file: File | null, moveFromQuick = false) => {
    try {
      await writeDraftPhoto(user.id, sessionId, file, moveFromQuick);
      setPhotoStorageFailed(false);
    } catch {
      setPhotoStorageFailed(true);
    }
  };

  const submitPhoto = async (sessionId: string, file: File) => {
    const form = new FormData();
    form.set("photo", file);
    try {
      const updated = await apiFetch<SessionSnapshot>(`/api/sessions/${sessionId}/photo`, { method: "POST", body: form });
      setSession(updated);
      setPendingPhoto(null);
      await persistPhoto(sessionId, null);
      return true;
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "照片上传失败，可以重试。");
      return false;
    }
  };

  const selectPhoto = async (file: File) => {
    const invalid = validateImageFile(file, "photo");
    if (invalid) { setNotice(invalid); return; }
    setNotice(""); setUploadingPhoto(true); setPendingPhoto(file);
    try {
      await persistPhoto(session?.id ?? null, file);
      if (session) await submitPhoto(session.id, file);
    } finally { setUploadingPhoto(false); }
  };

  const removePendingPhoto = async () => {
    setUploadingPhoto(true); setNotice("");
    await persistPhoto(session?.id ?? null, null);
    setPendingPhoto(null); setUploadingPhoto(false);
  };

  const removeSessionPhoto = async () => {
    if (!session || busy || generating) return;
    setUploadingPhoto(true); setNotice("");
    try { setSession(await apiFetch<SessionSnapshot>(`/api/sessions/${session.id}/photo`, { method: "DELETE" })); }
    catch (err) { setNotice(err instanceof Error ? err.message : "照片移除失败。"); }
    finally { setUploadingPhoto(false); }
  };

  const openSession = (next: SessionSnapshot) => {
    rememberSession(user.id, next.id);
    setSession(next); setJob(null); setComposer({ text: "" }); setPendingPhoto(null);
    setGenerationCardOpen(false); setAgentReplyError(""); setSaveError(""); setPollError("");
  };

  const startSession = async () => {
    if (busy || generating) return;
    if (session && (input || draftText(session.draft) || session.photoAssetId || pendingPhoto) &&
        !window.confirm("开启新日记？当前日记尚未保存到日记本。")) return;
    setCreating(true); setNotice("");
    try {
      await editor.save();
      const next = await apiFetch<SessionSnapshot>("/api/sessions", { method: "POST", body: JSON.stringify({}) });
      openSession(next);
      if (mounted.current && requestedId) router.replace(`/?session=${next.id}`);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "暂时无法开始新的日记。");
    } finally { setCreating(false); }
  };

  const startQuickMusic = async (preset: "relax" | "move") => {
    if (busy) return;
    setCreating(true); setNotice("");
    try {
      const result = await apiFetch<{ session: SessionSnapshot; job: GenerationJob }>("/api/quick-music", { method: "POST", body: JSON.stringify({ preset }) });
      openSession(result.session); setJob(result.job);
      if (mounted.current && requestedId) router.replace(`/?session=${result.session.id}`);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "暂时无法开始生成音乐。");
    } finally { setCreating(false); }
  };

  const startGeneration = async (sessionId: string) => {
    setChangingJob(true); setNotice(""); setSaveError(""); setPollError(""); setGenerationCardOpen(false);
    try {
      await editor.save();
      const next = await apiFetch<GenerationJob>(`/api/sessions/${sessionId}/generate`, { method: "POST", body: JSON.stringify({}) });
      setJob(next);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "暂时无法开始生成。");
    } finally { setChangingJob(false); }
  };

  const startFromLine = async (mode: "generate" | "chat") => {
    const seed = quickLine;
    if (!seed.trim() || busy) return;
    setCreating(true); setNotice("");
    try {
      const next = await apiFetch<SessionSnapshot>("/api/sessions", { method: "POST", body: JSON.stringify({ seed, polish }) });
      openSession(next);
      setQuickLine("");
      if (readWritingDraft(user.id, null).text === quickLine) writeWritingDraft(user.id, null, { text: "" });
      if (pendingPhoto) {
        setPendingPhoto(pendingPhoto);
        await persistPhoto(next.id, pendingPhoto, true);
        if (!await submitPhoto(next.id, pendingPhoto)) return;
      }
      if (mode === "generate") await startGeneration(next.id);
      if (mounted.current && requestedId) router.replace(`/?session=${next.id}`);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "暂时无法开始记录。");
    } finally { setCreating(false); }
  };

  const sendMessage = async () => {
    const content = input;
    if (!content.trim() || !session || pendingTurns.has(session.id) || editingDisabled || pendingPhoto) return;
    const clientMessageId = composer.clientMessageId ?? crypto.randomUUID();
    const outgoing = { text: input, clientMessageId };
    setSending(true); setNotice(""); setAgentReplyError(""); setComposer(outgoing);
    setTextStorageFailed(!writeWritingDraft(user.id, session.id, outgoing));
    try {
      const request = (async () => {
        await editor.save();
        return apiFetch<SentTurn>(`/api/sessions/${session.id}/messages`, { method: "POST", body: JSON.stringify({ content, clientMessageId, polish }) });
      })();
      pendingTurns.set(session.id, request);
      const result = await request;
      applyReply(result.snapshot);
      setComposer({ text: "" });
      if (readWritingDraft(user.id, session.id).clientMessageId === clientMessageId) writeWritingDraft(user.id, session.id, { text: "" });
      if (result.job) { setJob(result.job); setPollError(""); }
      if (result.generationError) setNotice(result.generationError);
    } catch (err) {
      setAgentReplyError(err instanceof Error ? err.message : "消息未能发出，可以编辑后再试。");
    } finally { pendingTurns.delete(session.id); setSending(false); }
  };

  const updateGeneration = async (action: "retry" | "cancel") => {
    if (!job || busy) return;
    setChangingJob(true); setNotice(""); setPollError("");
    try {
      if (action === "retry") await editor.save();
      const next = await changeGeneration(job.id, action);
      setJob(next);
      setSession((current) => current ? { ...current, status: generationPending(next) ? "generating" : "active" } : null);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "暂时无法更新生成任务。");
    } finally { setChangingJob(false); }
  };

  const saveJob = async (title: string) => {
    if (job?.status !== "succeeded" || saving) return;
    if ((input.trim() || pendingPhoto || editor.body !== job.body) && !window.confirm("草稿还有改动。保存生成时的正文和音乐，并结束这篇草稿？")) return;
    setSaving(true); setSaveError("");
    try {
      await editor.save();
      await apiFetch<{ id: string }>(`/api/generations/${job.id}/save`, { method: "POST", body: JSON.stringify({ title }) });
      writeWritingDraft(user.id, job.sessionId, { text: "" });
      if (pendingPhoto) await persistPhoto(job.sessionId, null);
      rememberSession(user.id, null);
      await refresh();
      if (mounted.current) router.push("/diary");
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "保存失败，请稍后再试。");
    } finally { setSaving(false); }
  };

  if (loading) return <LoadingDraft />;
  if (loadError) return <div className="page-scroll loading-panel" role="alert">{loadError} <button className="button button-ghost" type="button" onClick={() => setLoadAttempt((current) => current + 1)}>重新打开</button></div>;
  if (requestedId && !session) return <div className="page-scroll loading-panel" role="status">这篇草稿已结束或已过期。 <Link className="button button-ghost" href="/">返回今天</Link></div>;

  const latestAgentMessage = session ? [...session.messages].reverse().find((message) => message.role === "agent") : undefined;
  const generationReady = job?.status === "succeeded";
  const sessionText = editor.body;
  const today = new Date();
  const noticeView = (notice || storageWarning) && <div className="notice home-notice" role="status">{[notice, storageWarning].filter(Boolean).join(" ")}</div>;
  const pageStyle = { "--keyboard-offset": `${keyboardOffset}px` } as CSSProperties;
  const photoPreview = pendingPhoto && <figure className="draft-photo-preview">
    {previewUrl && <Image src={previewUrl} alt="待上传照片预览" width={76} height={60} unoptimized />}
    <figcaption>{session ? (uploadingPhoto ? "照片上传中…" : "照片待上传") : quickLine.trim() ? pendingPhoto.name : "再写一段文字，就能继续聊聊或生成音乐。"}</figcaption>
    {session && <button type="button" className="button button-ghost" disabled={busy || generating} onClick={() => void selectPhoto(pendingPhoto)}>重新上传</button>}
    <button type="button" className="button button-ghost" disabled={busy || generating} onClick={() => void removePendingPhoto()}>移除已选照片</button>
  </figure>;

  return <div className={`page-scroll home-page${session ? " home-page--session" : ""}`} style={pageStyle}>
    {!session && <div className="home-heading">
      <div className="hero-vinyl" aria-hidden="true"><div className="vinyl-platter vinyl-platter--spinning" /></div>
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
            <button className="button button-large button-primary studio-write-button" onClick={startSession} disabled={busy || Boolean(listening)} aria-busy={creating}>
              {creating ? "正在准备…" : "开始写日记"}
              {creating ? <span className="loading-orbit" aria-hidden="true" /> : <AppIcon name="chat" />}
            </button>
          </div>
        </div>
        <section className="quick-entry-panel" aria-labelledby="quick-entry-title">
          <h2 id="quick-entry-title">随手记</h2>
          {polishMenu}
          <textarea aria-label="日记片段" value={quickLine} maxLength={5000} rows={3} disabled={busy || Boolean(listening)} onChange={(event) => rememberText(event.target.value, "quick")} placeholder="今天有什么值得留住的瞬间？" />
          {photoPreview}
          <div className="studio-entry-actions">
            <div className="quick-entry-tools">
              <button className="button button-ghost dictation-button" type="button" disabled={busy} onClick={() => dictate("quick")} aria-pressed={listening === "quick"}>
                <AppIcon name={listening === "quick" ? "stop" : "mic"} />{listening === "quick" ? "停止" : "语音"}
              </button>
              <button className="button button-ghost" type="button" disabled={busy} onClick={() => quickPhotoRef.current?.click()}>
                <AppIcon name="photo" />{pendingPhoto ? "更换照片" : "照片"}
              </button>
              <input ref={quickPhotoRef} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void selectPhoto(file); }} />
            </div>
            <div className="quick-entry-choices">
              <button className="button button-ghost" disabled={busy || Boolean(listening) || !quickLine.trim()} onClick={() => void startFromLine("chat")}><AppIcon name="chat" />继续聊聊</button>
              <button className="button button-primary" disabled={busy || Boolean(listening) || !quickLine.trim()} onClick={() => void startFromLine("generate")}><AppIcon name="music" />生成音乐</button>
            </div>
          </div>
        </section>
      </section>
      <div className="studio-home-shelf">
        <section className="quick-music-actions" aria-labelledby="quick-music-title">
          <h2 id="quick-music-title">即兴音乐</h2>
          <button type="button" className="quick-music-card quick-music-card--relax"
            onClick={() => void startQuickMusic("relax")} disabled={busy || Boolean(listening)} aria-label="放松片刻，生成舒缓音乐">
            <span className="quick-music-icon"><AppIcon name="breeze" /></span>
            <span><strong>放松片刻</strong><small>舒缓 · 慢节奏</small></span>
          </button>
          <button type="button" className="quick-music-card quick-music-card--move"
            onClick={() => void startQuickMusic("move")} disabled={busy || Boolean(listening)} aria-label="轻快出发，生成轻快音乐">
            <span className="quick-music-icon"><AppIcon name="bolt" /></span>
            <span><strong>轻快出发</strong><small>明亮 · 轻快节奏</small></span>
          </button>
        </section>
        <RecentDiaries />
      </div>
    </>}

    {session && <>
      {generationReady && generationCardOpen && <GenerationCard job={job} onSave={saveJob} onBack={() => setGenerationCardOpen(false)} saving={saving} error={saveError} />}
      <div key={session.id} className="home-writing home-writing--enter">
        <section className="agent-panel" aria-label={`${user.agentName} 的当前回复`}>
          <div className="agent-avatar" aria-hidden="true"><AppIcon name="note" /></div>
          <div className="agent-bubble">
            <div className="agent-bubble-content" aria-live="polite" aria-atomic="true">
              {sending ? <div className="agent-thinking" role="status"><span className="typing-dots" aria-hidden="true"><i /><i /><i /></span><span>正在倾听…</span></div> : agentReplyError ? <div className="agent-reply-error" role="alert"><span>{agentReplyError}</span><button type="button" disabled={editingDisabled || !input.trim()} onClick={() => void sendMessage()}>重试</button></div> : latestAgentMessage ? <AnimatedAgentMessage key={latestAgentMessage.id} content={latestAgentMessage.content} /> : <div className="agent-message"><p>今天有什么值得记下来的？</p></div>}
            </div>
          </div>
        </section>
        <section className="paper-card">
          <div className="paper-meta"><span><AppIcon name="diary" />日记草稿</span>{polishMenu}<time dateTime={session.createdAt}>{formatDate(session.createdAt)} · {formatTime(session.createdAt)}</time></div>
          <textarea className="paper-lines" aria-label="日记正文" placeholder="从一句话开始，写下你想留住的片段。" value={sessionText}
            maxLength={MAX_DIARY_BODY_LENGTH} readOnly={creating || changingJob || saving || generating || session.status !== "active"} onChange={event => editor.change(event.target.value)}
            onBlur={() => { if (!editor.error) void editor.save()?.catch(() => {}); }} />
          {editor.error && <div className="draft-save-error" role="alert">{editor.error}
            {editor.conflict === null ? <button type="button" onClick={() => void editor.save()?.catch(() => {})}>重新保存</button> :
              <><p>服务器上的正文</p><pre>{editor.conflict || "（空白）"}</pre>
                <button type="button" onClick={() => editor.resolve(sessionText)}>保留我的编辑</button>
                <button type="button" onClick={() => editor.resolve(editor.conflict!)}>采用服务器正文</button></>}
          </div>}
          {session.photoAssetId && <div className="paper-photo"><Image src={mediaUrl(session.photoAssetId)!} alt="今天的照片" width={180} height={135} unoptimized /><button type="button" disabled={editingDisabled} onClick={() => void removeSessionPhoto()} aria-label="移除照片"><AppIcon name="close" /></button></div>}
          {photoPreview}
        </section>
        <div className="home-session-footer">
          {generating && job && <section className="creation-progress creation-progress--staged">
            <div role="status"><strong>{generationLabel(job)}</strong><p>{pollError || <>{job.errorMessage || "预计需要几分钟。"}可到<Link href="/diary">日记本</Link>查看进度。</>}</p></div>
            <ol className="stage-track" aria-label="生成阶段">
              {(["finalizing", "music", "cover", "complete"] as const).map((stage, index) => {
                const order = ["finalizing", "music", "cover", "complete"];
                const current = order.indexOf(job.stage);
                const state = index < current ? "is-done" : index === current ? "is-active" : "";
                const labels = { finalizing: "整理日记", music: "谱写音乐", cover: "绘制封面", complete: "完成" };
                return <li key={stage} className={state} aria-current={index === current ? "step" : undefined}>{labels[stage]}</li>;
              })}
            </ol>
            <button type="button" className="button button-ghost" disabled={busy} onClick={() => void updateGeneration("cancel")}>取消生成</button>
          </section>}
          {job?.status === "failed" && <section className="generation-failed" role="alert"><div><strong>{generationLabel(job)}</strong><p>{job.errorMessage || "可以从中断的步骤继续。"}</p></div><button className="button button-ghost" disabled={busy} onClick={() => void updateGeneration("retry")}>再试一次</button></section>}
          {job?.status === "cancelled" && <div className="creation-progress" role="status">生成已取消，可以继续编辑草稿。</div>}
          {generationReady && !generationCardOpen && <section className="creation-progress"><strong>音乐日记已完成</strong><img className="creation-progress__wave creation-progress__wave--desktop" src="/brand/wave-pill-desktop.svg" alt="" aria-hidden="true" /><img className="creation-progress__wave creation-progress__wave--mobile" src="/brand/wave-pill-mobile.svg" alt="" aria-hidden="true" /><button type="button" className="button button-primary" onClick={() => { setSaveError(""); setGenerationCardOpen(true); }}>查看成品</button></section>}
          {noticeView}
          <form className="composer" onSubmit={(event) => { event.preventDefault(); void sendMessage(); }}>
            <div className="composer-input">
              <textarea ref={textareaRef} aria-label="日记消息" value={input} onChange={(event) => rememberText(event.target.value, "composer")} onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault(); void sendMessage(); } }} placeholder="写下此刻想说的话…" maxLength={5000} rows={1} disabled={editingDisabled} />
              <div className="composer-actions">
                <input ref={photoInputRef} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void selectPhoto(file); }} />
                <button type="button" className="composer-tool-button" onClick={() => photoInputRef.current?.click()} disabled={editingDisabled} title="添加照片"><AppIcon name="photo" /><span>照片</span></button>
                <button type="button" className="composer-tool-button dictation-button" onClick={() => dictate("composer")} disabled={busy || generating || session.status !== "active"} aria-pressed={listening === "composer"} title="语音转文字"><AppIcon name={listening === "composer" ? "stop" : "mic"} /><span>{listening === "composer" ? "停止" : "语音"}</span></button>
                <button type="button" className="composer-tool-button" onClick={() => void startSession()} disabled={editingDisabled} title="新开日记"><AppIcon name="newDiary" /><span>新日记</span></button>
                <button type="submit" className="composer-send-button" disabled={!input.trim() || editingDisabled || Boolean(pendingPhoto)} title="发送消息"><AppIcon name="send" /><span>发送</span></button>
              </div>
            </div>
          </form>
          {!generating && <button type="button" className="button button-primary composer-generation" disabled={editingDisabled || !sessionText.trim() || Boolean(input.trim()) || Boolean(pendingPhoto)} onClick={() => void startGeneration(session.id)}>
            <AppIcon name="music" />{input.trim() ? "先发送文字，再生成音乐" : pendingPhoto ? "先上传照片，再生成音乐" : "结束交流并生成音乐"}
          </button>}
        </div>
      </div>
    </>}
    {!session && noticeView}
  </div>;

}

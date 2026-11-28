import { HttpError } from "./errors";
import { expiresAtIso } from "./config";
import { createActiveSession, deleteActiveSession, getActiveSession, getGenerationJob, getSessionMessages, addSessionMessage, markExpiredSessions, setActiveSessionStatus, touchActiveSession } from "./repositories";
import { DEFAULT_AGENT_STATE, EMPTY_DIARY_DRAFT, draftText, mergeAgentState, type AgentState, type DiaryDraft, type MusicDirection, type SessionSnapshot, type GenerationJob } from "@/lib/types";
import { declinesGeneration, explicitlyRequestsGeneration, generateAgentTurn, needsImmediateSupport } from "./providers";
import { enforceRateLimit } from "./rate-limit";

import { getDb } from "./db";
import { queueSessionGeneration } from "./generation";

const runtime = globalThis as typeof globalThis & { __melodayPendingMessages?: Set<string> };
const pendingMessages = runtime.__melodayPendingMessages ??= new Set<string>();

export function assertSessionIdle(id: string): void {
  if (pendingMessages.has(id)) throw new HttpError(409, "MESSAGE_IN_PROGRESS", "请等待当前回复完成。");
}

export function newSession(userId: string): SessionSnapshot {
  enforceRateLimit("session", userId, { limit: 20, windowMs: 60 * 60 * 1000 });
  markExpiredSessions();
  const id = createActiveSession({ userId, expiresAt: expiresAtIso() });
  return getSessionSnapshot(id, userId)!;
}

export function newSeededSession(userId: string, content: string): SessionSnapshot {
  const text = content.trim();
  if (!text || text.length > 5000) throw new HttpError(400, "INVALID_SEED", "请写下 1 到 5000 字的今日片段。");
  const session = newSession(userId);
  addSessionMessage(session.id, "user", text);
  addSessionMessage(session.id, "agent", "我记下了。如果还想多说一点，我会继续听；也可以直接把这一刻写成音乐日记。");
  touchActiveSession(session.id, { state: DEFAULT_AGENT_STATE, draft: { ...EMPTY_DIARY_DRAFT, recentText: text, userTurnCount: 1 }, expiresAt: expiresAtIso() });
  return getSessionSnapshot(session.id, userId)!;
}

export type QuickMusicPreset = "relax" | "move";

type QuickMusicDetails = {
  userMessage: string;
  agentMessage: string;
  diaryText: string;
  emotion: string;
  musicDirection: MusicDirection;
};

const quickMusicPresets: Record<QuickMusicPreset, QuickMusicDetails> = {
  relax: {
    userMessage: "我想放松一下，听一段音乐。",
    agentMessage: "好，给此刻留下一段舒缓的旋律。",
    diaryText: "想给自己留一点安静的时间，在舒缓的旋律里慢慢放松下来。",
    emotion: "放松",
    musicDirection: { mood: "宁静、放松、治愈", tempo: "慢速", style: "舒缓的氛围音乐", instruments: ["轻柔钢琴", "环境音", "温暖弦乐"] },
  },
  move: {
    userMessage: "我想动起来，听一段欢快的音乐。",
    agentMessage: "好呀，给此刻留下一段轻快、有活力的旋律。",
    diaryText: "想让身体和心情都跟着节奏轻快起来，给此刻一点明亮的能量。",
    emotion: "欢快",
    musicDirection: { mood: "欢快、明亮、充满活力", tempo: "中快速", style: "轻快的流行电子音乐", instruments: ["律动鼓点", "明亮吉他", "合成器"] },
  },
};

export function newQuickMusicSession(userId: string, preset: QuickMusicPreset): SessionSnapshot {
  const session = newSession(userId);
  const details = quickMusicPresets[preset];
  const draft: DiaryDraft = { ...EMPTY_DIARY_DRAFT, recentText: details.diaryText, userTurnCount: 1 };
  const state: AgentState = { ...DEFAULT_AGENT_STATE, emotion: details.emotion, responseNeed: "鼓励", musicDirection: details.musicDirection, completeness: 1 };
  addSessionMessage(session.id, "user", details.userMessage);
  addSessionMessage(session.id, "agent", details.agentMessage);
  touchActiveSession(session.id, { state, draft, expiresAt: expiresAtIso() });
  return getSessionSnapshot(session.id, userId)!;
}

export function getSessionSnapshot(id: string, userId: string): SessionSnapshot | null {
  markExpiredSessions();
  const session = getActiveSession(id, userId);
  if (!session) return null;
  return {
    id: session.id,
    status: session.status,
    createdAt: session.createdAt,
    lastActivityAt: session.lastActivityAt,
    expiresAt: session.expiresAt,
    state: session.state,
    draft: session.draft,
    messages: getSessionMessages(id),
    photoAssetId: session.photoAssetId,
  };
}

function assertActive(id: string, userId: string): SessionSnapshot {
  assertSessionIdle(id);
  const snapshot = getSessionSnapshot(id, userId);
  if (!snapshot) throw new HttpError(404, "SESSION_NOT_FOUND", "这段临时日记已经结束了。");
  if (snapshot.status !== "active") throw new HttpError(409, "SESSION_NOT_ACTIVE", "当前日记不在可继续编辑状态。");
  return snapshot;
}

type MessageResult = {
  snapshot: SessionSnapshot;
  shouldGenerate: boolean;
  generationReason: string | null;
  job: GenerationJob | null;
  generationError: string | null;
};

export async function receiveMessage(id: string, userId: string, userName: string, content: string, clientMessageId?: string): Promise<MessageResult> {
  const db = getDb();
  if (clientMessageId) {
    const receipt = db.prepare(`
      SELECT m.content, m.requested_job_id, m.generation_error FROM session_messages m
      JOIN active_sessions s ON s.id = m.session_id WHERE s.user_id = ? AND s.id = ? AND m.client_id = ?
    `).get(userId, id, clientMessageId) as { content: string; requested_job_id: string | null; generation_error: string | null } | undefined;
    if (receipt) {
      if (receipt.content !== content) throw new HttpError(409, "MESSAGE_CONFLICT", "这条消息已经发送，请刷新后再试。");
      const job = receipt.requested_job_id ? getGenerationJob(receipt.requested_job_id, userId) : null;
      return { snapshot: getSessionSnapshot(id, userId)!, shouldGenerate: Boolean(job), generationReason: null, job, generationError: receipt.generation_error };
    }
  }
  const before = assertActive(id, userId);
  enforceRateLimit("message", userId, { limit: 40, windowMs: 60 * 60 * 1000 });
  pendingMessages.add(id);
  try {
    const reply = await generateAgentTurn({ userName, userMessage: content, state: before.state, draft: before.draft, recentMessages: before.messages.slice(-12) });
    const state = mergeAgentState(before.state, reply.statePatch);
    const draft: DiaryDraft = {
      ...before.draft,
      userTurnCount: before.draft.userTurnCount + 1,
      turnsSinceOrganization: 0,
      recentText: [before.draft.recentText, content.trim()].filter(Boolean).join("\n"),
    };
    const explicit = explicitlyRequestsGeneration(content);
    const requested = !declinesGeneration(content) && !needsImmediateSupport(content) && (explicit || (draft.userTurnCount >= 8 && (reply.shouldGenerate || state.completeness >= 0.8)));
    const replyText = reply.replyParts.join("\n");
    const recordTurn = (job: GenerationJob | null, generationError: string | null) => {
      const message = addSessionMessage(id, "user", content);
      db.prepare("UPDATE session_messages SET client_id = ?, requested_job_id = ?, generation_error = ? WHERE id = ?")
        .run(clientMessageId ?? null, job?.id ?? null, generationError, message.id);
      // The application owns statements about work starting. A model reply alone never enqueues work.
      let text = replyText;
      if (job) text = "已经记下你的故事，音乐日记已加入生成队列。";
      else if (generationError) text = "已经记下你的故事。可以稍后点“结束交流并生成”继续。";
      else if (reply.shouldGenerate || /(?:正在|现在|开始|马上|这就|已经|接下来(?:会)?|我(?:会|来))[^，,。！？\n]{0,28}(?:生成|制作|创作|谱写|写成|整理成)/u.test(replyText)) {
        text = "我记下了。你还想补充什么细节？";
      }
      addSessionMessage(id, "agent", text);
      touchActiveSession(id, { state, draft, expiresAt: expiresAtIso() });
    };

    let job: GenerationJob | null = null;
    let generationError: string | null = null;
    if (requested) {
      try {
        job = await queueSessionGeneration({ sessionId: id, userId, musicDirection: state.musicDirection }, queued => recordTurn(queued, null));
      } catch (error) {
        generationError = error instanceof HttpError ? error.message : "任务暂时无法启动，请稍后再试。";
      }
    }
    if (!job) db.transaction(() => recordTurn(null, generationError))();
    return {
      snapshot: getSessionSnapshot(id, userId)!, shouldGenerate: Boolean(job),
      generationReason: job ? (explicit ? "用户主动要求生成" : reply.generationReason ?? "日记信息已经收集完成") : null,
      job, generationError,
    };
  } finally {
    pendingMessages.delete(id);
  }
}

export function endSession(id: string, userId: string): void {
  assertActive(id, userId);
  setActiveSessionStatus(id, "abandoned");
  deleteActiveSession(id);
}

export function markSessionActive(id: string, userId: string): void {
  getDb().prepare("UPDATE active_sessions SET status = 'active', last_activity_at = ?, expires_at = ? WHERE id = ? AND user_id = ? AND status = 'generating'")
    .run(new Date().toISOString(), expiresAtIso(), id, userId);
}

export function sessionBody(id: string, userId: string): { text: string; state: AgentState } {
  const snapshot = assertActive(id, userId);
  return { text: draftText(snapshot.draft), state: snapshot.state };
}

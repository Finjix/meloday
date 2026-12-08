import { HttpError } from "./errors";
import { expiresAtIso } from "./config";
import { createActiveSession, deleteActiveSession, getActiveSession, getGenerationJob, getSessionMessages, addSessionMessage, markExpiredSessions, setActiveSessionStatus, touchActiveSession } from "./repositories";
import { DEFAULT_AGENT_STATE, EMPTY_DIARY_DRAFT, MAX_DIARY_BODY_LENGTH, draftText, mergeAgentState, type AgentState, type DiaryDraft, type MusicDirection, type SessionSnapshot, type SavedDraft, type GenerationJob } from "@/lib/types";
import { generateAgentTurn } from "./providers";
import { enforceRateLimit } from "./rate-limit";

import { getDb } from "./db";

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

export async function newSeededSession(userId: string, content: string, userName = "", polish = true): Promise<SessionSnapshot> {
  if (!content.trim() || content.length > 5000) throw new HttpError(400, "INVALID_SEED", "请写下 1 到 5000 字的今日片段。");
  const session = newSession(userId);
  try {
    return (await receiveMessage(session.id, userId, userName, content, undefined, polish)).snapshot;
  } catch (error) {
    // A failed first turn must not replace the user's last draft with an empty session.
    getDb().prepare(`DELETE FROM active_sessions WHERE id = ? AND status = 'active'
      AND body_revision = 0 AND user_turn_count = 0 AND photo_asset_id IS NULL`).run(session.id);
    throw error;
  }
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

function activeSession(id: string, userId: string) {
  markExpiredSessions();
  const session = getActiveSession(id, userId);
  if (!session) throw new HttpError(404, "SESSION_NOT_FOUND", "这段临时日记已经结束了。");
  if (session.status !== "active") throw new HttpError(409, "SESSION_NOT_ACTIVE", "当前日记不在可继续编辑状态。");
  return session;
}

export function editSessionBody(id: string, userId: string, base: string, body: string, baseRevision?: number): SavedDraft {
  return getDb().transaction(() => {
    const session = activeSession(id, userId);
    const saved = { id, draft: session.draft, lastActivityAt: session.lastActivityAt };
    const current = draftText(session.draft);
    if (body === current) return saved;
    let appended = "";
    if (base !== current) {
      // Only rebase over new chat paragraphs. Any manual edit replaces stableText.
      const { stableText, recentText, bodyRevision } = session.draft;
      const prefix = base ? base + "\n" : "";
      if (baseRevision !== undefined && bodyRevision === baseRevision + 1 && stableText === body) return saved;
      if (baseRevision === undefined || bodyRevision !== baseRevision || !current.startsWith(prefix)) {
        throw new HttpError(409, "DRAFT_CONFLICT", "正文已在别处更新，请核对后再保存。");
      }
      appended = base === stableText ? recentText : current.slice(prefix.length);
    }
    const draft = { ...session.draft, stableText: body, recentText: appended, bodyRevision: (session.draft.bodyRevision ?? 0) + 1 };
    if (draftText(draft).length > MAX_DIARY_BODY_LENGTH) throw new HttpError(400, "BODY_TOO_LONG", "正文最多可写 30000 字。");
    const lastActivityAt = touchActiveSession(id, { state: session.state, draft, expiresAt: expiresAtIso() });
    return { id, draft, lastActivityAt };
  })();
}

type MessageResult = {
  snapshot: SessionSnapshot;
  shouldGenerate: boolean;
  generationReason: string | null;
  job: GenerationJob | null;
  generationError: string | null;
};

export async function receiveMessage(id: string, userId: string, userName: string, content: string, clientMessageId?: string, polish = true): Promise<MessageResult> {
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
  assertSessionIdle(id);
  const before = activeSession(id, userId);
  enforceRateLimit("message", userId, { limit: 40, windowMs: 60 * 60 * 1000 });
  pendingMessages.add(id);
  try {
    const reply = await generateAgentTurn({ userName, userMessage: content, polish, state: before.state, draft: before.draft, recentMessages: getSessionMessages(id).slice(-12) });
    const state = mergeAgentState(before.state, reply.statePatch);
    db.transaction(() => {
      // The author can edit the paper while the model is answering.
      const current = activeSession(id, userId);
      const draft: DiaryDraft = {
        ...current.draft,
        userTurnCount: current.draft.userTurnCount + 1,
        turnsSinceOrganization: 0,
        recentText: [current.draft.recentText, (polish && reply.diaryParagraph) || content].filter(Boolean).join("\n"),
      };
      if (draftText(draft).length > MAX_DIARY_BODY_LENGTH) throw new HttpError(400, "BODY_TOO_LONG", "正文最多可写 30000 字，请缩短后再发送。");
      const message = addSessionMessage(id, "user", content);
      db.prepare("UPDATE session_messages SET client_id = ? WHERE id = ?").run(clientMessageId ?? null, message.id);
      addSessionMessage(id, "agent", reply.replyParts.join("\n"));
      touchActiveSession(id, { state, draft, expiresAt: expiresAtIso() });
    })();
    return { snapshot: getSessionSnapshot(id, userId)!, shouldGenerate: false, generationReason: null, job: null, generationError: null };
  } finally {
    pendingMessages.delete(id);
  }
}

export function endSession(id: string, userId: string): void {
  assertSessionIdle(id);
  activeSession(id, userId);
  setActiveSessionStatus(id, "abandoned");
  deleteActiveSession(id);
}

export function markSessionActive(id: string, userId: string): void {
  getDb().prepare("UPDATE active_sessions SET status = 'active', last_activity_at = ?, expires_at = ? WHERE id = ? AND user_id = ? AND status = 'generating'")
    .run(new Date().toISOString(), expiresAtIso(), id, userId);
}

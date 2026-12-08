export type DiaryCheckinStatus = {
  checkedToday: boolean;
  totalDays: number;
  progress: number;
  rewardReady: boolean;
};

export type User = {
  id: string;
  username: string;
  displayName: string;
  agentName: string;
  avatarAssetId: string | null;
  diaryLimit: number;
  createdAt: string;
};

export type SessionStatus = "active" | "generating" | "completed" | "abandoned" | "expired";

export type ResponseNeed = "倾听" | "安慰" | "共鸣" | "鼓励" | "轻松闲聊" | "继续追问";

export type MusicDirection = {
  mood: string;
  tempo: string;
  style: string;
  instruments: string[];
};

export type AgentState = {
  event: string;
  emotion: string;
  emotionChange: string;
  importantDetails: string[];
  responseNeed: ResponseNeed;
  musicDirection: MusicDirection;
  completeness: number;
};

export type AgentStatePatch = Omit<Partial<AgentState>, "musicDirection"> & { musicDirection?: Partial<MusicDirection> };

export type DiaryDraft = {
  bodyRevision?: number;
  stableText: string;
  recentText: string;
  userTurnCount: number;
  turnsSinceOrganization: number;
};

export type ChatMessage = {
  id: string;
  clientMessageId?: string | null;
  role: "user" | "agent";
  content: string;
  createdAt: string;
};

export type AgentReply = {
  replyParts: string[];
  diaryParagraph?: string;
  statePatch: AgentStatePatch;
};

export type SessionSnapshot = {
  id: string;
  status: SessionStatus;
  createdAt: string;
  lastActivityAt: string;
  expiresAt: string;
  state: AgentState;
  draft: DiaryDraft;
  messages: ChatMessage[];
  photoAssetId: string | null;
};

export type SavedDraft = Pick<SessionSnapshot, "id" | "draft" | "lastActivityAt">;

export type GenerationStatus = "queued" | "running" | "succeeded" | "failed" | "cancelled";
export type GenerationStage = "finalizing" | "music" | "cover" | "complete";

export const MAX_DIARY_BODY_LENGTH = 30_000;

export type DiaryCard = {
  title: string;
  summary: string;
  body: string;
  musicDirection: MusicDirection;
  audioAssetId: string | null;
  coverAssetId: string | null;
};

export type GenerationJob = DiaryCard & {
  titleOptions?: string[];
  id: string;
  sessionId: string;
  parentGenerationId: string | null;
  status: GenerationStatus;
  stage: GenerationStage;
  feedback: string | null;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
};

export type DiaryEntry = DiaryCard & {
  id: string;
  generationId: string;
  createdAt: string;
  updatedAt: string;
  publishedAt: string | null;
  photoAssetId: string | null;
};

export type DiaryRevision = DiaryCard & {
  id: string;
  entryId: string;
  photoAssetId: string | null;
  reason: "edit" | "music" | "cover" | "restore";
  createdAt: string;
};

export type DiaryRegeneration = {
  id: string;
  entryId: string;
  kind: "music" | "cover";
  status: GenerationStatus;
  errorMessage: string | null;
  createdAt: string;
  updatedAt: string;
};

export type CommunityItem = {
  entryId: string;
  title: string;
  summary: string;
  audioAssetId: string | null;
  coverAssetId: string | null;
  authorName: string;
  authorAvatarAssetId: string | null;
  publishedAt: string;
};

export type SharedDiaryEntry = Omit<CommunityItem, "entryId"> & { id: string };

export const DEFAULT_AGENT_STATE: AgentState = {
  event: "",
  emotion: "",
  emotionChange: "",
  importantDetails: [],
  responseNeed: "倾听",
  musicDirection: {
    mood: "温柔、真诚",
    tempo: "中慢速",
    style: "轻盈的氛围音乐",
    instruments: ["钢琴", "木吉他", "柔和弦乐"],
  },
  completeness: 0,
};

export const EMPTY_DIARY_DRAFT: DiaryDraft = {
  stableText: "",
  recentText: "",
  userTurnCount: 0,
  turnsSinceOrganization: 0,
};

export function mergeAgentState(current: AgentState, patch: AgentStatePatch): AgentState {
  return {
    ...current,
    ...patch,
    importantDetails: Array.from(new Set(patch.importantDetails ?? current.importantDetails)).slice(0, 24),
    musicDirection: {
      ...current.musicDirection,
      ...(patch.musicDirection ?? {}),
      instruments: patch.musicDirection?.instruments ?? current.musicDirection.instruments,
    },
    completeness: Math.min(1, Math.max(0, Number(patch.completeness ?? current.completeness))),
  };
}

export function draftText(draft: DiaryDraft): string {
  return [draft.stableText, draft.recentText].filter(Boolean).join("\n\n");
}

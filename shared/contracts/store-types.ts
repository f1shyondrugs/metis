import type { SharePreview } from "@/shared/sharing/share-preview-metadata";
import type { ChatShareNoteSelection } from "@/shared/contracts/chat-share-notes";

export type ToolPart = {
  id: string;
  name: string;
  status: "running" | "completed" | "error" | string;
  /** UI-only: the exact question has a locally rendered, persisted answer. */
  questionResolved?: boolean;
  /** Presentation phase, reported from real provider input-stream events. */
  phase?: "preparing" | "executing";
  /** Number of serialized argument characters received, never an estimated token count. */
  inputChars?: number;
  detail?: string;
  kind?: "plan" | "edit" | "read" | "shell" | "subagent" | "mcp" | "canvas" | "note" | "todo" | "browser" | "memory" | "automation" | "compaction" | "other";
  source?: "mcp" | "native" | "browser";
  path?: string;
  /** Small, durable record of a successful file edit; null excludes dry runs/no-ops. */
  editedFile?: import("../../features/chat/transcript/edited-files").EditedFile | null;
  input?: string;
  result?: string;
  research?: import("../../features/chat/transcript/research-progress").ResearchProgress;
  /** Server-derived research route, retained before wrapper input truncation; never read from result bodies. */
  researchToolName?: string;
  /** UI-only URL for a large persisted output, loaded on expansion. */
  resultUrl?: string;
  /** UI-only URL for full tool arguments, loaded on expansion. */
  inputUrl?: string;
  todos?: Array<{ id?: string; content: string; status?: string }>;
  subagent?: {
    agentId?: string;
    chatId?: string;
    title?: string;
    mode?: string;
    model?: string;
    prompt?: string;
    thinking?: string;
    messages?: Array<{ role: string; text: string; timestamp?: string }>;
    tools?: ToolPart[];
  };
  diff?: {
    before?: string;
    after?: string;
    additions?: number;
    deletions?: number;
  };
};

export type ChatMessage = {
  btwCursor?: import("@/features/chat/transcript/question-transcript").QuestionTranscriptCursor;
  btwReplyId?: string; // Durable assistant row split at btwCursor for presentation only.
  importedTextEncoding?: "uri-component-v1";
  authorId?: string;
  authorName?: string;
  /** UI-only estimate from the full transcript before deferring raw outputs. */
  contextTokenEstimate?: number;
  /** UI-only cursors for deferred activity and unusually long message text. */
  eventsUrl?: string;
  eventOffset?: number;
  historyPosition?: number;
  contentUrl?: string;
  /** UI-only program activity; the agent still receives the original transcript. */
  programEvent?: import("../../features/chat/run/chat-program-events").ChatProgramEvent;
  questionAnswer?: import("../../features/chat/transcript/question-transcript").QuestionAnswerReference;
  id: string;
  role: "user" | "assistant" | "system";
  content: string;
  errorMessage?: string;
  referenceText?: string;
  assistantDeviceId?: string;
  thinking?: string;
  tools?: ToolPart[];
  parts?: MessagePart[];
  suggestions?: Array<string | { label: string; prompt: string }>;
  references?: Array<{
    kind: string;
    id: string;
    label: string;
    source?: "explicit" | "pinned";
    detail?: string;
    path?: string;
    content?: string;
  }>;
  attachments?: Array<{
    id: string;
    name: string;
    mimeType: string;
    kind: "image" | "file";
    storedName: string;
    size: number;
  }>;
  runMetadata?: {
    providerId?: string;
    modelId?: string;
    connectionId?: string;
    outputTokens?: number;
    inputTokens?: number;
    cachedInputTokens?: number;
    cacheWriteInputTokens?: number;
    inputTokensEstimated?: boolean;
    totalTokens?: number;
    totalProcessedTokens?: number;
    tokenUsageScope?: "turn";
    servedModelId?: string;
    contextUsedTokens?: number;
    contextWindow?: number;
    configuredContextWindow?: number;
    reasoningEffort?: string;
    speedMode?: string;
    contextWindowSource?: "provider" | "runtime" | "stored-provider" | "registry" | "catalog" | "inferred" | "estimate";
    maxOutputTokens?: number;
    compactsAutomatically?: boolean;
    autoCompactThreshold?: number;
    costUsd?: number;
    completedAt: string;
  };
  createdAt: string;
};

export type MessagePart =
 | import("./provider-retry").ProviderRetryPart
  | import("../../features/chat/run/run-control-event").RunControlPart
 | { type: "thinking"; content: string; done?: boolean; durationMs?: number }
 | ({ type: "tool" } & ToolPart)
 | {
 type: "compaction";
 id: string;
 name: "context_compaction";
 kind: "compaction";
 status: "started" | "completed" | "error";
 systemTriggered: true;
 beforeTokens?: number;
 targetTokens?: number;
 afterTokens?: number;
 removedMessages?: number;
 message?: string;
 }
 | { type: "text"; content: string };

export type WorkspaceItem = {
  id: string;
  type: "canvas" | "plan";
  name: string;
  content: string;
  createdAt: string;
  updatedAt: string;
  version?: number;
  scope?: "chat" | "global";
  idempotencyKey?: string;
};

export type NoteScope = "global" | "chat" | "workspace";
export type NoteAuthor = "user" | "agent";

export type NotePosition = {
  x: number;
  y: number;
};

export type NoteSize = {
  width: number;
  height: number;
};

export type NoteKind = "note" | "issuebook" | "project" | "learned_fact" | "image" | "file";

export type NoteTodo = {
  id: string;
  content: string;
  status: "pending" | "in_progress" | "completed";
  chatIds?: string[];
};

export type SharedNote = {
  id: string;
  ownerId?: string;
  chatId?: string;
  workspaceId?: string;
  scope: NoteScope;
  kind?: NoteKind;
  asset?: import("@/shared/attachments/upload-limits").UploadedFile;
  title: string;
  content: string;
  todos?: NoteTodo[];
  color: string;
  position: NotePosition;
  size: NoteSize;
  author: NoteAuthor;
  createdAt: string;
  updatedAt: string;
  archived: boolean;
  version: number;
  projectId?: string;
  /** Set only by the issue document store; title/content are shared with this issue. */
  issueId?: string;
  /** Legacy notes without hierarchy metadata are root Markdown pages. */
  parentId?: string | null;
  sortKey?: number;
  formatVersion?: number;
  icon?: string | null;
  cover?: string | null;
  fullWidth?: boolean;
  favorite?: boolean;
  childCount?: number;
  hasChildren?: boolean;
};

export type Project = {
  id: string;
  membershipRole?: "owner" | "member";
  ownerId?: string;
  name: string;
  mode?: "chat" | "agents";
  allowAgentManagement?: boolean;
  defaultModelEnabled?: boolean;
  defaultModelId?: string;
  defaultModelParams?: Array<{ id: string; value: string }>;
  hideChatsFromAll?: boolean;
  icon: string;
  color: string;
  instructions: string;
  memoryMode: "default" | "project_only";
  disabledSkillIds: string[];
  memories: Memory[];
  logoMimeType?: string;
  logoStoredName?: string;
  createdAt: string;
  updatedAt: string;
};

export type ProjectFile = {
  id: string;
  projectId: string;
  ownerId?: string;
  name: string;
  mimeType: string;
  text?: string;
  storedName?: string;
  size: number;
  createdAt: string;
};

export type NoteActivity = {
  id: string;
  noteId: string;
  actor: NoteAuthor;
  action: "created" | "updated" | "archived" | "restored" | "deleted";
  createdAt: string;
  summary?: string;
  before?: SharedNote;
  after?: SharedNote;
};

export type SnapshotAvailability = "available" | "restored" | "needs_attention" | "not_available";

export type SessionSnapshot = {
  id: string;
  chatId: string;
  ownerId?: string;
  schemaVersion: number;
  createdAt: string;
  updatedAt: string;
  checkpoint: "important" | "periodic" | "shutdown" | "recovery";
  activeWorkspaceId?: string | null;
  workspaceTab?: ChatSessionState["workspaceTab"];
  workspaceOpen?: boolean;
  draft?: string;
  filters?: Record<string, string | boolean | number | null>;
  runStatus: ChatRunStatus;
  resumeMarker?: {
    jobId?: string;
    runId?: string;
    safe: boolean;
    reason?: string;
  };
  browser?: {
    tabs: BrowserTab[];
    activeTabId?: string;
    reachable: boolean;
  };
  terminals?: Array<{
    id: string;
    sessionId?: string;
    cwd: string;
    processId?: number;
    lastOutput?: string;
    exitCode?: number | null;
    running?: boolean;
    reachable: boolean;
  }>;
  notesView?: {
    x: number;
    y: number;
    zoom: number;
    selectedNoteId?: string | null;
  };
  availability: SnapshotAvailability;
  migration?: {
    fromVersion?: number;
    warnings?: string[];
  };
};

export type VoiceInputSettings = {
  enabled: boolean;
  maxDurationSeconds: number;
  provider: "openai" | "local" | "custom" | "browser";
  modelId: string;
  realtime: boolean;
  endpoint?: string;
  connectionId?: string;
  language?: string;
  dictionary?: string[];
  autoInsertDraft: boolean;
  deleteAudioAfterTranscription: boolean;
};

export type VoiceJobStatus = "queued" | "uploading" | "transcribing" | "completed" | "failed" | "cancelled";

export type VoiceTranscriptionJob = {
  id: string;
  ownerId?: string;
  chatId?: string;
  status: VoiceJobStatus;
  mimeType: string;
  durationSeconds: number;
  sizeBytes: number;
  transcript?: string;
  error?: string;
  createdAt: string;
  updatedAt: string;
};

export type BrowserTab = {
  id: string;
  title: string;
  url: string;
};

export type BrowserContext = {
  tabs: BrowserTab[];
  activeTabId: string;
  sessionKey: string;
  updatedAt: string;
};

export type PendingChatQuestion = import("../../features/chat/transcript/question-contract").PendingChatQuestion;

export type ChatRunStatus =
  | "idle"
  | "running"
  | "paused"
  | "waiting_for_user"
  | "waiting_input"
  | "completed"
  | "cancelled"
  | "failed"
  | "interrupted"
  | "error";

export type ChatBadge = "blue" | "red";

export type ChatShare = {
  id: string;
  active: boolean;
  passwordHash?: string;
  accessKey?: string;
  preview?: SharePreview;
  noteArtifacts?: ChatShareNoteSelection[];
  content?: {
    attachments?: boolean;
    thinking?: boolean;
    tools?: boolean;
    suggestions?: boolean;
    sources?: boolean;
    workspaces?: boolean;
  };
  createdAt: string;
  updatedAt: string;
};

export type ChatInputState = {
  composer: string;
  queuedFollowUps: Array<{ id: string; text: string; referenceText?: string }>;
  browserUrl?: string;
  extraFields?: Record<string, unknown>;
  updatedAt: string;
};

export type ProviderSessionBinding = {
  execution: "cursor-agent" | "codex-sdk" | "claude-agent" | "antigravity-cli" | "grok-cli" | "opencode-cli" | "ai-sdk";
  connectionId: string;
  contextOwner: "native" | "metis";
  /** Cursor/session that completed at least one persisted turn. */
  lastKnownGoodCursor?: string;
  /** Newly observed cursor; promoted only after the turn is durably completed. */
  candidateCursor?: string;
  modelId?: string;
  /** Native cumulative usage at the last completed turn, scoped to this cursor. */
  lastUsageTotals?: { inputTokens: number; outputTokens: number; cachedInputTokens?: number; cacheWriteInputTokens?: number };
  /** Claude Code's running session cost after the last turn, to derive the next turn's cost. */
  lastSessionCostUsd?: number;
  lastContextTokens?: number;
  lastContextWindow?: number;
  lastCompactionAt?: string;
  recoveryGeneration?: number;
  updatedAt: string;
};

export type ChatSessionState = {
  input?: string;
  draftReferences?: import("@/shared/references/reference-search").ReferenceResult[];
  /** ISO timestamp for last-write-wins merge of the composer draft across devices. */
  inputUpdatedAt?: string;
  queuedUpdatedAt?: string;
  browserUrl?: string;
  browserUrlUpdatedAt?: string;
  extraFields?: Record<string, unknown>;
  remoteCwd?: string;
  terminalCwd?: string;
  fileCwd?: string;
  terminalSessionId?: string;
  terminalTabs?: TerminalTab[];
  activeTerminalTabId?: string;
  workspaceTab?: "canvas" | "plan" | "terminal" | "files" | "browser" | "monitor" | "team" | "memory" | "notes";
  activeWorkspaceId?: string | null;
  workspaceOpen?: boolean;
  workspaceWidth?: number;
  notesView?: SessionSnapshot["notesView"];
  pinnedNoteIds?: string[];
  unpinnedGlobalNoteIds?: string[];
  filters?: Record<string, string | boolean | number | null>;
  modeId?: string;
  /** Goal set by the built-in /goal command for this chat. */
  goal?: string | null;
  /** Server-generated epoch, including when the user reaffirms identical goal text. */
  goalRevision?: string;
  goalReferences?: ChatMessage["references"];
  /** Original chat scope for goal references inherited by a subagent. */
  goalOriginChatId?: string;
  providerSessions?: Record<string, ProviderSessionBinding>;
  /** Set by /compact; the next run compacts the context before it starts. */
  compactRequestedAt?: string;
  /** In-memory only: this run must compact Metis-owned history now. */
  forceCompaction?: boolean;
};

export type ToolPermissionCategory =
  | "read"
  | "write"
  | "terminal"
  | "browser"
  | "memory"
  | "remote"
  | "plan"
  | "subagent";

export type AgentMode = {
  id: string;
  name: string;
  description: string;
  icon: string;
  instructions: string;
  allowedCategories: ToolPermissionCategory[];
  toolOverrides?: Record<string, boolean>;
  builtIn?: boolean;
};

export type TerminalTab = {
  id: string;
  title: string;
  cwd: string;
  sessionId?: string;
};

export type Chat = {
  id: string;
  ownerId?: string;
  /** Incognito chats are temporary and never appear in normal chat indexes. */
  incognito?: boolean;
  expiresAt?: string;
  title: string;
  titleSource?: "default" | "user" | "agent";
  /** Prevents agent metadata maintenance from changing this chat title. */
  agentTitleLocked?: boolean;
  keywords?: string[];
  agentId?: string;
  /** Selected provider/model key for this chat. */
  modelId?: string;
  /** Runtime execution mode; see lib/runtime-mode.ts. */
  runtimeMode?: string;
  /** Cursor model params, e.g. [{ id: "fast", value: "true" }] */
  modelParams?: Array<{ id: string; value: string }>;
  messages: ChatMessage[];
  /** Server-owned queue deletions used to invalidate stale client snapshots. */
  removedQueuedMessageIds?: string[];
  queuedMessages?: Array<{
    id: string;
    text: string;
    referenceText?: string;
    assistantDeviceId?: string;
    references?: ChatMessage["references"];
    attachments?: ChatMessage["attachments"];
  }>;
  canvas?: string;
  workspaces?: WorkspaceItem[];
  browserContext?: BrowserContext;
  /** Hidden from the regular chat list; opened from the owning automation run history. */
  automationId?: string;
  automationRunId?: string;
  automationName?: string;
  sessionState?: ChatSessionState;
  runStatus?: ChatRunStatus;
  runUpdatedAt?: string;
  queueMessage?: string;
  pendingQuestion?: PendingChatQuestion;
  pendingApproval?: {
    id: string;
    title: string;
    onceOnly?: boolean;
    command?: string;
    files?: Array<{ path: string; status: string }>;
    createdAt: string;
  };
  approvedPatterns?: string[];
  badge?: ChatBadge;
  activityRevision?: number;
  readRevision?: number;
  unread?: boolean;
  share?: ChatShare;
  pinned?: boolean;
  archived?: boolean;
  lastMessageSent?: string;
  createdAt: string;
  updatedAt: string;
  projectId?: string;
};

export type ChatIndexEntry = {
  /** Private sidebar relationship, derived from persisted delegation. */
  parentChatId?: string;
  isSubchat?: boolean;
  queuedMessageCount?: number;
  id: string;
  ownerId?: string;
  title: string;
  agentTitleLocked?: boolean;
  keywords?: string[];
  updatedAt: string;
  createdAt: string;
  agentId?: string;
  modelId?: string;
  runStatus?: ChatRunStatus;
  runUpdatedAt?: string;
  queueMessage?: string;
  pendingQuestion?: PendingChatQuestion;
  pendingApproval?: {
    id: string;
    title: string;
    onceOnly?: boolean;
    command?: string;
    files?: Array<{ path: string; status: string }>;
    createdAt: string;
  };
  approvedPatterns?: string[];
  badge?: ChatBadge;
  activityRevision?: number;
  readRevision?: number;
  unread?: boolean;
  pinned?: boolean;
  archived?: boolean;
  lastMessageSent?: string;
  share?: Omit<ChatShare, "passwordHash" | "accessKey">;
  projectId?: string;
};

export type Memory = {
  id: string;
  content: string;
  tags?: string[];
  createdAt: string;
  updatedAt: string;
  namespace?: "profile" | "preferences" | "device" | "project" | "infrastructure" | "software" | "workflow" | "semantic";
  topic?: string;
  confidence?: number;
  importance?: number;
  confirmed?: boolean;
  source?: "user" | "conversation";
  state?: "active" | "superseded" | "archived";
  lastUsedAt?: string;
};


export type AgentRule = { id: string; content: string };

export type GlobalModelSettings = {
  agentRules?: AgentRule[];
  /** Account default for new subagents and project agent runs; 0 means Unlimited. */
  agentRuntimeMs?: number;
  /** Maximum bytes per new attachment for this account; 0 means Unlimited. */
  attachmentMaxBytes?: number;
  compression?: {
    enabled?: boolean;
    mode?: "lite" | "standard" | "aggressive" | "ultra" | "rtk" | "stacked";
    compressToolResults?: boolean;
    compressChatHistory?: boolean;
  };
  modelId?: string;
  responseInstructions?: string;
  modelParams?: Array<{ id: string; value: string }>;
  modelParamsByModel?: Record<string, Array<{ id: string; value: string }>>;
  lastModelByProvider?: Record<string, string>;
  subagentModelEnabled?: boolean;
  subagentModelId?: string;
  draftInput?: string;
  draftReferences?: import("@/shared/references/reference-search").ReferenceResult[];
  pinnedNoteIds?: string[];
  favoriteModelKeys?: string[];
  modelAliases?: Record<string, string>;
  browserRealtime?: boolean;
  browserFps?: number;
  browserViewportWidth?: number;
  browserViewportHeight?: number;
  voiceInput?: VoiceInputSettings;
  featureFlags?: {
    plans?: boolean;
    notes?: boolean;
    recovery?: boolean;
    askUserTimeout?: boolean;
    voiceInput?: boolean;
    browser?: boolean;
  };
  customModes?: AgentMode[];
  /** Populated by the server from the authenticated account, never trusted from a payload. */
  skillOwnerId?: string;
  enabledSkills?: Record<string, boolean>;
  alwaysOnSkills?: Record<string, boolean>;
};

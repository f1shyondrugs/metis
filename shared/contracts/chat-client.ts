import type { ChatShareNoteSetting } from "@/shared/contracts/chat-share-notes";
import type { ToolPart as StoredToolPart } from "@/shared/contracts/store-types";
import type { ProviderRetryPart } from "@/shared/contracts/provider-retry";
import type { ChatAttachment } from "@/features/chat/transcript/chat-attachment-previews";
import type { ChatProgramEvent } from "@/features/chat/run/chat-program-events";
import type { QuestionAnswerReference } from "@/features/chat/transcript/question-transcript";
import type { UploadedFile } from "@/shared/attachments/upload-limits";
import type { ClientQueueItem, QueuePayloadItem } from "@/features/chat/queue/queue-client";
import type { PendingChatQuestion as PendingQuestion } from "@/features/chat/transcript/question-contract";
import type { PendingApprovalView } from "@/features/chat/approvals/approval-panel";
import type { IMPORTED_CHAT_TEXT_ENCODING } from "@/features/chat/session/chat-transcript";
import type { ModelParamSelection } from "@/shared/model-picker/model-types";
import type { RuntimeMode } from "@/shared/contracts/runtime-mode";
import type { ChatContextUsage } from "@/shared/model-picker/chat-context-usage";

export type Role = "user" | "assistant" | "system";

export type ChatShareSettings = NonNullable<ChatIndexEntry["share"]> & { noteArtifacts?: ChatShareNoteSetting[] };

export type RunMetadata = {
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
  contextUsedTokens?: number;
  contextWindow?: number;
  contextWindowSource?: "provider" | "runtime" | "stored-provider" | "registry" | "catalog" | "inferred" | "estimate";
  maxOutputTokens?: number;
  compactsAutomatically?: boolean;
  autoCompactThreshold?: number;
  costUsd?: number;
  completedAt: string;
};

export type ToolPart = StoredToolPart & {
  sourceMessageCreatedAt?: string;
  sourceMessageIsLatestAssistant?: boolean;
};

export type MsgPart =
  | import("@/features/chat/run/run-control-event").RunControlPart
  | ProviderRetryPart
  | { type: "thinking"; content: string; done?: boolean; durationMs?: number }
  | {
      type: "compaction";
      id?: string;
      status: "started" | "completed" | "error";
      beforeTokens?: number;
      targetTokens?: number;
      afterTokens?: number;
      removedMessages?: number;
      message?: string;
    }
  | ({ type: "tool"; } & ToolPart)
  | { type: "text"; content: string };

export type ThinkingPart = Extract<MsgPart, { type: "thinking" }>;

export type ToolMsgPart = Extract<MsgPart, { type: "tool" }>;

export type Suggestion = { label: string; prompt: string };

export type MsgAttachment = ChatAttachment;

export type Msg = {
  btwCursor?: import("@/features/chat/transcript/question-transcript").QuestionTranscriptCursor;
  btwReplyId?: string;
  importedTextEncoding?: Chat["messages"][number]["importedTextEncoding"];
  authorId?: string;
  authorName?: string;
  contextTokenEstimate?: number;
  eventsUrl?: string;
  eventOffset?: number;
  historyPosition?: number;
  contentUrl?: string;
  programEvent?: ChatProgramEvent;
  questionAnswer?: QuestionAnswerReference;
  transcriptSourceId?: string;
  id: string;
  role: Role;
  content: string;
  errorMessage?: string;
  referenceText?: string;
  createdAt?: string;
  thinking?: string;
  thinkingDone?: boolean;
  thinkingDurationMs?: number;
  tools?: ToolPart[];
  parts?: MsgPart[];
  streaming?: boolean;
  attachments?: MsgAttachment[];
  suggestions?: Suggestion[];
  runMetadata?: RunMetadata;
  references?: ReferenceItem[];
  serverSequence?: number;
};

export type PendingFile = {
  id: string;
  uploadTaskId?: string;
  previewUrl?: string;
  fromQueue?: true;
} & (
  | { file: File; uploaded?: undefined }
  | { file: Pick<File, "name" | "type" | "size">; uploaded: UploadedFile }
);

export type QueuedMessage = ClientQueueItem<ReferenceItem, MsgAttachment, PendingFile>;

export type PersistedQueuedMessage = QueuePayloadItem<ReferenceItem, MsgAttachment>;

export type ChatIndexEntry = {
  parentChatId?: string;
  isSubchat?: boolean;
  queuedMessageCount?: number;
  id: string;
  title: string;
  agentTitleLocked?: boolean;
  incognito?: boolean;
  keywords?: string[];
  updatedAt: string;
  createdAt: string;
  agentId?: string;
  modelId?: string;
  runStatus?: "idle" | "running" | "paused" | "waiting_for_user" | "waiting_input" | "completed" | "cancelled" | "failed" | "interrupted" | "error";
  runUpdatedAt?: string;
  queueMessage?: string;
  pendingQuestion?: PendingQuestion;
  pendingApproval?: PendingApprovalView;
  badge?: "blue" | "red";
  activityRevision?: number;
  readRevision?: number;
  unread?: boolean;
  pinned?: boolean;
  archived?: boolean;
  projectId?: string;
  share?: {
    id: string;
    active: boolean;
    passwordProtected: boolean;
    createdAt: string;
    updatedAt: string;
    content?: {
      attachments?: boolean;
      thinking?: boolean;
      tools?: boolean;
      suggestions?: boolean;
      sources?: boolean;
      workspaces?: boolean;
    };
  };
};

export type Chat = ChatIndexEntry & {
  messages: Array<{
    btwCursor?: import("@/features/chat/transcript/question-transcript").QuestionTranscriptCursor;
    btwReplyId?: string;
    importedTextEncoding?: typeof IMPORTED_CHAT_TEXT_ENCODING;
    authorId?: string;
    authorName?: string;
    contextTokenEstimate?: number;
  eventsUrl?: string;
  eventOffset?: number;
  historyPosition?: number;
  contentUrl?: string;
    programEvent?: ChatProgramEvent;
    questionAnswer?: QuestionAnswerReference;
    id: string;
    role: Role;
    content: string;
    errorMessage?: string;
    referenceText?: string;
    thinking?: string;
    tools?: ToolPart[];
    parts?: MsgPart[];
    suggestions?: Array<string | Suggestion>;
    runMetadata?: RunMetadata;
    references?: ReferenceItem[];
    attachments?: MsgAttachment[];
    createdAt: string;
  }>;
  modelParams?: ModelParamSelection[];
  queuedMessages?: PersistedQueuedMessage[];
  removedQueuedMessageIds?: string[];
  canvas?: string;
  workspaces?: WorkspaceItem[];
  browserContext?: BrowserContext;
  sessionState?: ChatSessionState;
  runtimeMode?: RuntimeMode;
  pendingApproval?: PendingApprovalView;
};

export type ChatPage = {
  pageRevision?: number;
  contextUsage?: ChatContextUsage;
  chat: Chat & { modelParams?: ModelParamSelection[] };
  messageOffset?: number;
  hasEarlierMessages?: boolean;
  totalMessages?: number;
};

export type ChatSessionState = {
  input?: string;
  draftReferences?: ReferenceItem[];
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
  workspaceTab?: "canvas" | "plan" | "terminal" | "files" | "browser" | "desktops" | "monitor" | "team" | "memory" | "notes";
  activeWorkspaceId?: string | null;
  workspaceOpen?: boolean;
  workspaceWidth?: number;
  modeId?: string;
  goal?: string | null;
  goalReferences?: ReferenceItem[];
};

export type TerminalTab = {
  id: string;
  title: string;
  cwd: string;
  sessionId?: string;
};

export type WorkspaceItem = import("@/shared/contracts/store-types").WorkspaceItem;

export type ReferenceKind = import("@/shared/references/reference-search").ReferenceKind;

export type ReferenceItem = {
  kind: ReferenceKind;
  id: string;
  label: string;
  source?: "explicit" | "pinned";
  target?: string;
  detail?: string;
  chatId?: string;
  isCurrentChat?: boolean;
  path?: string;
  content?: string;
  sessionId?: string;
};

export type ChatSnapshot = {
  activityRevision?: number;
  messages: Msg[];
  chatTitle: string;
  incognito?: boolean;
  updatedAt?: string;
  agentId?: string;
  modelId: string;
  modelParams: ModelParamSelection[];
  queuedMessages: PersistedQueuedMessage[];
  removedQueuedMessageIds?: string[];
  workspaces: WorkspaceItem[];
  browserContext: BrowserContext;
  sessionState: ChatSessionState;
  runtimeMode?: RuntimeMode;
  runStatus?: "idle" | "running" | "paused" | "waiting_for_user" | "waiting_input" | "completed" | "cancelled" | "failed" | "interrupted" | "error";
  queueMessage?: string;
  pendingQuestion?: PendingQuestion;
  pendingApproval?: PendingApprovalView;
  messageOffset: number;
  hasEarlierMessages: boolean;
};

export type ChatRuntime = {
  abortController: AbortController;
  assistantMessageId: string;
  generation: string;
};

export type BrowserTab = { id: string; title: string; url: string; favicon?: string };

export type BrowserContext = {
  tabs: BrowserTab[];
  activeTabId: string;
  sessionKey: string;
  updatedAt: string;
};

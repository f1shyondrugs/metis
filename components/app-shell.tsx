"use client";

import { useChatList } from "@/components/use-chat-list";
import { ChatListLoadMore } from "@/components/chat-list-load-more";
import { Link2 } from "lucide-react";
import { useModelChains, useChatModelChain, notifyModelChainsChanged } from "@/components/use-model-chains";
import type { ModelChain } from "@/lib/model-chain-types";
import { useReferenceSearch } from "@/components/use-reference-search";
import { ReferencePicker, referenceLabel, referenceIcon } from "@/components/reference-picker";
import { MessageHistoryControl } from "@/components/message-history-control";
import { MessageSources } from "@/components/message-sources";
import { WebsiteIcon } from "@/components/website-icon";
import { extractMessageSources } from "@/lib/message-sources";
import { ProjectMessageAuthor, useProjectMessageMembers } from "@/components/project-message-author";
import { REFERENCE_KINDS } from "@/lib/reference-search";
import { composerPickerSurfaceClass, pickerOptionId } from "@/components/picker-frame";
import { COMMAND_LIST_ID, COMMAND_OPTION_PREFIX, ComposerCommandPicker, WORKSPACE_COMMAND_TABS, commandResults, commandScope, composerCommands,
  type ComposerCommand, type WorkspaceCommandTab } from "@/components/composer-command-picker";
import { DEEP_RESEARCH_MODE_ID } from "@/lib/deep-research";
import { WorkspaceDesktopsPanel } from "@/components/workspace-desktops-panel";
import { WorkspaceExportMenu } from "@/components/workspace-export-menu";
import {DocumentConvertItems,DocumentConversionDialog,openConvertedDocument} from "@/components/document-conversion";
import {NotesSpellcheckMenu,useNotesSpellcheck} from "@/components/notes/spellcheck-menu";
import type {ConversionSource,DocumentKind} from "@/lib/document-conversion-types";
import { workspaceContentMaxLength } from "@/lib/workspace-limits";
import { createClientId } from "@/lib/client-id";
import { modelAccountGroups, modelAccountKey, modelAccountLabel, modelMatchesAccount, type ModelAccountGroup } from "@/lib/model-account-groups";
import { notifyClientError } from "@/lib/client-error-notifications";
import { useNotificationInbox } from "@/components/account/use-notification-inbox";
import { DesktopFileDrop } from "@/components/desktop-file-drop";
import { SignInScreen } from "@/components/sign-in-screen";
import { AccountMenu, useAccountProfile } from "@/components/account/account-menu";
import type { AccountView } from "@/components/account/account-panel";

import { useAccountNotifications } from "@/hooks/use-account-notifications";
import { useIsMobile } from "@/hooks/use-mobile";
import { SettingsDialog } from "@/components/settings-dialog";
import { flushNoteEditors } from "@/lib/note-editor-lifecycle";
import { composerMentionQuery, composerReferenceLabel, composerReferenceLabels, replaceComposerMention, replaceComposerMentionCategory,
  composerReferenceKeyAction, composerIsComposing, normalizeComposerDraftReferences, removeComposerReferenceItemMention, retainComposerDraftReferences } from "@/lib/composer-references";
import { resolveReferenceQuery } from "@/lib/reference-query";
import { ReferenceLink } from "@/components/reference-link";
import { ComposerReferenceChips } from "@/components/composer-reference-chips";
import { workspaceFileHref, parseWorkspaceFileLink, type WorkspaceFileRequest } from "@/lib/workspace-file-link";
import { isDocumentFindShortcut, requestDocumentFind } from "@/lib/document-find";
import { QuestionForm } from "@/components/question-form";
import { copyText } from "@/lib/copy-text";
import { ShareLinkControls } from "@/components/share-link-controls";
import { decodeImportedChatText, IMPORTED_CHAT_TEXT_ENCODING } from "@/lib/chat-transcript";
import type { ChatShareNoteChange, ChatShareNoteSelection, ChatShareNoteSetting } from "@/lib/chat-share-note-artifacts";
import type { ChatShareDraft } from "@/lib/chat-share-defaults";
import { PublicShareUrlHint, usePublicBaseUrl } from "@/components/public-base-url";
import { chatShareUrl } from "@/lib/public-base-url";
import { ResearchProgressCard } from "@/components/research-progress-card";
import { researchTracks, researchTrackKey, researchProgressFromTool } from "@/lib/research-progress";
import { normalizeStoredQuestions, initialQuestionAnswers, restoreQuestionDraft, type PendingChatQuestion as PendingQuestion, type QuestionAnswers } from "@/lib/question-contract";

import { RunStatus } from "@/components/run-status";

import {
  ClipboardEvent,
  FormEvent,
  Fragment,
  KeyboardEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  startTransition,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { startUpload, waitForUpload, cancelUpload, subscribeUploads, getUploadStatus, getCompletedUploadResult } from "@/lib/background-uploads";
import { composerAttachmentKey, readDraftAttachments, saveDraftAttachments } from "@/lib/chat-draft-attachments";
import type { UploadedFile } from "@/lib/upload-limits";
import type { StoredAttachment } from "@/lib/uploads";
import { UploadProgress, UploadTray } from "@/components/upload-progress";
import { ComposerAddMenu } from "@/components/composer-add-menu";
import { ignoresNavigationSwipe } from "@/lib/navigation-swipe";
import { readTextFilePreview } from "@/lib/text-file-preview";
import { MAX_ATTACHMENTS } from "@/lib/upload-limits";
import { useSearchParams } from "next/navigation";
import { scheduleUiBackgroundTask, shouldApplySnapshotVersion } from "@/lib/ui-work-scheduling";
import { createMessageDerivationCache } from "@/lib/message-derivation-cache";
import dynamic from "next/dynamic";
import {
  ArrowUp,
  ArrowDown,
  Activity,
  Telescope,
  CalendarClock,
  CalendarDays,
  Monitor,
  Users,
  ArrowLeft,
  ArrowRight,
  Archive,
  ArchiveRestore,
  Check,
  Copy,
  ChevronDown,
  ChevronRight,
  ShieldAlert,
  FilePen,
  Unlock,
  CircleAlert,
  Download,
  Brain,
  Bot,
  AudioLines,
  PanelRight,
  File as FileIcon,
  FileText,
  FileCode2,
  ExternalLink,
  FileClock,
  FolderInput,
  FolderX,
  Fullscreen,
  GitFork,
  Globe2,
  Eye,
  EyeOff,
  Image as ImageIcon,
  KeyRound,
  Keyboard,
  LockKeyhole,
  LoaderCircle,
  Menu,
  Minimize2,
  MessageSquare,
  MoreHorizontal,
  SlidersHorizontal,
  Palette,
  ClipboardList,
  GripVertical,
  PanelLeft,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Paperclip,
  AtSign,
  RotateCcw,
  Reply,
  Search,
  Share2,
  Settings2,
  Square,
  StickyNote,
  NotebookPen,
  Terminal,
  Trash2,
  CornerUpLeft,
  Undo2,
  Video,
  Upload,
  X,
  type LucideIcon,
} from "lucide-react";
import { toast } from "sonner";
import { FileEmbed } from "@/components/file-embed";
import { ChatAttachmentPreviews, QueuedAttachmentPreview, chatAttachmentUrl, type ChatAttachment } from "@/components/chat-attachment-previews";
import { FileWorkspaceContext } from "@/components/file-workspace-actions";
import { ImageViewer } from "@/components/image-viewer";
import { canAutoRevealBrowser } from "@/lib/browser-auto-reveal";
import { fileViewKind, isTextAttachment, isOfficeAttachment, mimeTypeFromFileName } from "@/lib/file-types";
import { EditableMarkdown } from "@/components/editable-markdown";
import { Markdown, StreamingMarkdown } from "@/components/markdown";
import { InternalLinkPreviewChat } from "@/components/internal-link-preview";
import { useLiveMessageMotion } from "@/components/use-live-message-motion";
import type { ToolPart as StoredToolPart } from "@/lib/store";
import { AgentActivity } from "@/components/agent-activity";
import { latestPreparingTool } from "@/lib/tool-preparation";
import { parseFileChangeRanges } from "@/lib/file-change-ranges";
import { ComposerEditedFiles, EditedFiles } from "@/components/edited-files";
import { activeEditedFilesMessageId, editedFilesForMessage } from "@/lib/edited-files";
import { AssistantImageGallery } from "@/components/assistant-image-gallery";
import { chatActivityIndicator } from "@/lib/chat-activity";
import { ChatActivityIndicator } from "@/components/chat-activity-indicator";
import { SidebarQueuedCount } from "@/components/sidebar-queued-count";
import { ChatTeamActivity, ChatTeamReview } from "@/components/chat-team-activity";
import { chatProgramEventsChanged, projectChatTranscript, type ChatProgramEvent } from "@/lib/chat-program-events";
import { projectQuestionTranscript, type QuestionAnswerReference } from "@/lib/question-transcript";
import { assistantGalleryImages, prepareAssistantMarkdown } from "@/lib/assistant-images";
import { FileDropZone } from "@/components/file-drop-zone";
import { ChatFileDropZone } from "@/components/chat-file-drop-zone";
import { RichComposerInput, composerPlainText } from "@/components/rich-composer-input";
import { useComposerResume } from "@/components/use-composer-resume";
import { locateChatQuote, markChatQuote } from "@/lib/chat-quote-navigation";
import { QueuedPromptPreview } from "@/components/queued-prompt-preview";
import { QueuedMessagesDisclosure } from "@/components/queued-messages-disclosure";
import { ChatGoalBanner } from "@/components/chat-goal-banner";
import { ChatGoalCommandDialog } from "@/components/chat-goal-command-dialog";
import { ChatTodoBar } from "@/components/chat-todo-bar";
import { ProjectAgentActions, ProjectAgentChatHeader, useProjectChatAgents } from "@/components/project-agents-panel";
import type { ProjectAgent } from "@/lib/project-team-types";
import { ProjectTeamWorkspace } from "@/components/project-team-workspace";
import { TeamAgentAvatar } from "@/components/team-agent-avatar";
import { ProjectNav } from "@/components/project-nav";
import { ProjectAvatar } from "@/components/project-avatar";
import { VoiceInput } from "@/components/voice-input";
import { FieldDictationContext } from "@/components/field-dictation";
import { VoiceTranscriptPreview } from "@/components/voice-transcript-preview";
import { QuestionAnswerText } from "@/components/question-answer-text";
import { BrowserSettingsControls } from "@/components/browser-settings-controls";
import { BrowserPageEmpty, BrowserPageSkeleton } from "@/components/browser-page-skeleton";
import { UpdateStatusProbe } from "@/components/update-channel-nav";
import { MaintenanceScreen } from "@/components/maintenance-screen";
import {
  INSTALLER_MAINTENANCE_EVENT,
  pollInstallerJob,
  reloadCompletedInstallerJob,
  UPDATE_JOB_STORAGE_KEY,
  type InstallerMaintenanceDetail,
} from "@/lib/update-job-client";
import type { MemoryItem } from "@/components/memories-panel";
import { WorkspaceMemoryPanel } from "@/components/workspace-memory-panel";
import type { ChatLogEntry, ChatLogCategory } from "@/lib/chat-logs";
import { ApprovalPanel, type ApprovalDecisionValue, type PendingApprovalView } from "@/components/approval-panel";
import { ProviderLogo } from "@/components/provider-logo";
import { ProviderSetupPrompt } from "@/components/provider-setup-prompt";
import { ProjectModelLock } from "@/components/project-model-select";
import { projectDefaultModel, projectModelLockMessage } from "@/lib/project-model";
import { createChatModelSettingsQueue, type ChatModelSettingsSelection } from "@/lib/chat-model-settings";
import { createChatRefreshQueue } from "@/lib/chat-refresh-queue";
import { ModelOptionsMenu } from "@/components/model-options-menu";
import { modelForSelection } from "@/lib/model-selection";
import type {
  FinishSound,
  ModelInfo,
  ModelParamSelection,
} from "@/components/settings-panel";
import { ThinkingBlock } from "@/components/thinking-block";
import { ContextUsageText, PlanUsageGauge, usePlanUsageSnapshot, usageForSelectedProvider } from "@/components/quota-gauges";
import {
  contextPressure,
  contextWindowForModel,
  contextWindowForSelection,
  formatContextWindow,
  estimateContextTokens,
  resolveContextTotal,
} from "@/lib/context-window";
import { selectContextSample, type ChatContextUsage } from "@/lib/chat-context-usage";
import {
  dedupeChatBarSubagents,
  isBarSubagentLive,
  isChatBarSubagent,
  isChildRunLive,
} from "@/lib/subagent-bar";
import { ToolCallGroup, type ActivityEntry, type ToolCallData } from "@/components/tool-call-chip";
import { RunEventDivider } from "@/components/run-event-divider";
import { ProviderResetWaitBanner } from "@/components/provider-reset-wait-banner";
import { parseRunControlEvent } from "@/lib/run-control-event";
import type { ProviderRetryPart } from "@/lib/provider-retry";
import { canvasFromToolPayload, classifyToolKind, isToolRunning, layoutAssistantParts, mergeChatMessages, planFromToolPayload, remoteClientHostnameMap, todosFromToolPayload, workspaceIdFromLink } from "@/lib/tool-call-display";
import { reconcileChatMessageWindow } from "@/lib/chat-message-window";
import { stripTranscriptDump } from "@/lib/agent-transcript";
import { planLooksParallelizable } from "@/lib/modes";
import { consumeSlashTrigger, goalCommandAction, matchSlashCommand, slashTrigger, slashTriggerIdentity, type SlashTrigger } from "@/lib/slash-commands";
import {
  COMPOSER_STATE_COMMIT_MS,
  composerLiveText,
  composerTranscriptInsert,
  composerTranscriptFinalizer,
  composerUserEditMeta,
  decideComposerSend,
  hasUnfinishedComposerUploads,
  isDuplicateComposerSend,
  mergeQueuedFollowUps,
  shouldAcceptRemoteComposerInput,
  shouldCommitComposerParentState,
  shouldIgnoreComposerEnter,
  shouldPersistComposerSession,
  shouldStartQueuedFollowUp,
} from "@/lib/composer-send";
import { createQueuedVoiceCorrections, voiceDictionaryCorrection, type ComposerVoiceInsertion } from "@/lib/voice-dictionary-correction";
import { removeQueuedFollowUp, saveQueuedFollowUps, updateChatQueue, type ChatQueueState, type ChatQueueUpdate } from "@/lib/queue-client";
import { hiddenTranscriptMessageCount, anchoredTranscriptScrollTop, pinScrollTop, shouldPinOpenedChat, shouldLoadEarlierMessages, transcriptScrollAction, visibleTranscriptMessages } from "@/lib/chat-scroll";
import { mergeIncomingWorkspace, remainingWorkspaceDraft, type WorkspaceDraftPatch } from "@/lib/workspace-drafts";
import { getMetisDeviceId } from "@/lib/metis-device";
import {
  BoundedChatSnapshotCache,
  clearClientChatSnapshots,
  deleteClientChatSnapshot,
  pruneMemoryChatCache,
  readClientChatSnapshot,
  shouldPersistClientChatSnapshot,
  writeClientChatSnapshot,
} from "@/lib/client-chat-cache";
import { CHAT_LIST_POLL_ACTIVE_MS, CHAT_LIST_POLL_IDLE_MS } from "@/lib/chat-list-poll";
import { createStreamTextBatcher } from "@/lib/stream-ui-batch";
import { browserFrameVisible, browserViewportPhase } from "@/lib/browser-viewport-phase";
import { createBrowserFramePresenter, type BrowserFramePresenter } from "@/lib/browser-frame-presenter";
import { BrowserAgentPointer, type BrowserAgentPointerHandle } from "@/components/browser-agent-pointer";
import { BrowserFrameIndicator } from "@/components/browser-frame-indicator";
import {
  installGlobalClientTelemetry,
  reportClientError,
  reportUxEvent,
  setTelemetrySession,
} from "@/lib/client-telemetry";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Popover,
  PopoverContent,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuSeparator,
  DropdownMenuLabel,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { modelAttrSummary } from "@/lib/model-label";
import { clientConfig } from "@/lib/client-config";
import { MODEL_STORAGE_KEY, PARAMS_STORAGE_KEY } from "@/lib/client-model-selection";
import { isLegacyCodexNoiseTool, partsFromFlat } from "@/lib/chat-message-parts";
import {
  DEFAULT_RUNTIME_MODE,
  RUNTIME_MODES,
  normalizeRuntimeMode,
  type RuntimeMode,
} from "@/lib/runtime-mode";
import { modelKey, parseModelKey } from "@/lib/providers/types";
import type { AgentMode } from "@/lib/store";
import {
  clampWorkspaceWidth,
  displayedWorkspacePanelWidth,
  WORKSPACE_MAX_WIDTH,
  WORKSPACE_MIN_WIDTH,
  workspaceCrowdsSidebar,
  workspaceWidthAfterReopeningSidebar,
} from "@/lib/workspace-layout";

const SIDEBAR_NAV_ITEM_CLASS = "m-0 flex w-full min-w-0 items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] transition-colors";

const CalendarWorkspace = dynamic(() => import("@/components/calendar/calendar-workspace").then(mod => mod.CalendarWorkspace), {ssr:false});
const AutomationsPanel = dynamic(() => import("@/components/automations-panel").then((mod) => mod.AutomationsPanel));
const CommandPalette = dynamic(() => import("@/components/command-palette").then((mod) => mod.CommandPalette));
const NotesVoid = dynamic(() => import("@/components/notes-void").then((mod) => mod.NotesVoid));
const WorkspaceNotesPanel = dynamic(() => import("@/components/workspace-notes-panel").then((mod) => mod.WorkspaceNotesPanel));
const NotesWorkspace = dynamic(() => import("@/components/notes/notes-workspace").then((mod) => mod.NotesWorkspace));
const ProjectHome = dynamic(() => import("@/components/project-home").then((mod) => mod.ProjectHome));
const ProviderSetupDialog = dynamic(() => import("@/components/provider-setup-dialog").then((mod) => mod.ProviderSetupDialog));
const RemoteFileEditor = dynamic(
  () => import("@/components/remote-file-editor").then((mod) => mod.RemoteFileEditor),
  { ssr: false },
);
const RemoteTerminal = dynamic(
  () => import("@/components/remote-terminal").then((mod) => mod.RemoteTerminal),
  { ssr: false },
);
const AccountPanel = dynamic(() => import("@/components/account/account-panel").then(mod => mod.AccountPanel));
const SettingsPanel = dynamic(() => import("@/components/settings-panel").then((mod) => mod.SettingsPanel));
const AgentHub = dynamic(() => import("@/components/agent-hub").then((mod) => mod.AgentHub));
const ClientOnboarding = dynamic(() => import("@/components/client-onboarding").then(mod => mod.ClientOnboarding));
const SetupWizard = dynamic(() => import("@/components/setup-wizard").then((mod) => mod.SetupWizard));
const SubagentChatView = dynamic(() => import("@/components/subagent-chat-view").then((mod) => mod.SubagentChatView));

type Role = "user" | "assistant" | "system";
type ChatShareSettings = NonNullable<ChatIndexEntry["share"]> & { noteArtifacts?: ChatShareNoteSetting[] };

const SHARE_CONTENT_OPTIONS = [
  ["attachments", "Attachments", "Allow visitors to open shared files and images."],
  ["thinking", "Agent thinking", "Show the agent’s thinking blocks."],
  ["tools", "Agent tool calls", "Show tool calls and their details."],
  ["suggestions", "Suggested next steps", "Show suggestions below agent messages."],
  ["sources", "Sources", "Show source links included in agent messages."],
  ["workspaces", "Plans & canvas", "Share read-only plans and canvas documents."],
] as const;

type RunMetadata = {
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

function formatCompletedAt(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat("en", { dateStyle: "short", timeStyle: "short" }).format(date);
}

const ServerMonitor = dynamic(() => import("@/components/server-monitor").then(module => module.ServerMonitor), { ssr: false });

function formatMetricNumber(value: number) {
  return Math.max(0, Math.round(value)).toLocaleString("en");
}

const messageActionButtonClassName = "h-9 gap-1 rounded-lg px-2 text-[11px] text-muted-foreground opacity-100 sm:h-6 sm:rounded-md sm:px-1.5 sm:opacity-60 sm:hover:opacity-100";

async function copyRawMessage(raw: string) {
  try {
    await copyText(raw);
    toast.success("Copied");
  } catch {
    toast.error("Could not copy message");
  }
}

function formatToolPayload(value?: string) {
  if (!value) return "(none)";
  try {
    return JSON.stringify(JSON.parse(value), null, 2);
  } catch {
    return value;
  }
}

type ToolPart = StoredToolPart & {
  sourceMessageCreatedAt?: string;
  sourceMessageIsLatestAssistant?: boolean;
};

type MsgPart =
  | import("@/lib/run-control-event").RunControlPart
  | ProviderRetryPart
  | { type: "thinking"; content: string; done?: boolean; durationMs?: number }
  | {
      type: "compaction";
      status: "started" | "completed" | "error";
      beforeTokens?: number;
      targetTokens?: number;
      afterTokens?: number;
      removedMessages?: number;
      message?: string;
    }
  | ({ type: "tool"; } & ToolPart)
  | { type: "text"; content: string };

type ThinkingPart = Extract<MsgPart, { type: "thinking" }>;
type ToolMsgPart = Extract<MsgPart, { type: "tool" }>;
type Suggestion = { label: string; prompt: string };

type MsgAttachment = ChatAttachment;

type Msg = {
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

type PendingFile = {
  id: string;
  uploadTaskId?: string;
  previewUrl?: string;
  fromQueue?: true;
} & (
  | { file: File; uploaded?: undefined }
  | { file: Pick<File, "name" | "type" | "size">; uploaded: UploadedFile }
);

function completedPendingUpload(pending: PendingFile) {
  return pending.uploaded ?? (pending.uploadTaskId ? getCompletedUploadResult(pending.uploadTaskId) : undefined);
}

function pendingFileAttachment(pending: PendingFile, previewUrl = pending.previewUrl): MsgAttachment {
  return {
    id: pending.id,
    name: pending.file.name,
    mimeType: pending.file.type || "application/octet-stream",
    kind: pending.file.type.startsWith("image/") ? "image" : "file",
    size: pending.file.size,
    previewUrl,
  };
}

type QueuedMessage = {
  id: string;
  text: string;
  files: PendingFile[];
  uploadIds?: string[];
  assistantDeviceId?: string;
  referenceText?: string;
  references?: ReferenceItem[];
  storedAttachments?: MsgAttachment[];
};

type PersistedQueuedMessage = {
  id: string;
  text: string;
  assistantDeviceId?: string;
  uploadIds?: string[];
  referenceText?: string;
  references?: ReferenceItem[];
  attachments?: MsgAttachment[];
};

const MAX_PENDING_FILES = MAX_ATTACHMENTS;
function detectedFileLinks(content: string) {
  const links = new Set<string>();
  const pattern = /(?:https?:\/\/[^\s<>()]+)?\/api\/(?:uploads\/[^)\s<>()]+|share\/attachment\?[^)\s<>()]+)/gi;
  for (const match of content.matchAll(pattern)) {
    const value = match[0].replace(/[.,;:!?]+$/, "");
    if (value) links.add(value);
  }
  return [...links];
}

function AttachmentIcon({ mimeType, className }: { mimeType: string; className?: string }) {
  if (mimeType.startsWith("image/")) return <ImageIcon className={className} />;
  if (mimeType.startsWith("video/")) return <Video className={className} />;
  if (mimeType.startsWith("audio/")) return <AudioLines className={className} />;
  if (isTextAttachment(mimeType, "")) return <FileText className={className} />;
  return <FileIcon className={className} />;
}

function truncateFileName(name: string, max = 22): string {
  if (name.length <= max) return name;
  const extIdx = name.lastIndexOf(".");
  if (extIdx > 0 && name.length - extIdx <= 6) {
    const ext = name.slice(extIdx);
    const keep = Math.max(4, max - ext.length - 1);
    return `${name.slice(0, keep)}…${ext}`;
  }
  return `${name.slice(0, max - 1)}…`;
}

function flatFromParts(parts: MsgPart[]): {
  content: string;
  thinking?: string;
  thinkingDone?: boolean;
  thinkingDurationMs?: number;
  tools?: ToolPart[];
} {
  let content = "";
  let thinking: string | undefined;
  let thinkingDone: boolean | undefined;
  let thinkingDurationMs: number | undefined;
  const tools: ToolPart[] = [];
  for (const p of parts) {
    if (p.type === "thinking") {
      thinking = p.content;
      thinkingDone = p.done;
      thinkingDurationMs = p.durationMs;
    } else if (p.type === "tool") {
      tools.push({
        id: p.id,
        name: p.name,
        status: p.status,
        detail: p.detail,
        kind: p.kind,
        path: p.path,
        diff: p.diff,
        input: p.input,
        result: p.result,
        resultUrl: p.resultUrl, inputUrl: p.inputUrl,
        subagent: p.subagent,
        todos: p.todos,
      });
    } else if (p.type === "text") {
      content += p.content;
    }
  }
  return {
    content,
    thinking,
    thinkingDone,
    thinkingDurationMs,
    tools: tools.length ? tools : undefined,
  };
}

function withSyncedFlat(parts: MsgPart[], extra: Partial<Msg> = {}): Partial<Msg> {
  const flat = flatFromParts(parts);
  return { ...flat, parts, ...extra };
}

type ChatIndexEntry = {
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

type Chat = ChatIndexEntry & {
  messages: Array<{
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

type ChatPage = {
  pageRevision?: number;
  contextUsage?: ChatContextUsage;
  chat: Chat & { modelParams?: ModelParamSelection[] };
  messageOffset?: number;
  hasEarlierMessages?: boolean;
  totalMessages?: number;
};

type ChatSessionState = {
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

type TerminalTab = {
  id: string;
  title: string;
  cwd: string;
  sessionId?: string;
};

function ModeIcon({ mode, className }: { mode: AgentMode; className?: string }) {
  if (mode.id === DEEP_RESEARCH_MODE_ID || mode.icon === "telescope") return <Telescope className={className} />;
  if (mode.id === "plan") return <ClipboardList className={className} />;
  if (mode.id === "ask") return <MessageSquare className={className} />;
  if (mode.id === "agent") return <Bot className={className} />;
  if (mode.icon === "eye") return <Eye className={className} />;
  if (mode.icon === "brain") return <Brain className={className} />;
  if (mode.icon === "terminal") return <Terminal className={className} />;
  if (mode.icon === "browser") return <Globe2 className={className} />;
  return <SlidersHorizontal className={className} />;
}

function normalizeWorkDirectory(value: string | undefined, defaultCwd = clientConfig.defaultCwd): string {
  const cwd = value?.trim();
  return cwd && cwd !== "workspace" ? cwd : defaultCwd;
}

function normalizeWorkspaceTab(value: unknown): NonNullable<ChatSessionState["workspaceTab"]> {
  return value === "plan" ||
    value === "terminal" ||
    value === "files" ||
    value === "browser" ||
    value === "desktops" ||
    value === "monitor" ||
    value === "team" ||
    value === "memory" ||
    value === "notes"
    ? value
    : value === "canvas"
      ? "canvas"
      : "canvas";
}

function isMobileChatViewport() {
  return typeof window !== "undefined" && window.matchMedia("(max-width: 767px)").matches;
}

function workspaceOpenFromSession(sessionOpen: boolean | undefined) {
  return !isMobileChatViewport() && Boolean(sessionOpen);
}

function normalizeTerminalTabs(session: ChatSessionState, defaultCwd: string): TerminalTab[] {
  const tabs = (session.terminalTabs || [])
    .filter((tab) => tab && typeof tab.id === "string" && typeof tab.cwd === "string")
    .slice(0, 20)
    .map((tab, index) => ({
      id: tab.id.slice(0, 200),
      title: tab.title?.trim().slice(0, 80) || `Terminal ${index + 1}`,
      cwd: normalizeWorkDirectory(tab.cwd, defaultCwd),
      ...(tab.sessionId ? { sessionId: tab.sessionId.slice(0, 200) } : {}),
    }));
  if (tabs.length) return tabs;
  return [{
    id: "terminal-1",
    title: "Terminal 1",
    cwd: normalizeWorkDirectory(session.terminalCwd || session.remoteCwd, defaultCwd),
    ...(session.terminalSessionId ? { sessionId: session.terminalSessionId } : {}),
  }];
}

type WorkspaceItem = import("@/lib/store").WorkspaceItem;

type ReferenceKind = import("@/lib/reference-search").ReferenceKind;

type ReferenceItem = {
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

type StatusPayload = {
  authenticated: boolean;
  userId?: string;
  username?: string;
  draftOwnerId?: string;
  isHostAdmin?: boolean;
  agentCwd?: string;
  cursorSdkConfigured: boolean;
  setup?: { needed: boolean; hasUsers: boolean; setupComplete?: boolean };
  mcp: { ok: boolean; url: string; detail: string };
  providers?: Array<{
    id: string;
    providerKey: string;
    label: string;
    enabled: boolean;
    hasSecret: boolean;
    lastError?: string;
  }>;
};

type ConfiguredModelProvider = {
  id: string;
  providerKey: string;
  label: string;
  enabled: boolean;
};

const CHAT_MESSAGE_LOAD_LIMIT = 10;
const CHAT_MESSAGE_PRELOAD_MAX = CHAT_MESSAGE_LOAD_LIMIT;
const MODE_STORAGE_KEY = `${clientConfig.storagePrefix}_mode`;
const RUNTIME_MODE_STORAGE_KEY = "metis.runtimeMode";
const RUNTIME_MODE_OPTIONS: Array<{ value: RuntimeMode; label: string }> = [
  { value: "approval-required", label: "Approval required" },
  { value: "auto-accept-edits", label: "Auto-accept edits" },
  { value: "auto", label: "Auto" },
  { value: "full-access", label: "Full access" },
];
function RuntimeModeIcon({ mode, className }: { mode: RuntimeMode; className?: string }) {
  const Icon = mode === "approval-required" ? ShieldAlert : mode === "auto-accept-edits" ? FilePen : mode === "auto" ? Bot : Unlock;
  return <Icon className={className} />;
}
const SIDEBAR_WIDTH_STORAGE_KEY = `${clientConfig.storagePrefix}_sidebar_width`;
const SIDEBAR_MIN_WIDTH = 200;
const SIDEBAR_MAX_WIDTH = 420;
const WORKSPACE_WIDTH_STORAGE_KEY = `${clientConfig.storagePrefix}_workspace_width_compact`;
const SOUND_CUES_STORAGE_KEY = `${clientConfig.storagePrefix}_sound_cues_enabled`;
const FINISH_SOUND_STORAGE_KEY = `${clientConfig.storagePrefix}_finish_sound`;
const DEFAULT_FINISH_SOUND_URL = "/sounds/agent-completion.mp3";
const UNREAD_CHATS_STORAGE_KEY = `${clientConfig.storagePrefix}_unread_chats`;

function loadUnreadChatIds(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const parsed: unknown = JSON.parse(
      localStorage.getItem(UNREAD_CHATS_STORAGE_KEY) || "[]",
    );
    return Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === "string")
      : [];
  } catch {
    return [];
  }
}

function saveUnreadChatIds(ids: string[]) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(UNREAD_CHATS_STORAGE_KEY, JSON.stringify(ids));
  } catch {
    // localStorage may be unavailable in private browsing contexts.
  }
}

function loadFinishSound(): FinishSound | null {
  if (typeof window === "undefined") return null;
  try {
    const parsed: unknown = JSON.parse(
      localStorage.getItem(FINISH_SOUND_STORAGE_KEY) || "null",
    );
    return parsed &&
      typeof parsed === "object" &&
      typeof (parsed as { name?: unknown }).name === "string" &&
      typeof (parsed as { dataUrl?: unknown }).dataUrl === "string"
      ? parsed as FinishSound
      : null;
  } catch {
    return null;
  }
}

function saveFinishSound(sound: FinishSound | null) {
  if (typeof window === "undefined") return;
  try {
    if (sound) localStorage.setItem(FINISH_SOUND_STORAGE_KEY, JSON.stringify(sound));
    else localStorage.removeItem(FINISH_SOUND_STORAGE_KEY);
  } catch {
    // localStorage may be unavailable or full.
  }
}

function chatHref(id: string | null): string {
  return id ? `/?c=${encodeURIComponent(id)}` : "/";
}

const PROJECT_ROUTE_PREFIX = "project:";

function projectRouteId(projectId: string): string {
  return `${PROJECT_ROUTE_PREFIX}${projectId}`;
}

function parseProjectRouteId(routeId: string | null): string | null {
  if (!routeId?.startsWith(PROJECT_ROUTE_PREFIX)) return null;
  const id = routeId.slice(PROJECT_ROUTE_PREFIX.length).trim();
  return id || null;
}

async function fetchReadWithRetry(
  input: RequestInfo | URL,
  init: RequestInit = {},
  maxAttempts = 3,
): Promise<Response> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    if (init.signal?.aborted) throw new DOMException("Aborted", "AbortError");
    try {
      const response = await fetch(input, init);
      // 5xx responses can be transient during a worker/database handoff. GETs
      // are safe to retry; 4xx responses are semantic and should surface once.
      if (response.status < 500 || attempt === maxAttempts) return response;
      try { await response.body?.cancel(); } catch { /* best effort */ }
    } catch (error) {
      if ((error as Error)?.name === "AbortError") throw error;
      lastError = error;
      if (attempt === maxAttempts) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 100 * attempt));
  }
  throw lastError instanceof Error ? lastError : new Error("Read request failed");
}

async function readJsonResponse<T>(response: Response): Promise<T> {
  const body = await response.text();
  const contentType = response.headers.get("content-type") || "";
  if (!String(contentType ?? "").toLowerCase().includes("application/json")) {
    throw new Error(
      response.status === 404
        ? "Browser API not found. Open Metis through its application server, not a static frontend server."
        : `Browser API returned an unexpected response (${response.status}).`,
    );
  }
  try {
    return JSON.parse(body) as T;
  } catch {
    throw new Error(`Browser API returned invalid JSON (${response.status}).`);
  }
}

function normalizeBrowserContext(
  context: BrowserContext | undefined,
  sessionKey: string,
): BrowserContext {
  const tabs = Array.isArray(context?.tabs) && context.tabs.length
    ? context.tabs
    : [{ id: "browser-1", title: "New tab", url: "" }];
  const activeTabId = tabs.some((tab) => tab.id === context?.activeTabId)
    ? context?.activeTabId || tabs[0].id
    : tabs[0].id;
  return {
    tabs,
    activeTabId,
    sessionKey: context?.sessionKey || sessionKey,
    updatedAt: context?.updatedAt || new Date().toISOString(),
  };
}

function workspacesFromChat(chat: Pick<Chat, "workspaces" | "canvas">): WorkspaceItem[] {
  if (Array.isArray(chat.workspaces) && chat.workspaces.length) return chat.workspaces;
  return chat.canvas
    ? [{
        id: "canvas-default",
        type: "canvas",
        name: "Canvas",
        content: chat.canvas,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        version: 1,
      }]
    : [];
}

function mergeWorkspaceItems(current: WorkspaceItem[], workspace: WorkspaceItem) {
  const index = current.findIndex(
    (item) =>
      item.id === workspace.id ||
      (item.type === workspace.type &&
        String(item.name ?? "").trim().toLowerCase() === String(workspace.name ?? "").trim().toLowerCase()),
  );
  const next = [...current];
  if (index >= 0) {
    const existing = next[index];
    const existingVersion = existing.version || 1;
    const incomingVersion = workspace.version || 1;
    if (
      existing.updatedAt > workspace.updatedAt ||
      (existing.updatedAt === workspace.updatedAt && existingVersion > incomingVersion)
    ) {
      return next;
    }
    next[index] = workspace;
  }
  else next.push(workspace);
  return next.slice(-20);
}

function WorkspaceIcon({ type, className }: { type: WorkspaceItem["type"]; className?: string }) {
  return type === "plan"
    ? <ClipboardList className={className} />
    : <Palette className={className} />;
}

function ErrorMessageCard({ message }: { message: string }) {
  return (
    <section
      role="alert"
      className="my-3 w-full rounded-xl border border-red-500/35 bg-red-500/[0.08] p-3 shadow-sm"
    >
      <div className="flex items-start gap-2">
        <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-red-500/15 text-red-500 dark:text-red-300">
          <CircleAlert className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-medium uppercase tracking-wide text-red-600/80 dark:text-red-300/80">
            Error
          </p>
          <p className="mt-1 whitespace-pre-wrap break-words text-sm text-red-950/90 dark:text-red-100/90">
            {message}
          </p>
        </div>
      </div>
    </section>
  );
}

const deriveAssistantView = createMessageDerivationCache<Msg>();
const deriveMessageSources = createMessageDerivationCache<Msg>();
const deriveMessageTokens = createMessageDerivationCache<Msg>();

function stripInlineThinkingBlocks(content: string) {
  return content
    .replace(/<thinking\s*>[\s\S]*?(?:<\/thinking\s*>|$)/gi, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function stripAssistantControlBlocks(content: string) {
  return stripTranscriptDump(content)
    .replace(/```sources\s*[\s\S]*?```/gi, "")
    .replace(/```suggestions\s*[\s\S]*?```/gi, "")
    .replace(/```chat(?:\s+[^\n]*)?\s*[\s\S]*?```/gi, "")
    .replace(/```(?:plan|canvas)(?:\s+[^\n]*)?\s*[\s\S]*?```/gi, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function modelDisplayName(model: ModelInfo) {
  return model.displayName;
}

function contextSelectionLabel(model: ModelInfo, params: ModelParamSelection[]) {
  const parameter = model.parameters?.find((entry) => entry.id === "context");
  if (!parameter) return undefined;
  const value = params.find((entry) => entry.id === "context")?.value
    || model.defaultParams?.find((entry) => entry.id === "context")?.value;
  if (parameter.customNumber && value) return formatContextWindow(contextWindowForSelection(model, params));
  return parameter.values.find((entry) => entry.value === value)?.displayName || value;
}

type ChatSnapshot = {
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

type ChatRuntime = {
  abortController: AbortController;
  assistantMessageId: string;
  generation: string;
};

type ActiveDiff = { name: string; path?: string; detail?: string; input?: string; diff?: ToolPart["diff"] };
type ActiveSubagent = ToolPart | ToolCallData;
type ActiveRawTool = ToolPart | ToolCallData;
type BrowserTab = { id: string; title: string; url: string; favicon?: string };
type BrowserContext = {
  tabs: BrowserTab[];
  activeTabId: string;
  sessionKey: string;
  updatedAt: string;
};


function fitBrowserFrame(
  containerWidth: number,
  containerHeight: number,
  viewportWidth: number,
  viewportHeight: number,
) {
  if (containerWidth <= 0 || containerHeight <= 0 || viewportWidth <= 0 || viewportHeight <= 0) {
    return { width: 0, height: 0 };
  }
  const scale = Math.min(containerWidth / viewportWidth, containerHeight / viewportHeight);
  return {
    width: Math.max(1, Math.floor(viewportWidth * scale)),
    height: Math.max(1, Math.floor(viewportHeight * scale)),
  };
}
function BrowserTabIcon({ tab }: { tab: BrowserTab }) {
  return <WebsiteIcon src={tab.favicon} />;
}
type DiffLine = {
  text: string;
  kind: "add" | "remove" | "context";
};

function buildDiffLines(before: string, after: string): DiffLine[] {
  if (before === after) return [];
  const oldLines = before.split("\n");
  const newLines = after.split("\n");
  let start = 0;
  while (start < oldLines.length && start < newLines.length && oldLines[start] === newLines[start]) {
    start += 1;
  }
  let oldEnd = oldLines.length;
  let newEnd = newLines.length;
  while (oldEnd > start && newEnd > start && oldLines[oldEnd - 1] === newLines[newEnd - 1]) {
    oldEnd -= 1;
    newEnd -= 1;
  }

  const context = 3;
  const from = Math.max(0, start - context);
  const toOld = Math.min(oldLines.length, oldEnd + context);
  const toNew = Math.min(newLines.length, newEnd + context);
  const lines: DiffLine[] = [];
  for (let index = from; index < start; index += 1) {
    lines.push({ text: `  ${oldLines[index]}`, kind: "context" });
  }

  const maxChangedLines = 300;
  const removed = oldLines.slice(start, oldEnd);
  const added = newLines.slice(start, newEnd);
  const appendBounded = (values: string[], kind: "add" | "remove", prefix: string) => {
    if (values.length <= maxChangedLines) {
      for (const value of values) lines.push({ text: `${prefix}${value}`, kind });
      return;
    }
    const head = Math.floor(maxChangedLines * 0.6);
    const tail = maxChangedLines - head;
    for (const value of values.slice(0, head)) lines.push({ text: `${prefix}${value}`, kind });
    lines.push({ text: `  … ${values.length - maxChangedLines} changed lines omitted …`, kind: "context" });
    for (const value of values.slice(-tail)) lines.push({ text: `${prefix}${value}`, kind });
  };
  appendBounded(removed, "remove", "- ");
  appendBounded(added, "add", "+ ");

  const sharedTail = Math.min(toOld - oldEnd, toNew - newEnd);
  for (let offset = 0; offset < sharedTail; offset += 1) {
    lines.push({ text: `  ${oldLines[oldEnd + offset]}`, kind: "context" });
  }
  return lines;
}

function DiffViewer({ active }: { active: ActiveDiff }) {
  const before = active.diff?.before ?? "";
  const after = active.diff?.after ?? "";
  const lines = buildDiffLines(before, after);
  let additions = active.diff?.additions ?? lines.filter((line) => line.kind === "add").length;
  let deletions = active.diff?.deletions ?? lines.filter((line) => line.kind === "remove").length;
  if (!additions && !deletions && active.input) {
    try {
      const parsed = JSON.parse(active.input) as {
        edits?: Array<{ oldText?: unknown; newText?: unknown }>;
        content?: unknown;
      };
      if (Array.isArray(parsed.edits)) {
        additions = parsed.edits.reduce(
          (total, edit) => total + (typeof edit.newText === "string" && edit.newText ? edit.newText.split("\n").length : 0),
          0,
        );
        deletions = parsed.edits.reduce(
          (total, edit) => total + (typeof edit.oldText === "string" && edit.oldText ? edit.oldText.split("\n").length : 0),
          0,
        );
      } else if (typeof parsed.content === "string") {
        additions = parsed.content ? parsed.content.split("\n").length : 0;
      }
    } catch {
      // Keep the snapshot-based count when the request is not JSON.
    }
  }
  return (
    <div className="min-w-0 space-y-3">
      <div>
        <p className="min-w-0 break-all font-medium">{active.path || active.name}</p>
        <p className="text-xs text-muted-foreground">
          +{additions} -{deletions}
        </p>
      </div>
      {lines.length ? (
        <pre className="w-full min-w-0 max-w-full max-h-[60vh] overflow-x-hidden overflow-y-auto whitespace-normal rounded-lg bg-muted/30 p-3 font-mono text-xs leading-5">
          {lines.map((line, index) => (
            <span
              key={`${index}-${line.text}`}
              className={cn(
                "block min-w-0 whitespace-pre-wrap break-all",
                line.kind === "add"
                  ? "text-emerald-500"
                  : line.kind === "remove"
                    ? "text-red-400"
                    : "text-muted-foreground/80",
              )}
            >
              {line.text}
            </span>
          ))}
        </pre>
      ) : (
        <p className="text-sm text-muted-foreground">
          No diff payload was provided. {active.detail || "The file path is available, but its content was not returned by the tool."}
        </p>
      )}
    </div>
  );
}

function SidebarResizeHandle({
  width,
  onWidthChange,
}: {
  width: number;
  onWidthChange: (width: number) => void;
}) {
  const [dragging, setDragging] = useState(false);
  const startRef = useRef<{ pointerX: number; width: number } | null>(null);
  const widthRef = useRef(width);

  useEffect(() => {
    widthRef.current = width;
  }, [width]);

  const stopDragging = useCallback(() => {
    startRef.current = null;
    setDragging(false);
    document.body.style.removeProperty("cursor");
    document.body.style.removeProperty("user-select");
  }, []);

  useEffect(() => {
    if (!dragging) return;
    const onPointerMove = (event: PointerEvent) => {
      const start = startRef.current;
      if (!start) return;
      event.preventDefault();
      onWidthChange(
        Math.min(
          SIDEBAR_MAX_WIDTH,
          Math.max(
            SIDEBAR_MIN_WIDTH,
            Math.round(start.width + event.clientX - start.pointerX),
          ),
        ),
      );
    };
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", stopDragging);
    window.addEventListener("pointercancel", stopDragging);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", stopDragging);
      window.removeEventListener("pointercancel", stopDragging);
    };
  }, [dragging, onWidthChange, stopDragging]);

  useEffect(() => () => stopDragging(), [stopDragging]);

  function startDragging(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    startRef.current = { pointerX: event.clientX, width: widthRef.current };
    setDragging(true);
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.key === "ArrowRight") {
      event.preventDefault();
      onWidthChange(
        Math.min(SIDEBAR_MAX_WIDTH, widthRef.current + 16),
      );
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      onWidthChange(
        Math.max(SIDEBAR_MIN_WIDTH, widthRef.current - 16),
      );
    } else if (event.key === "Home") {
      event.preventDefault();
      onWidthChange(SIDEBAR_MIN_WIDTH);
    } else if (event.key === "End") {
      event.preventDefault();
      onWidthChange(SIDEBAR_MAX_WIDTH);
    }
  }

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize chat sidebar"
      aria-valuemin={SIDEBAR_MIN_WIDTH}
      aria-valuemax={SIDEBAR_MAX_WIDTH}
      aria-valuenow={width}
      tabIndex={0}
      onPointerDown={startDragging}
      onKeyDown={onKeyDown}
      className={cn(
        "absolute inset-y-0 right-0 z-10 hidden w-3 translate-x-1/2 cursor-col-resize items-center justify-center md:flex",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        dragging && "bg-primary/10",
      )}
    >
      <span
        className={cn(
          "h-full w-px bg-border/50 transition-colors",
          dragging && "bg-primary",
        )}
      />
    </div>
  );
}

function WorkspaceResizeHandle({
  width,
  onWidthChange,
}: {
  width: number;
  onWidthChange: (width: number) => void;
}) {
  const [dragging, setDragging] = useState(false);
  const startRef = useRef<{ pointerX: number; width: number } | null>(null);
  const widthRef = useRef(width);

  useEffect(() => {
    widthRef.current = width;
  }, [width]);

  const stopDragging = useCallback(() => {
    startRef.current = null;
    setDragging(false);
    document.body.style.removeProperty("cursor");
    document.body.style.removeProperty("user-select");
  }, []);

  useEffect(() => {
    if (!dragging) return;
    const onPointerMove = (event: PointerEvent) => {
      const start = startRef.current;
      if (!start) return;
      onWidthChange(
        Math.min(
          WORKSPACE_MAX_WIDTH,
          Math.max(
            WORKSPACE_MIN_WIDTH,
            Math.round(start.width + start.pointerX - event.clientX),
          ),
        ),
      );
    };
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", stopDragging);
    window.addEventListener("pointercancel", stopDragging);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", stopDragging);
      window.removeEventListener("pointercancel", stopDragging);
    };
  }, [dragging, onWidthChange, stopDragging]);

  useEffect(() => () => stopDragging(), [stopDragging]);

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize canvas"
      aria-valuemin={WORKSPACE_MIN_WIDTH}
      aria-valuemax={WORKSPACE_MAX_WIDTH}
      aria-valuenow={width}
      tabIndex={0}
      onPointerDown={(event) => {
        if (event.pointerType === "mouse" && event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture?.(event.pointerId);
        startRef.current = { pointerX: event.clientX, width: widthRef.current };
        setDragging(true);
        document.body.style.cursor = "col-resize";
        document.body.style.userSelect = "none";
      }}
      onKeyDown={(event) => {
        if (event.key === "ArrowLeft") {
          event.preventDefault();
          onWidthChange(Math.min(WORKSPACE_MAX_WIDTH, widthRef.current + 16));
        } else if (event.key === "ArrowRight") {
          event.preventDefault();
          onWidthChange(Math.max(WORKSPACE_MIN_WIDTH, widthRef.current - 16));
        } else if (event.key === "Home") {
          event.preventDefault();
          onWidthChange(WORKSPACE_MIN_WIDTH);
        } else if (event.key === "End") {
          event.preventDefault();
          onWidthChange(WORKSPACE_MAX_WIDTH);
        }
      }}
      className={cn(
        "absolute inset-y-0 left-0 z-10 hidden w-3 -translate-x-1/2 cursor-col-resize touch-none select-none items-center justify-center sm:flex",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        dragging && "bg-primary/10",
      )}
    >
      <span className={cn("h-10 w-0.5 rounded-full bg-border transition-colors", dragging && "bg-primary")} />
    </div>
  );
}

function mapApiMessages(
  messages: Chat["messages"],
  runStatus?: Chat["runStatus"],
): Msg[] {
  const latestAssistantId = runStatus === "error"
    ? [...messages].reverse().find((message) => message.role === "assistant")?.id
    : undefined;
  return messages.map((m) => {
    const legacyError = !m.errorMessage &&
      m.role === "assistant" &&
      (m.id === latestAssistantId || /^⚠\s*/.test(m.content))
      ? m.content.replace(/^⚠\s*/, "").trim() || "Agent run failed."
      : "";
    const visibleTools = (m.tools || []).filter((tool) => !isLegacyCodexNoiseTool(tool));
    const persistedParts = m.parts as MsgPart[] | undefined;
    const base = {
      id: m.id,
      role: m.role,
      programEvent: m.programEvent,
      questionAnswer: m.questionAnswer,
      importedTextEncoding: m.importedTextEncoding,
      contextTokenEstimate: m.contextTokenEstimate,
      eventsUrl: m.eventsUrl, eventOffset: m.eventOffset, historyPosition: m.historyPosition, contentUrl: m.contentUrl,
      content: legacyError ? "" : m.content,
      errorMessage: m.errorMessage || legacyError || undefined,
      referenceText: m.referenceText,
      createdAt: m.createdAt,
      thinking: m.thinking,
      thinkingDone: Boolean(m.thinking),
      tools: visibleTools,
      parts: persistedParts,
      references: m.references,
      authorId: m.authorId,
      authorName: m.authorName,
      suggestions: normalizeSuggestions(m.suggestions),
      runMetadata: m.runMetadata,
      attachments: m.attachments,
    };
    return {
      ...base,
      ...reconcileChatMessageWindow({
        parts: base.parts,
        content: base.content,
        thinking: base.thinking,
        thinkingDone: base.thinkingDone,
        tools: base.tools,
        eventOffset: base.eventOffset,
        eventsUrl: base.eventsUrl,
        contentUrl: base.contentUrl,
      }, part => part.type !== "tool" || !isLegacyCodexNoiseTool(part)),
    };
  });
}

function normalizeSuggestions(value: unknown): Suggestion[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => {
      if (typeof item === "string" && item.trim()) {
        return { label: item.trim(), prompt: item.trim() };
      }
      if (!item || typeof item !== "object") return null;
      const candidate = item as { label?: unknown; prompt?: unknown };
      if (
        typeof candidate.label !== "string" ||
        typeof candidate.prompt !== "string" ||
        !candidate.label.trim() ||
        !candidate.prompt.trim()
      ) return null;
      return { label: candidate.label.trim(), prompt: candidate.prompt.trim() };
    })
    .filter((item): item is Suggestion => Boolean(item))
    .slice(0, 5);
}

function mergeMessages(current: Msg[], incoming: Msg[]): Msg[] {
 return mergeChatMessages(current, incoming);
}

function prependMessages(current: Msg[], incoming: Msg[]): Msg[] {
  const existing = new Set(current.map((message) => message.id));
  return [...incoming.filter((message) => !existing.has(message.id)), ...current];
}

function ChatLoadingSkeleton() {
  return (
    <div className="flex h-full min-h-[420px] items-center justify-center" role="status" aria-label="Loading chat">
      <div className="flex items-center gap-3 text-sm text-muted-foreground">
        <LoaderCircle className="size-5 animate-spin" />
        <span>Loading chat…</span>
      </div>
    </div>
  );
}

function WorkspaceLoadingSkeleton() {
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center" role="status" aria-label="Loading workspace">
      <div className="flex items-center justify-center text-muted-foreground">
        <LoaderCircle className="size-5 animate-spin" />
      </div>
    </div>
  );
}

function AttachmentViewer({
  active,
  onOpenChange,
}: {
  active: { attachment: MsgAttachment; chatId?: string } | null;
  onOpenChange: (open: boolean) => void;
}) {
  const attachment = active?.attachment;
  const url = attachment && chatAttachmentUrl(attachment, active?.chatId);
  if (attachment && url && fileViewKind(attachment.mimeType,attachment.name) === "image")
    return <ImageViewer image={{src:url,alt:attachment.name,name:attachment.name}} onOpenChange={onOpenChange}/>;
  return <Dialog open={Boolean(active)} onOpenChange={onOpenChange}>
    <DialogContent className="max-h-[90dvh] max-w-5xl overflow-auto p-4">
      <DialogHeader><DialogTitle className="truncate pr-8">{attachment?.name || "Attachment"}</DialogTitle></DialogHeader>
      {attachment && url ? <FileEmbed file={{...attachment,url}} className="max-h-[75dvh] min-h-64"/> : <p>Preview unavailable.</p>}
    </DialogContent>
  </Dialog>;
}
function FileShareEmbed({href}: {href:string;onOpen:(attachment:MsgAttachment)=>void}) {
  let name = href.includes("?") ? new URL(href,"http://localhost").searchParams.get("name") || "Shared file" : href.split("/").pop() || "Shared file";
  try {name=decodeURIComponent(name);} catch {}
  return <FileEmbed file={{url:href,name,mimeType:mimeTypeFromFileName(name)}} className="mt-3 w-full max-w-full max-h-96 rounded-lg border border-border/40"/>;
}

function paintVoiceWaveform(root: HTMLDivElement | null, level: number) {
  if (!root) return;
  const bars = root.children;
  for (let index = 0; index < bars.length; index += 1) {
    const detail = 0.35 + Math.abs(Math.sin(index * 1.73)) * 0.65;
    (bars[index] as HTMLElement).style.height = `${Math.max(2, 2 + level * (8 + detail * 14))}px`;
  }
}

export default function AppShell({ defaultCwd }: { defaultCwd: string }) {
  const publicBaseUrl = usePublicBaseUrl();
  const searchParams = useSearchParams();
  const routeChatId = searchParams.get("c");
  const calendarOpen = routeChatId === "calendar";
  const routeView = searchParams.get("view");
  const [authed, setAuthed] = useState<boolean | null>(null);
  const authedRef = useRef<boolean | null>(null);

  useEffect(() => {
    installGlobalClientTelemetry();
  }, []);
  const [username, setUsername] = useState(clientConfig.username);
  const [status, setStatus] = useState<StatusPayload | null>(null);
  const workspaceDefaultCwd = status?.agentCwd?.trim() || defaultCwd.trim() || clientConfig.defaultCwd;
  const chatCacheScope = status?.agentCwd?.trim() || clientConfig.storagePrefix;

  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Msg[]>([]);
  // Keep durable telemetry separate from SSE messages and the disk snapshot cache.
  const [durableContext, setDurableContext] = useState<{ chatId: string; revision: number; usage: ChatContextUsage }>();
  const applyContextUsage = useCallback((chatId: string, page: ChatPage) => {
    if (page.pageRevision === undefined || !page.contextUsage) return;
    const snapshot = { chatId, revision: page.pageRevision, usage: page.contextUsage };
    setDurableContext((current) => current?.chatId === chatId && current.revision > snapshot.revision
      ? current : snapshot);
  }, []);
  const projectedTranscript = useMemo(() => projectChatTranscript(projectQuestionTranscript(messages)), [messages]);
  const researchTrackByTool = useMemo(() => researchTracks(messages), [messages]);
  const [expandedUserMessages, setExpandedUserMessages] = useState<Set<string>>(new Set());
  const [fullyExpandedUserMessages, setFullyExpandedUserMessages] = useState<Set<string>>(new Set());
  const [replyModifierHeld, setReplyModifierHeld] = useState(false);

  useEffect(() => {
    const updateModifier = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Control" || event.key === "Meta") setReplyModifierHeld(true);
    };
    const clearModifier = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Control" || event.key === "Meta") setReplyModifierHeld(false);
    };
    const clearOnBlur = () => setReplyModifierHeld(false);
    window.addEventListener("keydown", updateModifier);
    window.addEventListener("keyup", clearModifier);
    window.addEventListener("blur", clearOnBlur);
    return () => {
      window.removeEventListener("keydown", updateModifier);
      window.removeEventListener("keyup", clearModifier);
      window.removeEventListener("blur", clearOnBlur);
    };
  }, []);
  const [messageOffset, setMessageOffset] = useState(0);
  const [hasEarlierMessages, setHasEarlierMessages] = useState(false);
  const [loadingEarlierMessages, setLoadingEarlierMessages] = useState(false);
  const [earlierMessagesError, setEarlierMessagesError] = useState(false);
  const earlierMessagesRequestRef = useRef<AbortController | null>(null);
  const earlierMessagesSentinelRef = useRef<HTMLDivElement>(null);
  const earlierMessagesAnchorRef = useRef<{ node: HTMLElement; top: number; root: HTMLDivElement } | null>(null);

  useEffect(() => {
    earlierMessagesRequestRef.current?.abort();
    earlierMessagesRequestRef.current = null;
    setLoadingEarlierMessages(false);
    setEarlierMessagesError(false);
    earlierMessagesAnchorRef.current = null;
    return () => { earlierMessagesRequestRef.current?.abort(); };
  }, [activeChatId]);
  const [chatTitle, setChatTitle] = useState("New chat");
  const [greeting, setGreeting] = useState("Good afternoon");

  useEffect(() => {
    const updateGreeting = () => {
      const hour = new Date().getHours();
      let timeGreeting = "Good afternoon";
      if (hour >= 5 && hour < 12) {
        timeGreeting = "Good morning";
      } else if (hour >= 18 || hour < 5) {
        timeGreeting = "Good evening";
      }

      const cleanName = username?.trim();
      const displayName = cleanName
        ? cleanName.charAt(0).toUpperCase() + cleanName.slice(1)
        : "";
      setGreeting(displayName ? `${timeGreeting}, ${displayName}` : timeGreeting);
    };

    updateGreeting();
    const timer = window.setInterval(updateGreeting, 60_000);
    return () => window.clearInterval(timer);
  }, [username]);

  const [incognito, setIncognito] = useState(false);
  const [activeChatIncognito, setActiveChatIncognito] = useState(false);
  const [loadingChatId, setLoadingChatId] = useState<string | null>(null);
  const [agentId, setAgentId] = useState<string | undefined>();
  const [modelId, setModelId] = useState("");
  const [modes, setModes] = useState<AgentMode[]>([]);
  const [modeId, setModeId] = useState("agent");
  const [chatGoal, setChatGoal] = useState("");
  const [chatGoalReferences, setChatGoalReferences] = useState<ReferenceItem[]>([]);
  const [goalCommandEditor, setGoalCommandEditor] = useState<{ chatId: string | null; initialGoal: string; cursor?: number } | null>(null);
  const [runtimeMode, setRuntimeMode] = useState<RuntimeMode>(DEFAULT_RUNTIME_MODE);
  const [defaultModelId, setDefaultModelId] = useState("");
  const [defaultModelParams, setDefaultModelParams] = useState<ModelParamSelection[]>([]);
  const [modelParamsByModel, setModelParamsByModel] = useState<Record<string, ModelParamSelection[]>>({});
  const [lastModelByProvider, setLastModelByProvider] = useState<Record<string, string>>({});
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [configuredModelProviders, setConfiguredModelProviders] = useState<ConfiguredModelProvider[]>([]);
  const [modelsLoaded, setModelsLoaded] = useState(false);
  const [providerSetupOpen, setProviderSetupOpen] = useState(false);
  const [setupStatus, setSetupStatus] = useState<{ needed: boolean; hasUsers: boolean } | null>(null);
  const [maintenanceState, setMaintenanceState] = useState<{ active?: boolean; reason?: string; logs?: string[] } | null>(null);
  const [modelSearch, setModelSearch] = useState("");
  const [modelSearchOpen, setModelSearchOpen] = useState(false);
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const [mobileModelMenuOpen, setMobileModelMenuOpen] = useState(false);
  const [modelParams, setModelParams] = useState<ModelParamSelection[]>([]);
  const [customModelInputs, setCustomModelInputs] = useState<Record<string, string>>({});
  const [favoriteModelKeys, setFavoriteModelKeys] = useState<string[]>([]);
  const [modelProviderFilter, setModelProviderFilter] = useState("all");
  const modelChains = useModelChains(Boolean(authed));
  const chatModelChain = useChatModelChain(Boolean(authed), activeChatId, modelId);
  const [chainSelectionBusy, setChainSelectionBusy] = useState(false);
  const chainSelectionBusyRef = useRef(false);
  const [subagentModelEnabled, setSubagentModelEnabled] = useState(false);
  const [subagentModelId, setSubagentModelId] = useState("");
  const [subagentModelParams, setSubagentModelParams] = useState<ModelParamSelection[]>([]);
  const [workspaces, setWorkspaces] = useState<WorkspaceItem[]>([]);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string | null>(null);
  const [creatingWorkspace, setCreatingWorkspace] = useState(false);
  const workspaceCreatePendingRef = useRef(false);
  const workspaceLinkRequestRef = useRef(0);
  const [workspaceOpen, setWorkspaceOpen] = useState(false);
  const lastWorkspaceDismissedAtRef = useRef<number | null>(null);
  const workspaceWasOpenRef = useRef(false);
  useEffect(() => {
    // Closing the pane must not let the next agent event immediately reopen it.
    if (workspaceWasOpenRef.current && !workspaceOpen) lastWorkspaceDismissedAtRef.current = Date.now();
    workspaceWasOpenRef.current = workspaceOpen;
  }, [workspaceOpen]);
  useEffect(() => { lastWorkspaceDismissedAtRef.current = null; }, [activeChatId]);
  const [workspaceMounted, setWorkspaceMounted] = useState(false);
  const [workspaceTab, setWorkspaceTab] = useState<NonNullable<ChatSessionState["workspaceTab"]>>("canvas");
  const [notesOpen, setNotesOpen] = useState(false);
  const suppressNotesRouteRef = useRef(false);
  const [automationsOpen, setAutomationsOpen] = useState(false);
  const [automationSourceChat, setAutomationSourceChat] = useState<{ chatId: string; projectId?: string } | null>(null);
  const clearAutomationSourceChat = useCallback(() => setAutomationSourceChat(null), []);
  const [focusedNoteId, setFocusedNoteId] = useState<string | null>(null);
  const [childRunByChatId, setChildRunByChatId] = useState<Record<string, string>>({});
  const [focusedAutomationId, setFocusedAutomationId] = useState<string | null>(null);
  const [projectHomeId, setProjectHomeId] = useState<string | null>(null);
  const [draftProjectId, setDraftProjectId] = useState<string | null>(null);
  const [sidebarAllProjects, setSidebarAllProjects] = useState(true);
  // Chat membership identifies its context; only explicit navigation selects the sidebar filter.
  const sidebarProjectId = sidebarAllProjects ? null : projectHomeId || draftProjectId;
  const { chats, setChats, projectActivity, loaded: chatsLoaded, loading: chatsLoading, loadingMore: chatsLoadingMore, error: chatsError,
    nextCursor: chatsNextCursor, refresh: loadChats, loadMore: loadMoreChats } = useChatList(authed === true, sidebarProjectId);
  const draftProjectIdRef = useRef<string | null>(null);
  const [sidebarProjects, setSidebarProjects] = useState<Array<{
    mode?: "chat" | "agents";
    defaultModelEnabled?: boolean;
  defaultModelId?: string;
  defaultModelParams?: Array<{ id: string; value: string }>;
    id: string;
    name: string;
    icon?: string;
    color?: string;
    logoStoredName?: string;
    updatedAt?: string;
  }>>([]);
  const modeProjectId = chats.find(chat => chat.id === activeChatId)?.projectId || draftProjectId;
  const messageProjectMembers = useProjectMessageMembers(authed && activeChatId ? chats.find(chat => chat.id === activeChatId)?.projectId : null);
  const modeProject = sidebarProjects.find(project => project.id === modeProjectId);
  const projectModel = projectDefaultModel(modeProject);
  const projectModelSignature = JSON.stringify(projectModel);
  useEffect(() => {
    if (!projectModel) return;
    setModelId(projectModel.modelId);
    setModelParams(projectModel.modelParams);
  }, [projectModelSignature, modelId, JSON.stringify(modelParams)]);
  const projectChatAgents = useProjectChatAgents(sidebarProjects.filter(project => project.mode === "agents").map(project => project.id));
  const removedQueueIdsRef = useRef(new Map<string, Set<string>>());
  function removedIdsFor(chatId: string) {
    let ids = removedQueueIdsRef.current.get(chatId);
    if (!ids) {
      ids = new Set();
      removedQueueIdsRef.current.set(chatId, ids);
    }
    return ids;
  }
  const [workspaceFullscreen, setWorkspaceFullscreen] = useState(false);
  const workspaceAutoCollapsedSidebarRef = useRef(false);
  const sidebarRevealPinnedRef = useRef(false);
  const [remoteTerminalCwd, setRemoteTerminalCwd] = useState(workspaceDefaultCwd);
  const [remoteFileCwd, setRemoteFileCwd] = useState(workspaceDefaultCwd);
  const [workspaceOpenFile, setWorkspaceOpenFile] = useState("");
  const [workspaceFileRequest, setWorkspaceFileRequest] = useState<WorkspaceFileRequest | null>(null);
  const [terminalTabs, setTerminalTabs] = useState<TerminalTab[]>([]);
  const [activeTerminalTabId, setActiveTerminalTabId] = useState<string | null>(null);
  const [browserUrl, setBrowserUrl] = useState("");
  const [browserInput, setBrowserInput] = useState("");
  const [browserKeyboardOpen, setBrowserKeyboardOpen] = useState(false);
  const browserKeyboardInputRef = useRef<HTMLTextAreaElement>(null);
  const [browserTabs, setBrowserTabs] = useState<BrowserTab[]>([
    { id: "browser-1", title: "New tab", url: "" },
  ]);
  const [activeBrowserTabId, setActiveBrowserTabId] = useState("browser-1");
  const [browserLoading, setBrowserLoading] = useState(false);
  const [browserHasFrame, setBrowserHasFrame] = useState(false);
  const browserHasFrameRef = useRef(false);
  const browserLoadingRef = useRef(false);
  const browserUrlRef = useRef("");

  useEffect(() => {
    if (!modelId) return;
    const providerId = parseModelKey(modelId).providerKey;
    setLastModelByProvider((current) =>
      current[providerId] === modelId
        ? current
        : { ...current, [providerId]: modelId },
    );
  }, [modelId]);

  const sendInFlightKeysRef = useRef<Set<string>>(new Set());
  const buildPlanInFlightRef = useRef(false);
  const creatingChatRef = useRef<Promise<string | null> | null>(null);
  const [sendLockTick, setSendLockTick] = useState(0);
  const lastSendFingerprintRef = useRef<{ text: string; at: number }>({ text: "", at: 0 });
  const [browserHistory, setBrowserHistory] = useState<Array<{ id: number; url: string; title: string | null; ts: number }>>([]);
  const browserAgentPointerRef = useRef<BrowserAgentPointerHandle>(null);
  const composerDirtyUntilRef = useRef(0);
  const composerPersistChatRef = useRef<string | null>(null);
  const inputUpdatedAtRef = useRef("");
  const browserUrlUpdatedAtRef = useRef("");
  const [browserHistoryOpen, setBrowserHistoryOpen] = useState(false);
  const [browserError, setBrowserError] = useState("");
  const [browserSessionStatus, setBrowserSessionStatus] = useState<"inactive" | "protected-ended" | null>(null);
  const [browserInstalling, setBrowserInstalling] = useState(false);
  const [browserFileUploading, setBrowserFileUploading] = useState(false);
  const browserFileInputRef = useRef<HTMLInputElement>(null);
  const [browserViewport, setBrowserViewport] = useState({ width: 1280, height: 800 });
  const [browserFrameSize, setBrowserFrameSize] = useState({ width: 0, height: 0 });
  const [browserWidthInput, setBrowserWidthInput] = useState("1280");
  const [browserHeightInput, setBrowserHeightInput] = useState("800");
  const [browserRealtime, setBrowserRealtime] = useState(true);
  const [browserEnabled, setBrowserEnabled] = useState(true);
  const [compressionEnabled, setCompressionEnabled] = useState(false);
  const [compressionMode, setCompressionMode] = useState<"lite" | "standard" | "aggressive" | "ultra" | "rtk" | "stacked">("stacked");
  const [compressionToolResults, setCompressionToolResults] = useState(true);
  const [compressionChatHistory, setCompressionChatHistory] = useState(true);
  const [browserFps, setBrowserFps] = useState(5);
  const [browserDefaultViewport, setBrowserDefaultViewport] = useState({ width: 1280, height: 800 });
  const [voiceInputEnabled, setVoiceInputEnabled] = useState(true);
  const [voiceMaxDurationSeconds, setVoiceMaxDurationSeconds] = useState(300);
  const [voiceProvider, setVoiceProvider] = useState<"openai" | "local" | "custom" | "browser">("openai");
  const [voiceModelId, setVoiceModelId] = useState("whisper-1");
  const [voiceRealtime, setVoiceRealtime] = useState(false);
  const [voiceEndpoint, setVoiceEndpoint] = useState("");
  const [voiceConnectionId, setVoiceConnectionId] = useState("");
  const [voiceRecording, setVoiceRecording] = useState(false);
  const [voiceState, setVoiceState] = useState("idle");
  const [voiceLiveTranscript, setVoiceLiveTranscript] = useState("");
  const voiceInsertionRef = useRef<ComposerVoiceInsertion | null>(null);
  const queuedVoiceCorrectionsRef = useRef<ReturnType<typeof createQueuedVoiceCorrections> | null>(null);
  queuedVoiceCorrectionsRef.current ??= createQueuedVoiceCorrections();
  const queuedVoiceToastsRef = useRef(new Map<string | number, { chatId: string; ownerId: string }>());
  const offerVoiceDictionaryCorrectionRef = useRef<(word: string, ownerId: string, chatId?: string) => void>(() => {});
  const [voiceStopSignal, setVoiceStopSignal] = useState(0);
  const [voiceCancelSignal, setVoiceCancelSignal] = useState(0);
  const voiceWaveformRef = useRef<HTMLDivElement>(null);
  const handleVoiceWaveformLevelChange = useCallback((level: number) => {
    paintVoiceWaveform(voiceWaveformRef.current, level);
  }, []);
  const [composerSyncNonce, setComposerSyncNonce] = useState(0);
  const browserSocketRef = useRef<WebSocket | null>(null);
  const browserFramePresenterRef = useRef<BrowserFramePresenter | null>(null);
  const [browserDocumentVisible, setBrowserDocumentVisible] = useState(true);
  useEffect(() => {
    const update = () => setBrowserDocumentVisible(document.visibilityState !== "hidden");
    update();
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);
  const browserViewportRef = useRef<HTMLDivElement | null>(null);
  const browserScreenshotRef = useRef<HTMLImageElement | null>(null);
  const browserFrameUpdatedAtRef = useRef<number | null>(null);
  const browserScreenshotPlaceholderRef = useRef<HTMLDivElement | null>(null);
  const browserPointerGestureRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    lastX: number;
    lastY: number;
  } | null>(null);
  const browserInputDirtyRef = useRef(false);
  const browserNavigationVersionRef = useRef(0);
  const [workspaceWidth, setWorkspaceWidth] = useState(() => {
    if (typeof window === "undefined") return 520;
    const saved = Number(localStorage.getItem(WORKSPACE_WIDTH_STORAGE_KEY));
    return Number.isFinite(saved)
      ? Math.min(WORKSPACE_MAX_WIDTH, Math.max(WORKSPACE_MIN_WIDTH, saved))
      : 380;
  });
  const [workspaceWidthInput, setWorkspaceWidthInput] = useState(() => String(
    typeof window === "undefined" ? 380 : (() => {
      const saved = Number(localStorage.getItem(WORKSPACE_WIDTH_STORAGE_KEY));
      return Number.isFinite(saved)
        ? Math.min(WORKSPACE_MAX_WIDTH, Math.max(WORKSPACE_MIN_WIDTH, saved))
        : 380;
    })(),
  ));
  const [activeDiff, setActiveDiff] = useState<ActiveDiff | null>(null);
  const [activeRawTool, setActiveRawTool] = useState<ActiveRawTool | null>(null);
  const [activeSubagent, setActiveSubagent] = useState<ActiveSubagent | null>(null);
  const [cancellingSubagent, setCancellingSubagent] = useState(false);
  const [subagentsExpanded, setSubagentsExpanded] = useState(true);
  const [revertTarget, setRevertTarget] = useState<Msg | null>(null);

  useEffect(() => {
    setActiveSubagent(null);
  }, [activeChatId]);
  const [manualCleanupTools, setManualCleanupTools] = useState<ToolPart[]>([]);
  const [remoteHostnames, setRemoteHostnames] = useState<Record<string, string>>({});
  const [reverting, setReverting] = useState(false);
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState("");

  const [input, setInputState] = useState("");
  const inputEpochRef = useRef(0);
  const setInput: typeof setInputState = useCallback((next) => {
    inputEpochRef.current += 1;
    setInputState(next);
  }, []);
  const setInputGuarded = useCallback((value: string, reason?: "submitted" | "queued") => {
    if (reason) voiceInsertionRef.current = null;
    const apply = () => {
      setInput((prev) => {
        if (prev && !value && !reason) {
          reportUxEvent("composer_reset_while_nonempty", {
            prevLength: prev.length,
            busy: busyRef.current,
          });
        }
        return value;
      });
    };
    if (reason) {
      draftInputRef.current = value;
      stateRef.current.input = value;
      const edit = composerUserEditMeta();
      inputUpdatedAtRef.current = edit.updatedAt;
      composerDirtyUntilRef.current = edit.dirtyUntil;
      if (activeChatIdRef.current) composerPersistChatRef.current = activeChatIdRef.current;
      apply();
    }
    else startTransition(apply);
  }, [setInput]);
  const busyRef = useRef(false);
  const [references, setReferencesState] = useState<ReferenceItem[]>([]);
  const referencesRef = useRef(references);
  const setReferences = useCallback((next: ReferenceItem[] | ((current: ReferenceItem[]) => ReferenceItem[])) => {
    referencesRef.current = typeof next === "function" ? next(referencesRef.current) : next;
    setReferencesState(referencesRef.current);
  }, []);
  const [referenceMenu, setReferenceMenu] = useState<{
    query: string;
    kind: ReferenceKind | null;
    search?: string;
    start: number;
    end: number;
  } | null>(null);
  const referenceSearchInputRef = useRef<HTMLInputElement>(null);
  const {kind: referenceSearchKind, query: referenceSearchQuery} = referenceMenu?.kind && referenceMenu.search !== undefined
    ? { kind: referenceMenu.kind, query: referenceMenu.search }
    : resolveReferenceQuery(referenceMenu?.search ?? referenceMenu?.query ?? "");
  const referenceCategoriesVisible = Boolean(referenceMenu && !referenceSearchKind && !referenceSearchQuery.trim());
  const { results: referenceResults, loading: referenceLoading, indexing: referenceIndexing, notice: referenceNotice, error: referenceError, retry: retryReferenceSearch } = useReferenceSearch<ReferenceItem>({
    enabled: Boolean(referenceMenu && !referenceCategoriesVisible),
    chatId: activeChatId, projectId: draftProjectId, kind: referenceSearchKind, query: referenceSearchQuery,
    workspaceDirectory: referenceSearchKind === "file" && workspaceOpen && workspaceTab === "files" ? remoteFileCwd : undefined,
    workspaceFile: referenceSearchKind === "file" && workspaceOpen && workspaceTab === "files" ? workspaceOpenFile : undefined,
  });
  const [referenceIndex, setReferenceIndex] = useState(0);
  const [slashMenu, setSlashMenu] = useState<{ trigger: SlashTrigger | null; path: string[]; query: string } | null>(null);
  const [slashIndex, setSlashIndex] = useState(0);
  const slashDismissedRef = useRef<string | null>(null);
  const slashSearchInputRef = useRef<HTMLInputElement>(null);
  const composerFormRef = useRef<HTMLFormElement>(null);
  const referenceAutocompleteDismissedRef = useRef<number | null>(null);
  const previousComposerInputRef = useRef("");
  const inputCommitTimerRef = useRef<number>(0);
  const [referenceText, setReferenceText] = useState("");
  const [selectionAction, setSelectionAction] = useState<{ text: string; x: number; y: number } | null>(null);
  const [composerHeight, setComposerHeight] = useState(0);
  const [composerFocused, setComposerFocused] = useState(false);
  const [composerOverflowing, setComposerOverflowing] = useState(false);
  const [composerFullscreen, setComposerFullscreen] = useState(false);
  const [composerMotion, setComposerMotion] = useState<"expand" | "collapse" | null>(null);
  const [mobileKeyboardInset, setMobileKeyboardInset] = useState(0);
  const mobileKeyboardBaselineRef = useRef(0);
  const [busy, setBusy] = useState(false);
  const setBusySynced = useCallback((value: boolean) => {
    busyRef.current = value;
    setBusy(value);
  }, []);
  const [runningChatIds, setRunningChatIds] = useState<string[]>([]);
  const [queuedState, setQueuedState] = useState<ChatQueueState<QueuedMessage>>({ chatId: null, messages: [] });
  const queuedMessages = queuedState.chatId === activeChatId ? queuedState.messages : [];
  const setQueuedMessages = useCallback((update: ChatQueueUpdate<QueuedMessage>) => {
    setQueuedState((current) => updateChatQueue(current, activeChatId, update));
  }, [activeChatId]);
  const [draggedQueueId, setDraggedQueueId] = useState<string | null>(null);
  const [dragOverQueueId, setDragOverQueueId] = useState<string | null>(null);
  const queueDrainBlockedRef = useRef(false);
  const queuedSendRef = useRef<Set<string>>(new Set());
  const [attentionChatIds, setAttentionChatIds] = useState<string[]>([]);
  const attentionNotifiedRef = useRef<Set<string>>(new Set());
  const [showScrollDown, setShowScrollDown] = useState(false);
  const [liveStatus, setLiveStatus] = useState("");
  const [pendingQuestion, setPendingQuestion] = useState<PendingQuestion | null>(null);
  const [pendingApproval, setPendingApproval] = useState<PendingApprovalView | null>(null);
  const [resolvingApproval, setResolvingApproval] = useState(false);
  const [recoveryStatus, setRecoveryStatus] = useState<"restored" | "needs_attention" | "not_available" | null>(null);
  const [recoveryJobId, setRecoveryJobId] = useState<string | null>(null);
  const [recoveryCanResume, setRecoveryCanResume] = useState(false);
  const [providerWaitRevision, setProviderWaitRevision] = useState(0);
  const [providerWaitingChatId, setProviderWaitingChatId] = useState<string | null>(null);
  const handleProviderWaitingChange = useCallback((chatId: string, waiting: boolean) => {
    setProviderWaitingChatId(current => waiting ? chatId : current === chatId ? null : current);
  }, []);
  const [questionAnswers, setQuestionAnswers] = useState<string[]>([]);
  const [questionCustom, setQuestionCustom] = useState<string[]>([]);
  const [questionCustomActive, setQuestionCustomActive] = useState<boolean[]>([]);
  const [answeringQuestion, setAnsweringQuestion] = useState(false);
  const [questionError, setQuestionError] = useState<string | null>(null);
  const [questionFieldErrors, setQuestionFieldErrors] = useState<Record<string, string>>({});
  const [paneKey, setPaneKey] = useState(0);
  const [pendingFiles, setVisiblePendingFiles] = useState<PendingFile[]>([]);
  const pendingByChatRef = useRef(new Map<string, PendingFile[]>());
  const privateAttachmentDraftKeys = useRef(new Set<string>());
  const draftOwnerId = authed ? status?.draftOwnerId : undefined;
  const attachmentDraftOwnerRef = useRef(draftOwnerId);
  attachmentDraftOwnerRef.current = draftOwnerId;
  const boundAttachmentOwnerRef = useRef<string | undefined>(undefined);
  // Boolean snapshot avoids rerendering the whole chat for every upload byte.
  const attachmentSendBlocked = useSyncExternalStore(
    subscribeUploads,
    () => hasUnfinishedComposerUploads(pendingFiles, getUploadStatus),
    () => false,
  );
  const restoredAttachmentsRef = useRef(new Map<string | null, MsgAttachment[]>());
  const [restoredAttachmentsByChat, setRestoredAttachmentsByChat] = useState<Map<string | null, MsgAttachment[]>>(() => new Map());
  const restoredAttachments = restoredAttachmentsByChat.get(activeChatId) ?? [];
  const [activeAttachment, setActiveAttachment] = useState<{
    attachment: MsgAttachment;
    chatId?: string;
  } | null>(null);

  useEffect(() => {
    if (workspaceOpen) {
      setWorkspaceMounted(true);
      return;
    }
    const timer = window.setTimeout(() => setWorkspaceMounted(false), 180);
    return () => window.clearTimeout(timer);
  }, [workspaceOpen]);

  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [accountView, setAccountView] = useState<AccountView | null>(null);
  const [onboardingReplayOwner, setOnboardingReplayOwner] = useState<string | null>(null);
  const authenticatedOwner = authed ? status?.userId : undefined;
  const voiceDictionaryOwnerRef = useRef(authenticatedOwner);
  voiceDictionaryOwnerRef.current = authenticatedOwner;
  useEffect(() => {
    voiceInsertionRef.current = null;
  }, [activeChatId, authenticatedOwner, incognito, draftProjectId]);
  useEffect(() => {
    queuedVoiceCorrectionsRef.current?.clear();
  }, [authenticatedOwner]);
  useEffect(() => {
    for (const [id, scope] of queuedVoiceToastsRef.current) {
      if (incognito || scope.ownerId !== authenticatedOwner || scope.chatId !== activeChatId) {
        queuedVoiceToastsRef.current.delete(id);
        toast.dismiss(id);
      }
    }
  }, [activeChatId, authenticatedOwner, incognito]);
  useEffect(() => {
    setOnboardingReplayOwner(owner => owner === authenticatedOwner ? owner : null);
  }, [authenticatedOwner]);
  const [linkedSkillId, setLinkedSkillId] = useState<string>();
  useEffect(() => setAccountView(null), [routeChatId, routeView]);
  const { profile: accountProfile, setProfile: setAccountProfile, error: accountProfileError, retry: retryAccountProfile } = useAccountProfile(Boolean(authed));
  const {unreadCount: unreadNotifications,refresh:refreshNotificationInbox}=useNotificationInbox(Boolean(authed));
  const settingsOpen = accountView === "settings";
  const isMobileSettings = useIsMobile();
  const setSettingsOpen = useCallback((open: boolean) => {
    setAccountView(current => open ? "settings" : current === "settings" ? null : current);
  }, []);
  const replayOnboarding = authenticatedOwner ? () => {
    setOnboardingReplayOwner(authenticatedOwner);
    setSettingsOpen(false);
  } : undefined;
  function openAccountPage(view: AccountView) {
    setLinkedSkillId(undefined);
    setAccountView(view);
    setMobileNavOpen(false);
    setWorkspaceOpen(false);
    if (view === "settings") { void loadMemories(); void refreshStatus(); }
  }
  const [settingsTab, setSettingsTab] = useState("general");
  const [settingsSectionRequest, setSettingsSectionRequest] = useState<string | null>(null);
  const [settingsUpdateAvailable, setSettingsUpdateAvailable] = useState(false);
  const [chatLogsOpen, setChatLogsOpen] = useState(false);
  const [chatLogs, setChatLogs] = useState<ChatLogEntry[]>([]);
  const [chatLogsChatId, setChatLogsChatId] = useState<string | null>(null);
  const [chatLogsLoading, setChatLogsLoading] = useState(false);
  const [chatLogsCategory, setChatLogsCategory] = useState<"all" | ChatLogCategory>("all");
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [desktopSidebarOpen, setDesktopSidebarOpen] = useState(true);
  const [desktopSidebarMounted, setDesktopSidebarMounted] = useState(true);
  const [isMacPlatform, setIsMacPlatform] = useState(false);

  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [highlightedMessageId, setHighlightedMessageId] = useState<string | null>(null);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [findMatchCount, setFindMatchCount] = useState(0);
  const [findMatchIndex, setFindMatchIndex] = useState(0);
  const findInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setIsMacPlatform(/Mac|iPhone|iPad|iPod/.test(navigator.userAgent));
  }, []);

  const [notificationsReady, setNotificationsReady] = useState(false);
  const [soundCuesEnabled, setSoundCuesEnabled] = useState(false);
  const [finishSound, setFinishSound] = useState<FinishSound | null>(null);
  const [unreadChatIds, setUnreadChatIds] = useState<string[]>([]);
  const [documentVisible, setDocumentVisible] = useState(true);
  const latestActivityRef = useRef(new Map<string, number>());
  const renderedActivityRef = useRef(new Map<string, number>());
  const acknowledgedActivityRef = useRef(new Map<string, number>());
  const [sidebarWidth, setSidebarWidth] = useState(() => {
    if (typeof window === "undefined") return 240;
    const raw = localStorage.getItem(SIDEBAR_WIDTH_STORAGE_KEY);
    const saved = raw === null ? Number.NaN : Number(raw);
    return Number.isFinite(saved)
      ? Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, saved))
      : 240;
  });
  const [viewportWidth, setViewportWidth] = useState(() =>
    typeof window === "undefined" ? 1280 : window.innerWidth,
  );
  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    onResize();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    if (viewportWidth >= 768 && mobileNavOpen) setMobileNavOpen(false);
  }, [mobileNavOpen, viewportWidth]);

  const layoutSidebarWidth =
    viewportWidth >= 768 && desktopSidebarOpen ? sidebarWidth : 0;
  const displayedWorkspaceWidth = displayedWorkspacePanelWidth({
    workspaceOpen,
    workspaceFullscreen,
    workspaceWidth,
    viewportWidth,
    sidebarWidth: layoutSidebarWidth,
  });

  const applyWorkspaceWidth = useCallback((width: number, options?: { unpinSidebar?: boolean }) => {
    const next = clampWorkspaceWidth(width);
    setWorkspaceWidth(next);
    setWorkspaceWidthInput(String(next));
    if (options?.unpinSidebar) sidebarRevealPinnedRef.current = false;
  }, []);

  const revealDesktopSidebar = useCallback(() => {
    if (typeof window !== "undefined" && workspaceOpen && !workspaceFullscreen) {
      applyWorkspaceWidth(workspaceWidthAfterReopeningSidebar(
        window.innerWidth,
        sidebarWidth,
        workspaceWidth,
      ));
    }
    sidebarRevealPinnedRef.current = true;
    workspaceAutoCollapsedSidebarRef.current = false;
    setDesktopSidebarOpen(true);
  }, [applyWorkspaceWidth, sidebarWidth, workspaceFullscreen, workspaceOpen, workspaceWidth]);

  const toggleDesktopSidebar = useCallback(() => {
    if (desktopSidebarOpen) {
      sidebarRevealPinnedRef.current = false;
      workspaceAutoCollapsedSidebarRef.current = false;
      setDesktopSidebarOpen(false);
      return;
    }
    revealDesktopSidebar();
  }, [desktopSidebarOpen, revealDesktopSidebar]);

  useEffect(() => {
    if (typeof window === "undefined" || window.innerWidth < 768) return;
    const syncSidebarForWorkspace = () => {
      const needsSpace = workspaceOpen && !workspaceFullscreen &&
        workspaceCrowdsSidebar(window.innerWidth, sidebarWidth, workspaceWidth);
      if (needsSpace && desktopSidebarOpen && !sidebarRevealPinnedRef.current) {
        workspaceAutoCollapsedSidebarRef.current = true;
        setDesktopSidebarOpen(false);
      } else if (!workspaceOpen && workspaceAutoCollapsedSidebarRef.current) {
        workspaceAutoCollapsedSidebarRef.current = false;
        sidebarRevealPinnedRef.current = false;
        setDesktopSidebarOpen(true);
      }
    };
    syncSidebarForWorkspace();
    window.addEventListener("resize", syncSidebarForWorkspace);
    return () => window.removeEventListener("resize", syncSidebarForWorkspace);
  }, [desktopSidebarOpen, sidebarWidth, workspaceFullscreen, workspaceOpen, workspaceWidth]);

  useEffect(() => {
    if (desktopSidebarOpen) {
      setDesktopSidebarMounted(true);
      return;
    }
    const timer = window.setTimeout(() => setDesktopSidebarMounted(false), 180);
    return () => window.clearTimeout(timer);
  }, [desktopSidebarOpen]);

  const [renameOpen, setRenameOpen] = useState(false);
  const [renameValue, setRenameValue] = useState("");
  const [renameChatId, setRenameChatId] = useState<string | null>(null);
  const [renameAgentTitleLocked, setRenameAgentTitleLocked] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Pick<ChatIndexEntry, "id" | "title"> | null>(null);
  const [deletingChat, setDeletingChat] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [shareData, setShareData] = useState<ChatShareSettings | null>(null);
  const [shareDraft, setShareDraft] = useState<(ChatShareDraft & { chatId: string }) | null>(null);
  const [excludedDraftNotes, setExcludedDraftNotes] = useState<string[]>([]);
  const [shareBusy, setShareBusy] = useState(false);
  const [shareError, setShareError] = useState("");
  const [sharePanelTab, setSharePanelTab] = useState<"link" | "content">("link");

  const bottomRef = useRef<HTMLDivElement>(null);
  const messagesScrollRef = useRef<HTMLDivElement>(null);
  const quoteHighlightCleanup = useRef<(() => void) | null>(null);
  const forkInFlight = useRef(false);
  const forkTriggerRef = useRef<HTMLButtonElement | null>(null);
  const [forkTarget, setForkTarget] = useState<{ chatId: string; messageId: string } | null>(null);
  const [forking, setForking] = useState(false);
  const [forkError, setForkError] = useState("");
  const [forkAttachmentLimit, setForkAttachmentLimit] = useState(false);
  const sideQuestionRequest = useRef<{ chatId: string; question: string; requestId: string; pending: boolean } | null>(null);
  const stickToBottomRef = useRef(true);
  const programmaticScrollRef = useRef(false);
  const programmaticUntilRef = useRef(0);
  const userDetachedFromBottomRef = useRef(false);
  const expandFromBottomRef = useRef(0);
  const transcriptWasPinnedRef = useRef(true);
  const userScrollInputRef = useRef(false);
  const userScrollInputTimerRef = useRef<number | null>(null);
  const lastMessageScrollTopRef = useRef(0);
  const enteringChatRef = useRef(false);
  const runtimeRef = useRef<Map<string, ChatRuntime>>(new Map());
  const chatSyncConnectedRef = useRef(false);
  const chatSyncRefreshTimerRef = useRef<number | null>(null);
  const pendingChatSyncRef = useRef<Map<string, "created" | "updated" | "deleted">>(new Map());
  const openBrowserTabRef = useRef<(url?: string) => void>(() => {});
  const navigateBrowserRef = useRef<(url: string) => void>(() => {});
  const notifyAttentionRef = useRef<(chatId: string, questionId: string, body: string) => void>(() => {});
  const selectModeRef = useRef<(modeId: string) => Promise<void>>(async () => {});
  const applyServerQueuedMessagesRef = useRef<(chatId: string, messages: PersistedQueuedMessage[], removedIds?: string[]) => void>(() => {});
  const queueDrainRef = useRef(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const composerContainerRef = useRef<HTMLDivElement>(null);
  const modelSearchRef = useRef<HTMLInputElement>(null);
  const editTextareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const activeChatIdRef = useRef<string | null>(null);
  const activeBrowserTabIdRef = useRef("browser-1");
  const chatCacheRef = useRef<Map<string, ChatSnapshot>>(
    new BoundedChatSnapshotCache(() => activeChatIdRef.current ? [activeChatIdRef.current] : []),
  );
  const chatPrefetchInFlightRef = useRef<Set<string>>(new Set());
  const loadedChatIdsRef = useRef<Set<string>>(new Set());
  const serverSnapshotVersionRef = useRef<Map<string, string>>(new Map());
  const chatRefreshQueueRef = useRef(createChatRefreshQueue());
  const chatRefreshEtagRef = useRef(new Map<string,string>());
  const liveModelSnapshotRef = useRef(0);
  const pendingFilesRef = useRef<PendingFile[]>([]);
  const notifiedQuestionRef = useRef<string | null>(null);
  const pendingQuestionIdRef = useRef<string | null>(null);
  const draftInputRef = useRef("");
  const draftInputLoadedRef = useRef(false);
  const newChatDraftRef = useRef({ draftInput: "", draftReferences: [] as ReferenceItem[] });
  const saveNewChatDraft = useCallback((draftInput: string, references: ReferenceItem[]) => {
    if (!authedRef.current) return;
    const draft = { draftInput, draftReferences: normalizeComposerDraftReferences(references) };
    newChatDraftRef.current = draft;
    void fetch("/api/preferences", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(draft),
    });
  }, []);
  const notifiedPlanRef = useRef<Set<string>>(new Set());
  const swipeRef = useRef<{ x: number; y: number; ignored: boolean } | null>(null);
  const chatModelSettingsRef = useRef<ReturnType<typeof createChatModelSettingsQueue> | null>(null);
  if (!chatModelSettingsRef.current) chatModelSettingsRef.current = createChatModelSettingsQueue(async (chatId, selection, signal) => {
    if (selection.modelChainId !== undefined) {
      const response = await fetch(`/api/chats/${chatId}/model-chain`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chainId: selection.modelChainId, modelId: selection.modelId, modelParams: selection.modelParams }), signal });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Could not select model chain.");
      notifyModelChainsChanged();
      return data.selection;
    }
    const response = await fetch(`/api/chats/${chatId}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(selection), signal,
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Could not save chat model settings.");
    return { modelId: data.chat?.modelId, modelParams: data.chat?.modelParams };
  });
  const modelSelectionRequestRef = useRef<{
    version: number;
    chatId: string | null;
    chatVersion: number;
    pending: boolean;
    confirmed: { modelId: string; modelParams: ModelParamSelection[] };
  } | null>(null);
  const chatLoadRequestRef = useRef(0);
  const chatLoadAbortRef = useRef<AbortController | null>(null);
  const recoveryFingerprintRef = useRef<Map<string, string>>(new Map());
  const seenChatUpdatedAtRef = useRef<Map<string, string>>(new Map());
  const chatListInitializedRef = useRef(false);
  const workspaceSaveTimersRef = useRef<Map<string, number>>(new Map());
  const workspaceDraftChangesRef = useRef<Map<string, WorkspaceDraftPatch>>(new Map());
  const [workspaceSpellcheck,setWorkspaceSpellcheck]=useNotesSpellcheck(status?.userId);
  const [documentConversion,setDocumentConversion]=useState<{source:ConversionSource;target:DocumentKind}|null>(null);
  function chooseWorkspaceConversion(workspace:WorkspaceItem,target:DocumentKind){
    if(!activeChatId)return;
    setDocumentConversion({source:{kind:workspace.type,id:workspace.id,chatId:activeChatId,version:workspace.version||1,title:workspace.name,content:workspace.content},target});
  }
  const workspaceListSaveTimerRef = useRef<number | null>(null);
  const stateRef = useRef({
    chatId: activeChatId,
    incognito,
    queueChatId: queuedState.chatId,
    loadingChatId,
    messages,
    chatTitle,
    agentId,
    modelId,
    defaultModelId,
    defaultModelParams,
    modelParams,
    modeId,
    queuedMessages,
    workspaces,
    browserTabs,
    activeBrowserTabId,
    remoteTerminalCwd,
    remoteFileCwd,
    terminalTabs,
    activeTerminalTabId,
    workspaceTab,
    activeWorkspaceId,
    workspaceOpen,
    workspaceWidth,
    messageOffset,
    hasEarlierMessages,
    input,
  });

  const markChatRunning = useCallback((id: string, runtime: ChatRuntime) => {
    runtimeRef.current.set(id, runtime);
    setRunningChatIds((current) => current.includes(id) ? current : [...current, id]);
  }, []);

  const clearChatRunning = useCallback((id: string) => {
    runtimeRef.current.delete(id);
    setRunningChatIds((current) => current.filter((chatId) => chatId !== id));
  }, []);

  const acceptServerSnapshot = useCallback((id: string, updatedAt?: string, skipUnchanged = false) => {
    if (!updatedAt) return true;
    const previous = serverSnapshotVersionRef.current.get(id);
    if (!shouldApplySnapshotVersion(previous, updatedAt, skipUnchanged)) return false;
    serverSnapshotVersionRef.current.set(id, updatedAt);
    return true;
  }, []);

  useEffect(() => {
    pendingFilesRef.current = pendingFiles;
  }, [pendingFiles]);

  useEffect(() => {
    setSlashMenu(null);
    slashDismissedRef.current = null;
  }, [activeChatId, draftProjectId, routeChatId]);

  useEffect(() => {
    if (!slashMenu) return;
    const dismiss = (event: PointerEvent) => {
      if (!(event.target instanceof Node) || composerFormRef.current?.contains(event.target)) return;
      slashDismissedRef.current = slashTriggerIdentity(slashMenu.trigger);
      setSlashMenu(null);
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [slashMenu]);

  useEffect(() => {
    localStorage.setItem(SIDEBAR_WIDTH_STORAGE_KEY, String(sidebarWidth));
  }, [sidebarWidth]);

  useEffect(() => {
    localStorage.setItem(WORKSPACE_WIDTH_STORAGE_KEY, String(workspaceWidth));
    setWorkspaceWidthInput(String(workspaceWidth));
  }, [workspaceWidth]);

  useEffect(() => {
    try {
      const soundSaved = localStorage.getItem(SOUND_CUES_STORAGE_KEY) === "true";
      setSoundCuesEnabled(soundSaved);
      setFinishSound(loadFinishSound());
    } catch {
      setSoundCuesEnabled(false);
      setFinishSound(null);
    } finally {
      setNotificationsReady(true);
    }
  }, []);

  useEffect(() => {
    setUnreadChatIds(loadUnreadChatIds());
  }, []);

  const markUnread = useCallback((id: string) => {
    setUnreadChatIds((current) => {
      if (current.includes(id)) return current;
      const next = [...current, id];
      saveUnreadChatIds(next);
      return next;
    });
  }, []);

  const clearUnread = useCallback((id: string, revision = renderedActivityRef.current.get(id)) => {
    if (document.hidden || activeChatIdRef.current !== id || revision === undefined) return;
    if ((acknowledgedActivityRef.current.get(id) ?? -1) >= revision) return;
    acknowledgedActivityRef.current.set(id, revision);
    setUnreadChatIds(current => {
      if ((latestActivityRef.current.get(id) ?? 0) > revision) return current;
      const next = current.filter(chatId => chatId !== id);
      saveUnreadChatIds(next);
      return next;
    });
    setChats(current => current.map(chat => chat.id === id && (chat.activityRevision ?? 0) <= revision
      ? { ...chat, unread: false, readRevision: revision, badge: undefined } : chat));
    void fetch(`/api/chats/${id}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ readRevision: revision, badge: null }),
    }).then(response => {
      if (!response.ok && acknowledgedActivityRef.current.get(id) === revision) acknowledgedActivityRef.current.delete(id);
    }).catch(() => { if (acknowledgedActivityRef.current.get(id) === revision) acknowledgedActivityRef.current.delete(id); });
  }, [setChats]);

  // A snapshot is acknowledged only after its messages have rendered in a visible chat.
  useEffect(() => { if (activeChatId) clearUnread(activeChatId); }, [activeChatId, messages, clearUnread]);

  useEffect(() => {
    const handleVisibilityChange = () => {
      setDocumentVisible(!document.hidden);
      if (!document.hidden && activeChatIdRef.current) {
        clearUnread(activeChatIdRef.current);
      }
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);
    handleVisibilityChange();
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [activeChatId, clearUnread]);

  useEffect(() => {
    if (!notificationsReady) return;
    try {
      localStorage.setItem(SOUND_CUES_STORAGE_KEY, String(soundCuesEnabled));
    } catch {
      // localStorage may be unavailable in private browsing contexts.
    }
  }, [soundCuesEnabled, notificationsReady]);

  useEffect(() => {
    return () => {
      for (const p of [...pendingByChatRef.current.values()].flat()) {
        if (p.previewUrl) URL.revokeObjectURL(p.previewUrl);
      }
    };
  }, []);

  useEffect(() => {
    activeBrowserTabIdRef.current = activeBrowserTabId;
    browserUrlRef.current = browserUrl;
    browserLoadingRef.current = browserLoading;
    browserHasFrameRef.current = browserHasFrame;
  }, [activeBrowserTabId, activeChatId, browserHasFrame, browserLoading, browserUrl]);

  useEffect(() => {
    if (!editingMessageId) return;
    const frame = requestAnimationFrame(() => {
      editTextareaRef.current?.focus();
      editTextareaRef.current?.select();
    });
    return () => cancelAnimationFrame(frame);
  }, [editingMessageId]);

  useEffect(() => {
    const handleSelectionChange = () => {
      const selection = window.getSelection();
      const node = selection?.anchorNode;
      const hasSelection = Boolean(
        selection &&
          !selection.isCollapsed &&
          selection.toString().trim() &&
          node &&
          messagesScrollRef.current?.contains(node),
      );
      if (hasSelection && swipeRef.current) {
        swipeRef.current.ignored = true;
      }
      if (!hasSelection) setSelectionAction(null);
    };

    document.addEventListener("selectionchange", handleSelectionChange);
    return () => {
      document.removeEventListener("selectionchange", handleSelectionChange);
    };
  }, []);

  useEffect(() => {
    stateRef.current = {
      chatId: activeChatId,
      incognito,
      queueChatId: queuedState.chatId,
      loadingChatId,
      messages,
      chatTitle,
      agentId,
      modelId,
      defaultModelId,
      defaultModelParams,
      modelParams,
      modeId,
      queuedMessages,
      workspaces,
      browserTabs,
      activeBrowserTabId,
      remoteTerminalCwd,
      remoteFileCwd,
      terminalTabs,
      activeTerminalTabId,
      workspaceTab,
      activeWorkspaceId,
      workspaceOpen,
      workspaceWidth,
      messageOffset,
      hasEarlierMessages,
      input,
    };
  }, [
    activeChatId,
    incognito,
    queuedState.chatId,
    loadingChatId,
    messages,
    chatTitle,
    agentId,
    modelId,
    defaultModelId,
    defaultModelParams,
    modelParams,
    modeId,
    queuedMessages,
    workspaces,
    browserTabs,
    activeBrowserTabId,
    remoteTerminalCwd,
    remoteFileCwd,
    terminalTabs,
    activeTerminalTabId,
    workspaceTab,
    activeWorkspaceId,
    workspaceOpen,
    workspaceWidth,
    messageOffset,
    hasEarlierMessages,
    input,
  ]);

  useEffect(() => {
    if (!activeChatId || activeChatIncognito) return;
    const browserContext = normalizeBrowserContext(
      {
        tabs: browserTabs,
        activeTabId: activeBrowserTabId,
        sessionKey: activeChatId,
        updatedAt: new Date().toISOString(),
      },
      activeChatId,
    );
    const timer = window.setTimeout(() => {
      void fetch(`/api/chats/${activeChatId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ browserContext }),
      });
    }, 250);
    return () => window.clearTimeout(timer);
  }, [activeChatId, activeChatIncognito, activeBrowserTabId, browserTabs]);

  useEffect(() => {
    if (!activeChatId || activeChatIncognito) return;
    const persistComposer = shouldPersistComposerSession({
      chatId: activeChatId,
      persistChatId: composerPersistChatRef.current,
      incognito: activeChatIncognito,
    });
    const nowIso = new Date().toISOString();
    browserUrlUpdatedAtRef.current = nowIso;
    const timer = window.setTimeout(() => {
      if (activeChatIdRef.current !== activeChatId) return;
      void fetch(`/api/chats/${activeChatId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionState: {
            ...(persistComposer
              ? {
                  input: stateRef.current.input,
                  draftReferences: normalizeComposerDraftReferences(referencesRef.current),
                  inputUpdatedAt: inputUpdatedAtRef.current || undefined,
                }
              : {}),
            browserUrl,
            browserUrlUpdatedAt: browserUrlUpdatedAtRef.current || undefined,
            extraFields: {
              questionDraftId: pendingQuestion?.questionId,
              questionCustom,
              questionAnswers,
              questionCustomActive,
            },
            terminalCwd: remoteTerminalCwd,
            fileCwd: remoteFileCwd,
            terminalTabs,
            activeTerminalTabId: activeTerminalTabId || undefined,
            workspaceTab,
            activeWorkspaceId,
            workspaceOpen,
            workspaceWidth,
          },
        }),
      });
    // Session state is best-effort autosave. Keep typing from rewriting the
    // complete denormalized chat record on every short pause.
    }, 400);
    return () => window.clearTimeout(timer);
  }, [
    activeChatId,
    activeChatIncognito,
    remoteTerminalCwd,
    remoteFileCwd,
    terminalTabs,
    activeTerminalTabId,
    workspaceTab,
    activeWorkspaceId,
    workspaceOpen,
    workspaceWidth,
    input,
    references,
    browserUrl,
    questionCustom,
    questionAnswers,
    questionCustomActive,
    pendingQuestion?.questionId,
  ]);

  useEffect(() => {
    if (!activeChatId || activeChatIncognito) return;
    let disposed = false;
    let controller: AbortController | null = null;

    const saveRecoveryState = async () => {
      if (disposed || activeChatIdRef.current !== activeChatId) return;
      const state = stateRef.current;
      const runActive = runtimeRef.current.has(activeChatId);
      const runStatus = runActive
        ? pendingQuestionIdRef.current ? "waiting_for_user" : "running"
        : "idle";
      const terminals = state.terminalTabs.map((tab) => ({
        id: tab.id,
        sessionId: tab.sessionId,
        cwd: tab.cwd,
        reachable: Boolean(tab.sessionId),
      }));
      const fingerprint = JSON.stringify({
        input: state.input,
        workspaceTab: state.workspaceTab,
        activeWorkspaceId: state.activeWorkspaceId,
        workspaceOpen: state.workspaceOpen,
        workspaceWidth: state.workspaceWidth,
        browserTabs: state.browserTabs,
        activeBrowserTabId: state.activeBrowserTabId,
        terminals,
        activeTerminalTabId: state.activeTerminalTabId,
        runStatus,
      });
      if (recoveryFingerprintRef.current.get(activeChatId) === fingerprint) return;

      controller?.abort();
      controller = new AbortController();
      try {
        const response = await fetch("/api/recovery", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chatId: activeChatId,
            checkpoint: "periodic",
            runStatus,
            sessionState: {
              input: state.input,
              workspaceTab: state.workspaceTab,
              activeWorkspaceId: state.activeWorkspaceId,
              workspaceOpen: state.workspaceOpen,
              workspaceWidth: state.workspaceWidth,
              terminalTabs: state.terminalTabs,
              activeTerminalTabId: state.activeTerminalTabId,
            },
            browser: {
              tabs: state.browserTabs.map((tab) => ({ id: tab.id, title: tab.title, url: tab.url })),
              activeTabId: state.activeBrowserTabId,
              reachable: true,
            },
            terminals,
            notesView: {
              x: 0,
              y: 0,
              zoom: 1,
              selectedNoteId: null,
            },
            resumeMarker: runActive
              ? { safe: false, reason: "Run was active at the last checkpoint." }
              : { safe: true },
          }),
          signal: controller.signal,
        });
        if (response.status === 404) return;
        if (response.status === 503) return;
        if (!response.ok) throw new Error("Could not save the session recovery state.");
        recoveryFingerprintRef.current.set(activeChatId, fingerprint);
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return;
        // Periodic checkpoints are best-effort; retry quietly on the next interval.
      }
    };

    const timer = window.setInterval(() => void saveRecoveryState(), 15_000);
    return () => {
      disposed = true;
      window.clearInterval(timer);
      controller?.abort();
    };
  }, [activeChatId, activeChatIncognito]);

  useEffect(() => {
    if (!activeChatId || activeChatIncognito) {
      setRecoveryStatus(null);
      setRecoveryJobId(null);
      setRecoveryCanResume(false);
      return;
    }
    let disposed = false;
    void fetch(`/api/recovery?chatId=${encodeURIComponent(activeChatId)}`, { cache: "no-store" })
      .then((response) => {
        if (!response.ok) throw new Error("Could not load the session recovery state.");
        return response.json();
      })
      .then((body: { snapshot?: { availability?: "available" | "restored" | "needs_attention" | "not_available"; runStatus?: string; resumeMarker?: { jobId?: string; safe?: boolean } } | null } | null) => {
        if (disposed) return;
        const snapshot = body?.snapshot;
        if (!snapshot || snapshot.availability !== "needs_attention") {
          setRecoveryStatus(null);
          setRecoveryJobId(null);
          setRecoveryCanResume(false);
          return;
        }
        setRecoveryStatus("needs_attention");
        setRecoveryJobId(snapshot.resumeMarker?.jobId || null);
        setRecoveryCanResume(snapshot.resumeMarker?.safe === true);
      })
      .catch(() => {
        if (!disposed) {
          setRecoveryStatus(null);
        }
      });
    return () => {
      disposed = true;
    };
  }, [activeChatId, activeChatIncognito, busy]);

  const persistActiveSnapshot = useCallback(() => {
    const id = activeChatIdRef.current;
    if (!id || activeChatIncognito) return;
    const s = stateRef.current;
    if (s.chatId !== id || s.queueChatId !== id || s.loadingChatId) return;
    const draftReferences = normalizeComposerDraftReferences(referencesRef.current);
    const cachedMessages = s.messages.slice(-CHAT_MESSAGE_PRELOAD_MAX).map((m) => ({
      ...m,
      streaming: false,
      thinkingDone: m.thinking ? true : m.thinkingDone,
    }));
    chatCacheRef.current.set(id, {
      messages: cachedMessages,
      chatTitle: s.chatTitle,
      incognito: false,
      agentId: s.agentId,
      modelId: s.modelId,
      modelParams: s.modelParams,
      removedQueuedMessageIds: [...removedIdsFor(id)],
      queuedMessages: s.queuedMessages.map(({ id, text, referenceText, references, storedAttachments, uploadIds }) => ({
        id,
        text,
        ...(referenceText ? { referenceText } : {}),
        ...(references?.length ? { references } : {}),
          ...(storedAttachments?.length ? { attachments: storedAttachments } : {}),
          ...(uploadIds?.length ? { uploadIds } : {}),
      })),
      workspaces: s.workspaces,
      browserContext: normalizeBrowserContext(
        {
          tabs: s.browserTabs,
          activeTabId: s.activeBrowserTabId,
          sessionKey: id,
          updatedAt: new Date().toISOString(),
        },
        id,
      ),
      sessionState: {
        input: s.input,
        draftReferences,
        inputUpdatedAt: inputUpdatedAtRef.current || undefined,
        terminalCwd: s.remoteTerminalCwd,
        fileCwd: s.remoteFileCwd,
        terminalTabs: s.terminalTabs,
        activeTerminalTabId: s.activeTerminalTabId || undefined,
        workspaceTab: s.workspaceTab,
        activeWorkspaceId: s.activeWorkspaceId,
        workspaceOpen: s.workspaceOpen,
        workspaceWidth: s.workspaceWidth,
        modeId: s.modeId,
      },
      messageOffset: 0,
      hasEarlierMessages: s.hasEarlierMessages || s.messages.length > cachedMessages.length,
    });
    void fetch(`/api/chats/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        queuedMessages: s.queuedMessages.map(({ id: messageId, text, referenceText, references, storedAttachments, uploadIds }) => ({
          id: messageId,
          text,
          ...(referenceText ? { referenceText } : {}),
          ...(references?.length ? { references } : {}),
          ...(storedAttachments?.length ? { attachments: storedAttachments } : {}),
          ...(uploadIds?.length ? { uploadIds } : {}),
        })),
        browserContext: {
          tabs: s.browserTabs,
          activeTabId: s.activeBrowserTabId,
          sessionKey: id,
          updatedAt: new Date().toISOString(),
        },
        sessionState: {
          ...(composerPersistChatRef.current === id
            ? {
                input: s.input,
                draftReferences,
                inputUpdatedAt: inputUpdatedAtRef.current || undefined,
              }
            : {}),
          terminalCwd: s.remoteTerminalCwd,
          fileCwd: s.remoteFileCwd,
          terminalTabs: s.terminalTabs,
          activeTerminalTabId: s.activeTerminalTabId || undefined,
          workspaceTab: s.workspaceTab,
          activeWorkspaceId: s.activeWorkspaceId,
          workspaceOpen: s.workspaceOpen,
          workspaceWidth: s.workspaceWidth,
          modeId: s.modeId,
        },
      }),
    });
  }, [activeChatIncognito]);

  const navigateChat = useCallback(
    (id: string | null, replace = false) => {
      const href = chatHref(id);
      // Chat/view switches only change the query string. Using the native
      // History API keeps this an instant SPA state change instead of asking
      // the App Router to perform a navigation that can race local chat state.
      if (replace) window.history.replaceState(null, "", href);
      else window.history.pushState(null, "", href);
    },
    [],
  );

  const resetVoiceComposer = useCallback(() => {
    setVoiceRecording(false);
    setVoiceState("idle");
    setVoiceLiveTranscript("");
    paintVoiceWaveform(voiceWaveformRef.current, 0);
    setVoiceCancelSignal((current) => current + 1);
  }, []);

  useEffect(() => {
    if (!voiceRecording && voiceState === "idle") return;
    resetVoiceComposer();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- drop a stale waveform after view/chat changes
  }, [activeChatId, automationsOpen, notesOpen, calendarOpen]);

  const liveMessageMotion = useLiveMessageMotion(activeChatId, messages, Boolean(loadingChatId));
  const isDraft = !activeChatId;
  const isEmpty = messages.length === 0;
  const activeChatIsRunning = Boolean(
    activeChatId &&
      (runningChatIds.includes(activeChatId) ||
        chats.some(
          (chat) =>
            chat.id === activeChatId &&
            (chat.runStatus === "running" || chat.runStatus === "waiting_input" || chat.runStatus === "waiting_for_user"),
        )),
  );
  const hasCurrentAttention =
    Boolean(activeChatId) &&
    (Boolean(pendingQuestion) || attentionChatIds.includes(activeChatId ?? ""));
  const activeWorkspace =
    (workspaceTab === "plan" || workspaceTab === "canvas"
      ? workspaces.find((item) => item.id === activeWorkspaceId && item.type === workspaceTab) ??
        workspaces.find((item) => item.type === workspaceTab)
      : workspaces.find((item) => item.id === activeWorkspaceId)) ?? null;
  const toolOutputs = useMemo(() => messages.flatMap((message) =>
    (message.parts ?? partsFromFlat(message))
      .filter((part): part is ToolMsgPart => part.type === "tool")
      .filter((part) => part.kind === "shell" || part.kind === "read" || part.kind === "edit"),
  ), [messages]);
  const latestAssistantMessage = useMemo(() => [...messages].reverse().find((message) => message.role === "assistant"), [messages]);
  const composerEditedMessage = useMemo(() => {
    const id = activeEditedFilesMessageId(messages, { running: activeChatIsRunning, loading: Boolean(loadingChatId) });
    return id ? messages.find(message => message.id === id) : undefined;
  }, [messages, activeChatIsRunning, loadingChatId]);
  const composerEditedFiles = useMemo(() => composerEditedMessage ? editedFilesForMessage(composerEditedMessage) : [], [composerEditedMessage]);
  const subagentOutputs = useMemo(() => dedupeChatBarSubagents(
    messages.flatMap((message) =>
      (message.parts ?? partsFromFlat(message))
        .filter((part): part is ToolMsgPart => part.type === "tool")
        .filter((part) => isChatBarSubagent(part))
        .map((part) => ({
          ...part,
          sourceMessageCreatedAt: message.createdAt,
          sourceMessageIsLatestAssistant: message.id === latestAssistantMessage?.id,
        })),
    ),
  ), [messages, latestAssistantMessage?.id]);
  const isStaleHistoricalSubagent = (tool: Pick<ToolPart, "sourceMessageCreatedAt" | "sourceMessageIsLatestAssistant">) => {
    const createdAt = Date.parse(tool.sourceMessageCreatedAt || "");
    return !tool.sourceMessageIsLatestAssistant && Number.isFinite(createdAt) && Date.now() - createdAt > 15 * 60_000;
  };
  const isLiveTool = (tool: Pick<ToolPart, "status" | "result" | "sourceMessageCreatedAt" | "sourceMessageIsLatestAssistant">) =>
    isToolRunning(tool.status) && tool.result === undefined && !isStaleHistoricalSubagent(tool);
  const runningSubagents = subagentOutputs.filter((tool) =>
    isBarSubagentLive(tool, childRunByChatId[tool.subagent?.chatId || ""], isToolRunning),
  );
  const latestAssistantPreparingTool = useMemo(() => latestPreparingTool(
    (latestAssistantMessage?.parts ?? (latestAssistantMessage ? partsFromFlat(latestAssistantMessage) : []))
      .filter((part): part is ToolMsgPart => part.type === "tool"),
  ), [latestAssistantMessage]);
  const latestAssistantHasRunningTool = Boolean(
    latestAssistantMessage &&
      (latestAssistantMessage.parts ?? partsFromFlat(latestAssistantMessage))
        .some((part) => part.type === "tool" && isLiveTool(part)),
  );
  const chatBarSubagents = subagentOutputs.filter((tool) => {
    if (isBarSubagentLive(tool, childRunByChatId[tool.subagent?.chatId || ""], isToolRunning)) return true;
    const status = String(tool.status || "").toLowerCase();
    return status === "completed" || status === "complete" || status === "success" || status === "failed" || status === "error" || status === "cancelled";
  });
  const selectedSubagent = activeSubagent
    ? subagentOutputs.find((tool) => tool.id === activeSubagent.id) ?? activeSubagent
    : null;
  const childChatIds = [...new Set(subagentOutputs.map((tool) => tool.subagent?.chatId).filter((id): id is string => Boolean(id)))].join(",");

  useEffect(() => {
    const ids = childChatIds ? childChatIds.split(",") : [];
    if (!ids.length) return;
    const controller=new AbortController();
    let cancelled = false;
    let timer: number | undefined;
    const poll = async () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") {
        timer = window.setTimeout(() => void poll(), 2000);
        return;
      }
      const updates: Record<string, string> = {};
      try{
        for(let start=0;start<ids.length;start+=50){
          const batch=ids.slice(start,start+50);
          const response=await fetch("/api/chats/status?ids="+encodeURIComponent(batch.join(",")),{cache:"no-store",signal:controller.signal});
          if(!response.ok)throw new Error("Subagent status unavailable");
          const data=await response.json() as {statuses?:Record<string,string>};
          Object.assign(updates,data.statuses);
        }
      }catch{
        if(!cancelled)timer=window.setTimeout(()=>void poll(),5000);
        return;
      }
      if (cancelled) return;
      if (Object.keys(updates).length) {
        setChildRunByChatId((current) => ({ ...current, ...updates }));
      }
      const live = ids.some((id) => isChildRunLive(updates[id]));
      if (live || ids.some((id) => !updates[id])) {
        timer = window.setTimeout(() => void poll(), 2000);
      }
    };
    void poll();
    return () => {
      cancelled = true;
      controller.abort();
      if (timer) window.clearTimeout(timer);
    };
  }, [childChatIds]);

  function handleTouchStart(event: React.TouchEvent<HTMLDivElement>) {
    if (event.touches.length !== 1) {
      swipeRef.current = null;
      return;
    }
    const target = event.target instanceof Element ? event.target : null;
    const selection = window.getSelection();
    const hasSelectedText = Boolean(selection && !selection.isCollapsed && selection.toString().trim());
    const ignored = Boolean(
      hasSelectedText ||
        ignoresNavigationSwipe(target, event.currentTarget),
    );
    const touch = event.touches[0];
    swipeRef.current = { x: touch.clientX, y: touch.clientY, ignored };
  }

  function handleTouchMove(event: React.TouchEvent<HTMLDivElement>) {
    const start = swipeRef.current;
    if (!start) return;
    if (event.touches.length !== 1) { start.ignored = true; return; }
    const touch = event.touches[0];
    const dx = Math.abs(touch.clientX - start.x), dy = Math.abs(touch.clientY - start.y);
    if (dy > 12 && dy > dx) start.ignored = true;
  }

  function handleTouchEnd(event: React.TouchEvent<HTMLDivElement>) {
    const start = swipeRef.current;
    swipeRef.current = null;
    if (!start || start.ignored || typeof window === "undefined" || window.innerWidth >= 768) return;
    const selection = window.getSelection();
    if (selection && !selection.isCollapsed && selection.toString().trim()) return;
    const touch = event.changedTouches[0];
    const deltaX = touch.clientX - start.x;
    const deltaY = touch.clientY - start.y;
    if (Math.abs(deltaX) < 64 || Math.abs(deltaX) < Math.abs(deltaY) * 1.35) return;

    if (mobileNavOpen) {
      if (deltaX < 0) setMobileNavOpen(false);
      return;
    }

    if (deltaX > 0) {
      if (workspaceOpen) {
        setWorkspaceOpen(false);
      } else {
        setMobileNavOpen(true);
      }
      return;
    }
    setMobileNavOpen(false);
    setActiveWorkspaceId((current) => current ?? workspaces[0]?.id ?? null);
    setWorkspaceOpen(true);
  }

  useEffect(() => {
    const openSubagent = (event: Event) => {
      const rawReference = (event as CustomEvent<string>).detail?.trim();
      if (!rawReference) return;
      let reference = rawReference;
      try {
        reference = decodeURIComponent(rawReference);
      } catch {
        // Keep the raw reference when it is not URI encoded.
      }
      const target = subagentOutputs.find((tool) =>
        tool.id === reference ||
        tool.subagent?.agentId === reference ||
        tool.subagent?.title?.trim().toLocaleLowerCase() === reference.toLocaleLowerCase(),
      );
      if (target) {
        setMobileNavOpen(false);
        setActiveSubagent({ ...target });
      }
      else toast.info("Referenced subagent is not available in this chat");
    };
    window.addEventListener("ai-chat:open-subagent", openSubagent);
    return () => window.removeEventListener("ai-chat:open-subagent", openSubagent);
  }, [subagentOutputs]);

  function markBrowserFrameVisible() {
    setBrowserSessionStatus(null);
    if (!browserHasFrameRef.current) {
      browserHasFrameRef.current = true;
      setBrowserHasFrame(true);
    }
    if (browserLoadingRef.current) {
      browserLoadingRef.current = false;
      setBrowserLoading(false);
    }
  }

  function beginBrowserLoading() {
    browserLoadingRef.current = true;
    setBrowserLoading(true);
    setBrowserError("");
  }

  function clearBrowserFrame() {
    browserFrameUpdatedAtRef.current = null;
    if (browserHasFrameRef.current) {
      browserHasFrameRef.current = false;
      setBrowserHasFrame(false);
    }
  }

  function sendBrowserStreamAction(action: string, extra: Record<string, unknown> = {}) {
    if (loadingChatId || !activeChatId) return false;
    const socket = browserSocketRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) return false;
    socket.send(JSON.stringify({ type: "action", action, tabId: activeBrowserTabId, ...extra }));
    return true;
  }

  function showBrowserScreenshot(source: string) {
    browserFramePresenterRef.current?.push(source);
  }

  async function performBrowserAction(action: string, extra: Record<string, unknown> = {}) {
    const chatId = activeChatId;
    const tabId = activeBrowserTabId;
    if (!chatId || loadingChatId) return null;
    const navigationVersion = browserNavigationVersionRef.current;
    setBrowserLoading(true);
    setBrowserError("");
    try {
      const response = await fetch("/api/browser", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId, action, tabId, ...extra }),
      });
      const data = await readJsonResponse<{ error?: string; screenshot?: string; url?: string; tabId?: string; tabs?: BrowserTab[]; viewport?: { width: number; height: number } }>(response);
      if (!response.ok) throw new Error(data.error || "Browser action failed");
      if (activeChatIdRef.current !== chatId) return null;
      if (data.tabId) setBrowserSessionStatus(null);
      if (data.screenshot) showBrowserScreenshot(`data:image/jpeg;base64,${data.screenshot}`);
      if (data.tabs) setBrowserTabs(data.tabs);
      if (data.tabId) setActiveBrowserTabId(data.tabId);
      if (data.viewport) {
        setBrowserViewport(data.viewport);
        setBrowserWidthInput(String(data.viewport.width));
        setBrowserHeightInput(String(data.viewport.height));
      }
      if (typeof data.url === "string") {
        const syncedUrl = data.url === "about:blank" ? "" : data.url;
        setBrowserUrl(syncedUrl);
        if (action === "navigate") {
          browserInputDirtyRef.current = false;
          setBrowserInput(syncedUrl);
        } else if (!browserInputDirtyRef.current && navigationVersion === browserNavigationVersionRef.current) {
          setBrowserInput(syncedUrl);
        }
      }
      return data;
    } catch (error) {
      setBrowserError(error instanceof Error ? error.message : "Browser action failed");
      return null;
    } finally {
      setBrowserLoading(false);
    }
  }

  async function uploadFilesToBrowser(files: FileList, event?: DragEvent) {
    if (!activeChatId || browserFileUploading) return;
    let point: { x: number; y: number } | undefined;
    if (event) {
      const rect = browserScreenshotRef.current?.getBoundingClientRect();
      if (!rect || rect.width <= 0 || rect.height <= 0 || event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) {
        toast.error("Drop files onto an upload area inside the browser page."); return;
      }
      point = { x: (event.clientX - rect.left) / rect.width * browserViewport.width,
        y: (event.clientY - rect.top) / rect.height * browserViewport.height };
    }
    const incoming = Array.from(files);
    if (!incoming.length || incoming.length > MAX_ATTACHMENTS || incoming.some(file => !file.size)) {
      toast.error("Choose up to 10 non-empty files."); return;
    }
    setBrowserFileUploading(true);
    try {
      // Capture this chat, tab and drop location before any background upload waits.
      const tasks = incoming.map(file => startUpload(file, { label: "Browser · " + (browserTabs.find(tab => tab.id === activeBrowserTabId)?.title || "Page") }));
      const uploaded = await Promise.all(tasks.map(waitForUpload));
      const result = await performBrowserAction(point ? "drop_files" : "upload_files", {
        uploadIds: uploaded.map(file => file.id), url: browserUrl || "about:blank", ...(point || {}),
      });
      if (result) toast.success("Files delivered to the browser page");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Browser upload failed");
    } finally { setBrowserFileUploading(false); }
  }

  const browserNeedsInstall = /playwright chromium is not installed|executable doesn't exist|install browser/i.test(browserError);

  async function installBrowser() {
    if (browserInstalling) return;
    setBrowserInstalling(true);
    setBrowserError("");
    try {
      const response = await fetch("/api/browser/install", { method: "POST" });
      const data = await readJsonResponse<{ error?: string }>(response);
      if (!response.ok) throw new Error(data.error || "Browser installation failed");
      await performBrowserAction("screenshot");
    } catch (error) {
      setBrowserError(error instanceof Error ? error.message : "Browser installation failed");
    } finally {
      setBrowserInstalling(false);
    }
  }

  function navigateBrowser(url: string) {
    const rawUrl = url.trim();
    if (!rawUrl) return;
    const explicitScheme = /^[a-z][a-z\d+.-]*:\/\//i.test(rawUrl);
    const looksLikeHost = /^(localhost|(?:\d{1,3}\.){3}\d{1,3}|[^\s]+\.[^\s]+)(?::\d+)?(?:[/?#].*)?$/i.test(rawUrl);
    const nextUrl = explicitScheme
      ? rawUrl
      : looksLikeHost
        ? `${/^(localhost|(?:\d{1,3}\.){3}\d{1,3})(?::|\/|$)/i.test(rawUrl) ? "http" : "https"}://${rawUrl}`
        : `https://www.google.com/search?q=${encodeURIComponent(rawUrl)}`;
    browserInputDirtyRef.current = false;
    browserNavigationVersionRef.current += 1;
    beginBrowserLoading();
    if (!sendBrowserStreamAction("navigate", { url: nextUrl })) {
      void performBrowserAction("navigate", { url: nextUrl });
    }
  }
  navigateBrowserRef.current = navigateBrowser;

  function resizeBrowser() {
    const width = Math.max(320, Math.min(2560, Number(browserWidthInput) || 1280));
    const height = Math.max(240, Math.min(1600, Number(browserHeightInput) || 800));
    setBrowserWidthInput(String(width));
    setBrowserHeightInput(String(height));
    if (!sendBrowserStreamAction("resize", { width, height })) void performBrowserAction("resize", { width, height });
  }

  function openBrowserTab(url = "") {
    browserInputDirtyRef.current = false;
    void performBrowserAction("new_tab").then((result) => {
      if (!result?.tabId) return;
      if (url) void performBrowserAction("navigate", { url, tabId: result.tabId });
      else void performBrowserAction("screenshot", { tabId: result.tabId });
    });
  }
  openBrowserTabRef.current = openBrowserTab;

  function closeBrowserTab(tabId: string) {
    if (browserTabs.length <= 1) return;
    browserInputDirtyRef.current = false;
    if (!sendBrowserStreamAction("close_tab", { tabId })) {
      void performBrowserAction("close_tab", { tabId });
    }
  }

  function openBrowserUrlInNewTab() {
    const url = (browserUrl || browserInput).trim();
    if (!url) return;
    window.open(url, "_blank", "noopener,noreferrer");
  }

  function clickBrowserAt(element: HTMLImageElement, clientX: number, clientY: number) {
    if (!browserScreenshotRef.current?.src) return;
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const x = Math.max(0, Math.min(browserViewport.width, ((clientX - rect.left) / rect.width) * browserViewport.width));
    const y = Math.max(0, Math.min(browserViewport.height, ((clientY - rect.top) / rect.height) * browserViewport.height));
    browserViewportRef.current?.focus();
    if (!sendBrowserStreamAction("click", { x, y })) void performBrowserAction("click", { x, y });
  }

  function beginBrowserPointer(event: ReactPointerEvent<HTMLImageElement>) {
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    browserPointerGestureRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      lastX: event.clientX,
      lastY: event.clientY,
    };
  }

  function moveBrowserPointer(event: ReactPointerEvent<HTMLImageElement>) {
    const gesture = browserPointerGestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    event.preventDefault();
    gesture.lastX = event.clientX;
    gesture.lastY = event.clientY;
  }

  function endBrowserPointer(event: ReactPointerEvent<HTMLImageElement>) {
    const gesture = browserPointerGestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    event.preventDefault();
    browserPointerGestureRef.current = null;
    const dx = event.clientX - gesture.startX;
    const dy = event.clientY - gesture.startY;
    const distance = Math.hypot(dx, dy);
    // Treat a stationary release as a click even when the user holds the
    // pointer down while interacting with a verification control. A swipe
    // scrolls the remote page on mouse, tablet, and touch devices.
    if (distance < 9) {
      clickBrowserAt(event.currentTarget, event.clientX, event.clientY);
      return;
    }
    if (Math.abs(dy) >= 7) {
      const rect = event.currentTarget.getBoundingClientRect();
      const viewportDelta = rect.height > 0
        ? (gesture.startY - event.clientY) * (browserViewport.height / rect.height)
        : (gesture.startY - event.clientY);
      const deltaY = Math.max(-1600, Math.min(1600, viewportDelta));
      if (!sendBrowserStreamAction("scroll", { deltaY })) void performBrowserAction("scroll", { deltaY });
    }
  }

  function toggleBrowserKeyboard() {
    const input = browserKeyboardInputRef.current;
    if (!input) return;
    if (browserKeyboardOpen) {
      input.blur();
      setBrowserKeyboardOpen(false);
      browserViewportRef.current?.focus();
      return;
    }
    input.focus();
    setBrowserKeyboardOpen(true);
  }

  function typeBrowserText(event: React.ChangeEvent<HTMLTextAreaElement>) {
    const text = event.currentTarget.value;
    if (!text) return;
    event.currentTarget.value = "";
    if (!sendBrowserStreamAction("type", { text })) void performBrowserAction("type", { text });
  }

  function pressBrowserKey(event: KeyboardEvent<HTMLElement>) {
    const modifiers = [
      event.ctrlKey ? "Control" : "",
      event.altKey ? "Alt" : "",
      event.shiftKey ? "Shift" : "",
      event.metaKey ? "Meta" : "",
    ].filter(Boolean);
    const aliases: Record<string, string> = {
      " ": "Space",
      Esc: "Escape",
      Del: "Delete",
      Left: "ArrowLeft",
      Right: "ArrowRight",
      Up: "ArrowUp",
      Down: "ArrowDown",
    };
    const key = aliases[event.key] || event.key;
    if (!key || key === "Unidentified") return;
    const press = [...modifiers, key].join("+");
    event.preventDefault();
    event.stopPropagation();
    if (!sendBrowserStreamAction("press", { key: press })) void performBrowserAction("press", { key: press });
  }

  const browserStreamVisible = workspaceOpen && workspaceMounted && workspaceTab === "browser" &&
    !accountView && !calendarOpen && !notesOpen && !automationsOpen && !projectHomeId && browserDocumentVisible;

  useEffect(() => { setBrowserSessionStatus(null); }, [activeChatId]);

  useEffect(() => {
    if (!browserStreamVisible || !browserEnabled || !activeChatId || loadingChatId) return;
    const screenshotNode = browserScreenshotRef.current;
    if (!screenshotNode) return;
    const presenter = createBrowserFramePresenter(screenshotNode, markBrowserFrameVisible);
    browserFramePresenterRef.current = presenter;
    let reconnectTimer: number | null = null;
    let disposed = false;
    const connect = () => {
      if (disposed) return;
      if (browserUrlRef.current.trim()) beginBrowserLoading();
      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      const query = new URLSearchParams({
        chatId: activeChatId,
        tabId: activeBrowserTabId,
        quality: "70",
        realtime: browserRealtime ? "1" : "0",
        fps: String(browserFps),
        frameAck: "1",
        width: String(browserDefaultViewport.width),
        height: String(browserDefaultViewport.height),
      });
      const socket = new WebSocket(`${protocol}//${window.location.host}/api/browser/stream?${query}`);
      browserSocketRef.current = socket;
      socket.binaryType = "blob";
      let frameSequence: number | undefined;
      socket.onmessage = (event) => {
        if (disposed || browserSocketRef.current !== socket) return;
        if (typeof event.data === "string") {
          try {
            const message = JSON.parse(event.data) as { type?: string; sequence?: number; url?: string; tabId?: string; activeTabId?: string; title?: string; viewport?: { width: number; height: number }; tabs?: BrowserTab[]; message?: string; status?: string };
            if (message.type === "frame") {
              frameSequence = Number.isSafeInteger(message.sequence) && message.sequence! > 0 ? message.sequence : undefined;
            } else if (message.type === "session" && (message.status === "inactive" || message.status === "protected-ended")) {
              const protectedEnded = message.status === "protected-ended";
              setBrowserSessionStatus(current => protectedEnded || current === "protected-ended" ? "protected-ended" : "inactive");
              clearBrowserFrame();
              browserLoadingRef.current = false;
              setBrowserLoading(false);
              if (protectedEnded) {
                browserUrlRef.current = "";
                setBrowserUrl("");
                setBrowserInput("");
              }
              setActiveBrowserTabId("browser-1");
              setBrowserTabs([{ id: "browser-1", title: "New tab", url: "" }]);
            } else if (message.type === "meta") {
              setBrowserSessionStatus(null);
              const url = message.url === "about:blank" ? "" : (message.url || "");
              if (url !== browserUrlRef.current) {
                browserUrlRef.current = url;
                setBrowserUrl(url);
              }
              if (!browserInputDirtyRef.current) {
                setBrowserInput((current) => current === url ? current : url);
              }
              const nextTabId = message.activeTabId || message.tabId;
              if (nextTabId && nextTabId !== activeBrowserTabIdRef.current) {
                setActiveBrowserTabId(nextTabId);
              }
              if (message.tabs) {
                setBrowserTabs((current) => {
                  if (
                    current.length === message.tabs!.length &&
                    current.every((tab, index) => {
                      const next = message.tabs![index];
                      return tab.id === next.id && tab.url === next.url && tab.title === next.title;
                    })
                  ) return current;
                  return message.tabs!;
                });
              } else if (message.title && message.tabId) {
                setBrowserTabs((current) => {
                  const tab = current.find((item) => item.id === message.tabId);
                  return !tab || (tab.title === message.title && tab.url === url) ? current :
                    current.map((item) => item.id === message.tabId ? { ...item, title: message.title!, url } : item);
                });
              }
              if (message.viewport) {
                const viewport = message.viewport;
                setBrowserViewport((current) =>
                  current.width === viewport.width && current.height === viewport.height ? current : viewport,
                );
                setBrowserWidthInput((current) => current === String(viewport.width) ? current : String(viewport.width));
                setBrowserHeightInput((current) => current === String(viewport.height) ? current : String(viewport.height));
              }
            } else if (message.type === "error") {
              setBrowserError(message.message || "Browser stream failed");
              browserLoadingRef.current = false;
              setBrowserLoading(false);
            }
          } catch { /* Ignore malformed stream metadata. */ }
          return;
        }
        const blob = event.data instanceof Blob ? event.data : new Blob([event.data], { type: "image/jpeg" });
        const sequence = frameSequence;
        frameSequence = undefined;
        presenter.push(blob, sequence === undefined ? undefined : () => {
          // TCP delivery does not mean the page has decoded/displayed the image.
          // Release exactly this frame only once the presenter is done with it.
          if (!disposed && browserSocketRef.current === socket && socket.readyState === WebSocket.OPEN) {
            socket.send(JSON.stringify({ type: "frame_ack", sequence }));
          }
        });
      };
      socket.onclose = () => {
        if (browserSocketRef.current === socket) browserSocketRef.current = null;
        if (!disposed) reconnectTimer = window.setTimeout(connect, 1000);
      };
    };
    connect();
    return () => {
      disposed = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      if (browserSocketRef.current) browserSocketRef.current.close();
      browserSocketRef.current = null;
      presenter.dispose();
      if (browserFramePresenterRef.current === presenter) browserFramePresenterRef.current = null;
      clearBrowserFrame();
      browserLoadingRef.current = false;
      setBrowserLoading(false);
    };
  }, [browserStreamVisible, activeChatId, activeBrowserTabId, browserDefaultViewport.width, browserDefaultViewport.height, loadingChatId, browserEnabled, browserRealtime, browserFps]);

  useEffect(() => {
    if (workspaceTab !== "browser") return;
    const node = browserViewportRef.current;
    if (!node) return;

    const update = () => {
      const rect = node.getBoundingClientRect();
      const next = fitBrowserFrame(
        rect.width,
        rect.height,
        browserViewport.width,
        browserViewport.height,
      );
      setBrowserFrameSize((current) =>
        current.width === next.width && current.height === next.height ? current : next,
      );
    };

    update();
    const observer = new ResizeObserver(update);
    observer.observe(node);
    window.addEventListener("resize", update);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
    };
  }, [browserViewport.height, browserViewport.width, workspaceFullscreen, workspaceTab, workspaceWidth]);

  // Agent activity can claim an empty pane, but must preserve another open tab.
  const activeBrowserAgentRun = Boolean(
    activeChatId &&
      !chats.some((chat) =>
        chat.id === activeChatId &&
        ["paused", "waiting_input", "waiting_for_user", "completed", "cancelled", "failed", "interrupted", "error"].includes(chat.runStatus || ""),
      ) &&
      (busy || runningChatIds.includes(activeChatId) || chats.some((chat) => chat.id === activeChatId && chat.runStatus === "running")),
  );

  const browserAutoRevealStateRef = useRef({workspaceOpen,workspaceTab,hasWorkspaceDocument:false,activeRun:activeBrowserAgentRun,blocked:false});
  browserAutoRevealStateRef.current = {
    workspaceOpen,workspaceTab,hasWorkspaceDocument:Boolean(activeWorkspace && activeWorkspace.type === workspaceTab),activeRun:activeBrowserAgentRun,
    blocked:Boolean(accountView || calendarOpen || notesOpen || automationsOpen || projectHomeId || loadingChatId || workspaceFullscreen),
  };
  useEffect(() => {
    if (typeof window === "undefined" || !browserEnabled || !activeChatId) return;
    const chatId = activeChatId;
    const pointerRef = browserAgentPointerRef;
    const revealBrowserIfIdle = () => {
      const current = browserAutoRevealStateRef.current;
      if (!canAutoRevealBrowser({
        workspaceOpen:current.workspaceOpen,workspaceTab:current.workspaceTab,hasWorkspaceDocument:current.hasWorkspaceDocument,
        lastWorkspaceDismissedAt:lastWorkspaceDismissedAtRef.current,
        now:Date.now(),mobile:isMobileChatViewport(),activeRun:current.activeRun,
        blocked:current.blocked || document.visibilityState === "hidden" || activeChatIdRef.current !== chatId,
      })) return;
      current.workspaceOpen = true;
      current.workspaceTab = "browser";
      setWorkspaceMounted(true);
      setWorkspaceTab("browser");
      setWorkspaceOpen(true);
    };
    const source = new EventSource(`/api/browser/live?chatId=${encodeURIComponent(chatId)}`);
    source.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data) as {
          type?: string; source?: string; action?: string; url?: string; ts?: number; tabId?: string;
          x?: number; y?: number; pointerKind?: string;
        };
        if (data.source !== "agent") return;
        if (data.type === "pointer" && typeof data.x === "number" && typeof data.y === "number") {
          revealBrowserIfIdle();
          browserAgentPointerRef.current?.show({
            x: Math.max(0, Math.min(1, data.x)),
            y: Math.max(0, Math.min(1, data.y)),
            kind: data.pointerKind || "move",
            ts: data.ts || Date.now(),
          });
          return;
        }
        if (data.type !== "action" && data.type !== "navigation") return;
        revealBrowserIfIdle();
        if (data.tabId && data.tabId !== activeBrowserTabIdRef.current) setActiveBrowserTabId(data.tabId);
        if (data.type === "navigation") {
          void fetch(`/api/browser/history?chatId=${encodeURIComponent(chatId)}`)
            .then((r) => (r.ok ? r.json() : null))
            .then((d) => { if (d?.history) setBrowserHistory(d.history); })
            .catch(() => undefined);
        }
      } catch { /* ignore malformed */ }
    };
    return () => {
      source.close();
      pointerRef.current?.clear();
    };
  }, [activeBrowserAgentRun, activeChatId, browserEnabled]);

  const [desktopAgentClientId, setDesktopAgentClientId] = useState<string | null>(null);
  const [desktopAgentActive, setDesktopAgentActive] = useState(false);
  const [desktopActivityTimestamp, setDesktopActivityTimestamp] = useState(0);
  useEffect(() => {
    setDesktopAgentClientId(null);
    setDesktopAgentActive(false);
    if (!activeChatId || loadingChatId) return;
    const source = new EventSource(`/api/remote-clients/live?chatId=${encodeURIComponent(activeChatId)}`);
    source.onmessage = event => {
      try {
        const data = JSON.parse(event.data) as { clientId?: string; phase?: string; timestamp?: number };
        if (!data.clientId) return;
        if (data.phase === "start") {
          setDesktopAgentClientId(data.clientId);
          setDesktopAgentActive(true);
          setDesktopActivityTimestamp(data.timestamp || Date.now());
          setWorkspaceTab("desktops");
          setWorkspaceMounted(true);
          if (!isMobileChatViewport()) setWorkspaceOpen(true);
        } else if (data.phase === "end") {
          setDesktopAgentActive(false);
        }
      } catch { /* Ignore malformed activity events. */ }
    };
    return () => source.close();
  }, [activeChatId, loadingChatId]);

  // Load persisted navigation history when the browser workspace tab opens.
  useEffect(() => {
    if (workspaceTab !== "browser" || !browserEnabled || !activeChatId) return;
    void fetch(`/api/browser/history?chatId=${encodeURIComponent(activeChatId)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (d?.history) setBrowserHistory(d.history); })
      .catch(() => undefined);
  }, [workspaceTab, activeChatId, browserEnabled]);


  function selectTerminalTab(tab: TerminalTab) {
    setActiveTerminalTabId(tab.id);
    setRemoteTerminalCwd(tab.cwd);
  }

  function openTerminalTab() {
    const id = `terminal-${createClientId()}`;
    const tab: TerminalTab = {
      id,
      title: `Terminal ${terminalTabs.length + 1}`,
      cwd: remoteTerminalCwd || workspaceDefaultCwd,
    };
    setTerminalTabs((current) => [...current, tab].slice(-20));
    setActiveTerminalTabId(id);
    setRemoteTerminalCwd(tab.cwd);
  }

  function closeTerminalTab(id: string) {
    if (terminalTabs.length <= 1) return;
    const nextTabs = terminalTabs.filter((tab) => tab.id !== id);
    const nextActiveId = activeTerminalTabId === id
      ? nextTabs[Math.max(0, terminalTabs.findIndex((tab) => tab.id === id) - 1)]?.id
      : activeTerminalTabId;
    setTerminalTabs(nextTabs);
    setActiveTerminalTabId(nextActiveId || nextTabs[0].id);
    setRemoteTerminalCwd(nextTabs.find((tab) => tab.id === (nextActiveId || nextTabs[0].id))?.cwd || workspaceDefaultCwd);
  }

  const { sleepMode, sleepModeSaving, setSleepMode } = useAccountNotifications(authenticatedOwner, (record, prefs) => {
    const open = () => {
      window.focus();
      if (record.chatId) void loadChat(record.chatId);
    };
    if (prefs.toastEnabled) {
      const action = record.chatId ? { label: "Open chat", onClick: open } : undefined;
      if (record.title === "Run failed") {
        notifyClientError(record.body, { title: record.title, key: record.chatId ? `run-error:${record.chatId}` : record.id, occurredAt: Date.parse(record.createdAt), action });
      } else {
        toast.info(record.title, { id: record.id, description: record.body, action });
      }
    }
  });

  const sleepModeRef = useRef(sleepMode);
  sleepModeRef.current = sleepMode;

  function playFinishSound() {
    if (!soundCuesEnabled || typeof window === "undefined") return;
    try {
      const audio = new Audio(finishSound?.dataUrl || DEFAULT_FINISH_SOUND_URL);
      audio.volume = 0.8;
      void audio.play();
    } catch {
      // Audio playback can be blocked by browser autoplay policies.
    }
  }

  function notifyAttention(chatId: string, questionId: string, body: string) {
    const notificationKey = `${chatId}:${questionId}`;
    setAttentionChatIds((current) => current.includes(chatId) ? current : [...current, chatId]);
    if (attentionNotifiedRef.current.has(notificationKey)) return;
    attentionNotifiedRef.current.add(notificationKey);

  }
  notifyAttentionRef.current = notifyAttention;

  const refreshStatus = useCallback(async () => {
    try {
      const res = await fetch("/api/status", { cache: "no-store" });
      const data = (await res.json()) as StatusPayload;
      setStatus(data);
      authedRef.current = data.authenticated;
      setAuthed(data.authenticated);
      if (data.authenticated && data.username?.trim()) {
        setUsername(data.username.trim());
      }
      if (data.setup) {
        setSetupStatus({ needed: Boolean(data.setup.needed), hasUsers: Boolean(data.setup.hasUsers) });
      }
    } catch {
      // Keep an authenticated session during transient network failures.
      if (authedRef.current !== true) {
        authedRef.current = false;
        setAuthed(false);
      }
    }
  }, []);

  useEffect(() => {
      for (const chat of chats) latestActivityRef.current.set(chat.id, chat.activityRevision ?? 0);
      const serverUnreadIds = chats.filter(chat =>
        (chat.unread ?? chat.badge === "blue") &&
        (chat.activityRevision === undefined || chat.activityRevision > (acknowledgedActivityRef.current.get(chat.id) ?? -1))
      ).map(chat => chat.id);
      setUnreadChatIds(serverUnreadIds);
      saveUnreadChatIds(serverUnreadIds);
      const attentionChats = chats.filter(chat => chat.pendingQuestion || chat.pendingApproval);
      setAttentionChatIds(chats.filter(chat => chatActivityIndicator(chat) === "question" || chatActivityIndicator(chat) === "error").map(chat => chat.id));
      for (const chat of attentionChats) {
        const question = chat.pendingQuestion;
        if (!question) continue;
        const body = question.questions.length === 1
          ? question.questions[0].question
          : `${question.questions.length} questions need your input.`;
        notifyAttentionRef.current(chat.id, question.questionId, body);
      }
  }, [chats]);

  const loadMemories = useCallback(async () => {
    const res = await fetch("/api/memories", { cache: "no-store" });
    if (!res.ok) return;
    const data = (await res.json()) as { memories: MemoryItem[] };
    setMemories(data.memories);
  }, []);

  const loadModes = useCallback(async () => {
    const res = await fetch("/api/modes", { cache: "no-store" });
    if (!res.ok) return;
    const data = (await res.json()) as { modes?: AgentMode[] };
    const available = data.modes || [];
    setModes(available);
    if (!activeChatIdRef.current) {
      const saved = typeof window !== "undefined" ? localStorage.getItem(MODE_STORAGE_KEY) : null;
      if (saved && available.some((mode) => mode.id === saved)) setModeId(saved);
    }
  }, []);

  async function selectMode(nextModeId: string) {
    if (!modes.some((mode) => mode.id === nextModeId)) return;
    setModeId(nextModeId);
    localStorage.setItem(MODE_STORAGE_KEY, nextModeId);
    if (!activeChatId) return;
    const response = await fetch(`/api/chats/${activeChatId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionState: {
          ...(chatCacheRef.current.get(activeChatId)?.sessionState || {}),
          modeId: nextModeId,
        },
      }),
    });
    if (!response.ok) {
      toast.error("Could not save agent mode");
      return;
    }
    const cached = chatCacheRef.current.get(activeChatId);
    if (cached) {
      chatCacheRef.current.set(activeChatId, {
        ...cached,
        sessionState: { ...(cached.sessionState || {}), modeId: nextModeId },
      });
    }
  }
  selectModeRef.current = selectMode;

  async function selectRuntimeMode(nextRuntimeMode: RuntimeMode) {
    if (!RUNTIME_MODES.includes(nextRuntimeMode)) return;
    setRuntimeMode(nextRuntimeMode);
    localStorage.setItem(RUNTIME_MODE_STORAGE_KEY, nextRuntimeMode);
    if (!activeChatId) return;
    const cached = chatCacheRef.current.get(activeChatId);
    const response = await fetch(`/api/chats/${activeChatId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        runtimeMode: nextRuntimeMode,
        sessionState: { ...(cached?.sessionState || {}) },
      }),
    });
    if (!response.ok) {
      toast.error("Could not save runtime mode");
      return;
    }
    chatCacheRef.current.set(activeChatId, {
      ...(cached || {
        id: activeChatId,
        messages: [],
        chatTitle,
        modelId,
        modelParams: [],
        queuedMessages: [],
        workspaces: [],
        browserContext: normalizeBrowserContext(undefined, activeChatId),
        sessionState: {},
        messageOffset: 0,
        hasEarlierMessages: false,
      }),
      runtimeMode: nextRuntimeMode,
    });
    await loadChats();
  }

  const loadModels = useCallback(async () => {
    try {
      const res = await fetch("/api/models", { cache: "no-store" });
      if (!res.ok) throw new Error("Failed to load models");
      const data = (await res.json()) as {
      models: ModelInfo[];
      defaultModelId?: string;
      providers?: ConfiguredModelProvider[];
      };
      setModels(data.models);
      setConfiguredModelProviders(data.providers || []);
      setModelsLoaded(true);

    const savedModel =
      typeof window !== "undefined"
        ? localStorage.getItem(MODEL_STORAGE_KEY)
        : null;
    const nextModelId =
      (savedModel && modelForSelection(data.models, savedModel)
        ? savedModel
        : null) ||
      data.models[0]?.id ||
      "";

    const firstAvailableModelId = data.models[0]?.id || "";
    setDefaultModelId((current) => current || firstAvailableModelId);
    if (!activeChatIdRef.current) {
      setModelId(nextModelId);
      if (nextModelId) localStorage.setItem(MODEL_STORAGE_KEY, nextModelId);
    }
    const meta = modelForSelection(data.models, nextModelId);
    let savedParams: ModelParamSelection[] | null = null;
    try {
      const raw = localStorage.getItem(PARAMS_STORAGE_KEY);
      if (raw) savedParams = JSON.parse(raw) as ModelParamSelection[];
    } catch {
      savedParams = null;
    }
    const allowed = new Set((meta?.parameters ?? []).map((p) => p.id));
    const filtered = (savedParams ?? []).filter((p) => allowed.has(p.id));
    const nextParams = filtered.length > 0 ? filtered : meta?.defaultParams ?? [];
    setDefaultModelParams((current) => current.length ? current : nextParams);
      if (!activeChatIdRef.current) setModelParams(nextParams);
    } catch (error) {
      setModelsLoaded(true);
      toast.error(error instanceof Error ? error.message : "Failed to load models");
    }
  }, []);

  useEffect(() => {
    if (!authed || !models.length) return;
    let cancelled = false;
    void fetch("/api/preferences", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: {
        settings?: {
          modelId?: string;
          modelParams?: ModelParamSelection[];
          modelParamsByModel?: Record<string, ModelParamSelection[]>;
          lastModelByProvider?: Record<string, string>;
          subagentModelEnabled?: boolean;
          subagentModelId?: string;
          draftInput?: string;
          draftReferences?: ReferenceItem[];
          favoriteModelKeys?: string[];
          modelAliases?: Record<string, string>;
          browserRealtime?: boolean;
          featureFlags?: { browser?: boolean };
          browserFps?: number;
          browserViewportWidth?: number;
          browserViewportHeight?: number;
          compression?: {
            enabled?: boolean;
            mode?: "lite" | "standard" | "aggressive" | "ultra" | "rtk" | "stacked";
            compressToolResults?: boolean;
            compressChatHistory?: boolean;
          };
          voiceInput?: {
            enabled?: boolean;
            maxDurationSeconds?: number;
            provider?: "openai" | "local" | "custom" | "browser";
            modelId?: string;
            realtime?: boolean;
            endpoint?: string;
            connectionId?: string;
          };
        };
      } | null) => {
        if (cancelled || !data?.settings) return;
        const settings = data.settings;
        const paramsByModel = settings.modelParamsByModel || {};
        setModelParamsByModel(paramsByModel);
        // The server's legacy modelId is no longer a New Chat default. Keep the
        // locally persisted latest selection authoritative instead.
        const rememberedByProvider = Object.fromEntries(
          Object.entries(settings.lastModelByProvider || {}).filter(([providerId, rememberedModelId]) => {
            if (!providerId || !rememberedModelId) return false;
            const parsed = parseModelKey(rememberedModelId);
            return parsed.providerKey === providerId || modelAccountKey({ id: rememberedModelId }) === providerId;
          }),
        );
        setLastModelByProvider((current) => ({
          ...rememberedByProvider,
          ...current,
        }));
        setSubagentModelEnabled(Boolean(settings.subagentModelEnabled));
        if (settings.subagentModelId && modelForSelection(models, settings.subagentModelId)) {
          setSubagentModelId(settings.subagentModelId);
          setSubagentModelParams(
            Object.prototype.hasOwnProperty.call(paramsByModel, settings.subagentModelId)
              ? paramsByModel[settings.subagentModelId] || []
              : modelForSelection(models, settings.subagentModelId)?.defaultParams || [],
          );
        }
        if (Array.isArray(settings.favoriteModelKeys)) {
          setFavoriteModelKeys(settings.favoriteModelKeys);
        }
        if (typeof settings.browserRealtime === "boolean") {
          setBrowserRealtime(settings.browserRealtime);
        }
        if (typeof settings.featureFlags?.browser === "boolean") {
          setBrowserEnabled(settings.featureFlags.browser);
        }
        if (settings.compression) {
          setCompressionEnabled(Boolean(settings.compression.enabled));
          if (settings.compression.mode) setCompressionMode(settings.compression.mode);
          if (typeof settings.compression.compressToolResults === "boolean") setCompressionToolResults(settings.compression.compressToolResults);
          if (typeof settings.compression.compressChatHistory === "boolean") setCompressionChatHistory(settings.compression.compressChatHistory);
        }
        if (typeof settings.browserFps === "number") {
          setBrowserFps(Math.max(1, Math.min(30, Math.round(settings.browserFps))));
        }
        if (typeof settings.voiceInput?.enabled === "boolean") {
          setVoiceInputEnabled(settings.voiceInput.enabled);
        }
        if (typeof settings.voiceInput?.maxDurationSeconds === "number") {
          setVoiceMaxDurationSeconds(Math.max(1, Math.min(3600, Math.round(settings.voiceInput.maxDurationSeconds))));
        }
        if (settings.voiceInput?.provider) setVoiceProvider(settings.voiceInput.provider);
        if (typeof settings.voiceInput?.modelId === "string") setVoiceModelId(settings.voiceInput.modelId);
        if (typeof settings.voiceInput?.realtime === "boolean") setVoiceRealtime(settings.voiceInput.realtime);
        if (typeof settings.voiceInput?.endpoint === "string") setVoiceEndpoint(settings.voiceInput.endpoint);
        if (typeof settings.voiceInput?.connectionId === "string") setVoiceConnectionId(settings.voiceInput.connectionId);
        const defaultWidth = typeof settings.browserViewportWidth === "number"
          ? Math.max(320, Math.min(2560, Math.round(settings.browserViewportWidth)))
          : 1280;
        const defaultHeight = typeof settings.browserViewportHeight === "number"
          ? Math.max(240, Math.min(1600, Math.round(settings.browserViewportHeight)))
          : 800;
        setBrowserDefaultViewport({ width: defaultWidth, height: defaultHeight });
        if (!draftInputLoadedRef.current) {
          const draftInput = typeof settings.draftInput === "string" ? settings.draftInput : "";
          const draftReferences = normalizeComposerDraftReferences(settings.draftReferences);
          draftInputLoadedRef.current = true;
          newChatDraftRef.current = { draftInput, draftReferences };
          if (!activeChatIdRef.current && !stateRef.current.incognito && !draftInputRef.current) {
            draftInputRef.current = draftInput;
            setInput(draftInput);
            setReferences(draftReferences);
          }
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [authed, models, setInput, setReferences]);

  useEffect(() => {
    if (!authed || activeChatId || incognito || !draftInputLoadedRef.current) return;
    const timer = window.setTimeout(() => saveNewChatDraft(input, references), 250);
    return () => window.clearTimeout(timer);
  }, [activeChatId, authed, incognito, input, references, saveNewChatDraft]);

  function applyChatModelSelection(chatId: string, selection: ChatModelSettingsSelection) {
    const snapshot = chatCacheRef.current.get(chatId);
    if (snapshot) {
      const next = { ...snapshot, modelId: selection.modelId, modelParams: selection.modelParams.map(param => ({ ...param })) };
      chatCacheRef.current.set(chatId, next);
      if (!next.incognito) void writeClientChatSnapshot(chatCacheScope, chatId, next);
    }
    if (activeChatIdRef.current !== chatId) return;
    stateRef.current.modelId = selection.modelId;
    stateRef.current.modelParams = selection.modelParams;
    setModelId(selection.modelId);
    setModelParams(selection.modelParams);
  }

  async function saveChatModelSelection(chatId: string, next: ChatModelSettingsSelection, baseline: ChatModelSettingsSelection) {
    const saving = chatModelSettingsRef.current!.save(chatId, next, baseline);
    applyChatModelSelection(chatId, next);
    setAgentId(undefined);
    const result = await saving;
    if (!result.current) return;
    applyChatModelSelection(chatId, result.selection);
    if (result.error) toast.error(result.error.message);
    // A remote write may have landed while this browser was saving.
    if (activeChatIdRef.current === chatId) void refreshActiveChatFromServer(chatId);
  }

  function applyModelParams(next: ModelParamSelection[]) {
    if (projectModel || chatModelChain.chain || loadingChatId) return;
    const chatId = activeChatIdRef.current;
    if (chatId) {
      const current = stateRef.current;
      void saveChatModelSelection(chatId, { modelId: current.modelId, modelParams: next }, { modelId: current.modelId, modelParams: current.modelParams });
      return;
    }
    setModelParams(next);
    stateRef.current.modelParams = next;
    if (modelId) persistModelParamsByModel({ ...modelParamsByModel, [modelId]: next });
    localStorage.setItem(PARAMS_STORAGE_KEY, JSON.stringify(next));
    setAgentId(undefined);
  }

  function toggleFavoriteModel(modelKey: string) {
    const next = favoriteModelKeys.includes(modelKey)
      ? favoriteModelKeys.filter((key) => key !== modelKey)
      : [...favoriteModelKeys, modelKey].slice(-100);
    setFavoriteModelKeys(next);
    void fetch("/api/preferences", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ favoriteModelKeys: next }),
    });
  }

  function updateSubagentModelEnabled(enabled: boolean) {
    const nextId = subagentModelId || models[0]?.id || "";
    setSubagentModelEnabled(enabled);
    if (enabled && nextId) {
      const nextParams = rememberedParamsForModel(nextId);
      setSubagentModelId(nextId);
      setSubagentModelParams(nextParams);
      if (!Object.prototype.hasOwnProperty.call(modelParamsByModel, nextId)) {
        persistModelParamsByModel({ ...modelParamsByModel, [nextId]: nextParams });
      }
    }
    void fetch("/api/preferences", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        subagentModelEnabled: enabled,
        ...(enabled && nextId ? { subagentModelId: nextId } : {}),
      }),
    });
  }

  function updateSubagentModelId(nextId: string) {
    setSubagentModelId(nextId);
    setSubagentModelParams(rememberedParamsForModel(nextId));
    void fetch("/api/preferences", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ subagentModelId: nextId }),
    });
  }

  function updateBrowserSettings(next: {
    browserEnabled?: boolean;
    browserRealtime?: boolean;
    browserFps?: number;
    browserViewportWidth?: number;
    browserViewportHeight?: number;
  }) {
    if (next.browserEnabled !== undefined) {
      setBrowserEnabled(next.browserEnabled);
      if (!next.browserEnabled && workspaceTab === "browser") {
        setWorkspaceTab("plan");
      }
    }
    if (next.browserRealtime !== undefined) setBrowserRealtime(next.browserRealtime);
    if (next.browserFps !== undefined) setBrowserFps(next.browserFps);
    if (next.browserViewportWidth !== undefined || next.browserViewportHeight !== undefined) {
      setBrowserDefaultViewport((current) => ({
        width: next.browserViewportWidth ?? current.width,
        height: next.browserViewportHeight ?? current.height,
      }));
    }
    void fetch("/api/preferences", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...next,
        ...(next.browserEnabled !== undefined
          ? { featureFlags: { browser: next.browserEnabled } }
          : {}),
      }),
    });
  }

  function updateCompressionSettings(next: {
    enabled?: boolean;
    mode?: "lite" | "standard" | "aggressive" | "ultra" | "rtk" | "stacked";
    compressToolResults?: boolean;
    compressChatHistory?: boolean;
  }) {
    if (next.enabled !== undefined) setCompressionEnabled(next.enabled);
    if (next.mode !== undefined) setCompressionMode(next.mode);
    if (next.compressToolResults !== undefined) setCompressionToolResults(next.compressToolResults);
    if (next.compressChatHistory !== undefined) setCompressionChatHistory(next.compressChatHistory);
    void fetch("/api/preferences", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ compression: next }),
    });
  }

  function updateVoiceInputSettings(next: {
    enabled?: boolean;
    maxDurationSeconds?: number;
    provider?: "openai" | "local" | "custom" | "browser";
    modelId?: string;
    realtime?: boolean;
    endpoint?: string;
    connectionId?: string;
  }) {
    if (next.enabled !== undefined) setVoiceInputEnabled(next.enabled);
    if (next.maxDurationSeconds !== undefined) {
      setVoiceMaxDurationSeconds(Math.max(1, Math.min(3600, Math.round(next.maxDurationSeconds))));
    }
    if (next.provider !== undefined) setVoiceProvider(next.provider);
    if (next.modelId !== undefined) setVoiceModelId(next.modelId);
    if (next.realtime !== undefined) setVoiceRealtime(next.realtime);
    if (next.endpoint !== undefined) setVoiceEndpoint(next.endpoint);
    if (next.connectionId !== undefined) setVoiceConnectionId(next.connectionId);
    void fetch("/api/preferences", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        voiceInput: {
          enabled: next.enabled ?? voiceInputEnabled,
          maxDurationSeconds: next.maxDurationSeconds ?? voiceMaxDurationSeconds,
          provider: next.provider ?? voiceProvider,
          modelId: next.modelId ?? voiceModelId,
          realtime: next.realtime ?? voiceRealtime,
          endpoint: next.endpoint ?? voiceEndpoint,
          ...(next.connectionId ?? voiceConnectionId ? { connectionId: next.connectionId ?? voiceConnectionId } : {}),
        },
      }),
    });
  }

  async function saveVoiceApiKey(apiKey: string) {
    const response = await fetch("/api/voice/credentials", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ provider: voiceProvider, endpoint: voiceEndpoint, apiKey }),
    });
    const body = await response.json().catch(() => ({})) as { connectionId?: string; error?: string };
    if (!response.ok || !body.connectionId) throw new Error(body.error || "Could not save voice API key.");
    updateVoiceInputSettings({ connectionId: body.connectionId });
  }

  const observeQueuedVoiceCorrections = useCallback((chatId: string, messages: ReadonlyArray<{ id: string; role: string }>, isPrivate?: boolean) => {
    const ownerId = voiceDictionaryOwnerRef.current;
    if (!ownerId || isPrivate || activeChatIdRef.current !== chatId) return;
    for (const word of queuedVoiceCorrectionsRef.current!.accept(chatId, ownerId, messages, removedQueueIdsRef.current.get(chatId))) {
      offerVoiceDictionaryCorrectionRef.current(word, ownerId, chatId);
    }
  }, []);

  const applySnapshot = useCallback((id: string, snap: ChatSnapshot, source: "cache" | "server" = "server") => {
    if (!acceptServerSnapshot(id, snap.updatedAt)) return;
    loadedChatIdsRef.current.add(id);
    if (snap.activityRevision !== undefined) renderedActivityRef.current.set(id, snap.activityRevision);
    const browser = normalizeBrowserContext(snap.browserContext, id);
    const session = snap.sessionState || {};
    setChatGoal(session.goal || "");
    setChatGoalReferences(session.goalReferences || []);
    clearUnread(id);
    if (snap.updatedAt) seenChatUpdatedAtRef.current.set(id, snap.updatedAt);
    if (!snap.pendingQuestion) {
      setAttentionChatIds((current) => current.filter((chatId) => chatId !== id));
    }
    setActiveChatId(id);
    activeChatIdRef.current = id;
    setChatTitle(snap.chatTitle);
    setActiveChatIncognito(Boolean(snap.incognito));
    setIncognito(Boolean(snap.incognito));
    setAgentId(snap.agentId);
    const savedSelection = chatModelSettingsRef.current!.resolve(id, { modelId: snap.modelId, modelParams: snap.modelParams ?? [] });
    stateRef.current.modelId = savedSelection.modelId;
    stateRef.current.modelParams = savedSelection.modelParams;
    setModelId(savedSelection.modelId);
    const savedModeId = session.modeId || "agent";
    setModeId(savedModeId);
    if (typeof window !== "undefined") localStorage.setItem(MODE_STORAGE_KEY, savedModeId);
    const savedRuntimeMode = normalizeRuntimeMode(snap.runtimeMode);
    setRuntimeMode(savedRuntimeMode);
    if (typeof window !== "undefined") localStorage.setItem(RUNTIME_MODE_STORAGE_KEY, savedRuntimeMode);
    setPendingApproval(snap.pendingApproval ?? null);
    setModelParams(savedSelection.modelParams);
    setWorkspaces(snap.workspaces ?? []);
    setActiveWorkspaceId(
      session.activeWorkspaceId && snap.workspaces?.some((item) => item.id === session.activeWorkspaceId)
        ? session.activeWorkspaceId
        : snap.workspaces?.[0]?.id ?? null,
    );
    setWorkspaceTab(normalizeWorkspaceTab(session.workspaceTab));
    setWorkspaceOpen(workspaceOpenFromSession(session.workspaceOpen));
    setWorkspaceWidth(
      typeof session.workspaceWidth === "number"
        ? Math.min(WORKSPACE_MAX_WIDTH, Math.max(WORKSPACE_MIN_WIDTH, session.workspaceWidth))
        : 380,
    );
    const loadedTerminalTabs = normalizeTerminalTabs(session, workspaceDefaultCwd);
    const loadedActiveTerminalTabId =
      session.activeTerminalTabId && loadedTerminalTabs.some((tab) => tab.id === session.activeTerminalTabId)
        ? session.activeTerminalTabId
        : loadedTerminalTabs[0].id;
    setTerminalTabs(loadedTerminalTabs);
    setActiveTerminalTabId(loadedActiveTerminalTabId);
    setRemoteTerminalCwd(loadedTerminalTabs.find((tab) => tab.id === loadedActiveTerminalTabId)?.cwd || workspaceDefaultCwd);
    setRemoteFileCwd(normalizeWorkDirectory(session.fileCwd || session.remoteCwd, workspaceDefaultCwd));
    const remoteInput = typeof session.input === "string" ? session.input : "";
    const allowRemoteComposer =
      source === "cache" ||
      (!inputUpdatedAtRef.current && composerPersistChatRef.current !== id) ||
      shouldAcceptRemoteComposerInput({
        dirtyUntil: composerDirtyUntilRef.current,
        localUpdatedAt: inputUpdatedAtRef.current,
        remoteUpdatedAt: session.inputUpdatedAt,
        remoteInput,
      });
    if (allowRemoteComposer) {
      draftInputRef.current = remoteInput;
      stateRef.current.input = remoteInput;
      setInput(remoteInput);
      setReferences(snap.incognito ? [] : session.draftReferences ?? []);
      if (composerPersistChatRef.current !== id) {
        setComposerSyncNonce((current) => current + 1);
      }
      inputUpdatedAtRef.current = session.inputUpdatedAt || "";
      if (source === "server" && composerPersistChatRef.current !== id) {
        composerDirtyUntilRef.current = 0;
      }
    }
    if (source === "server") composerPersistChatRef.current = id;
    const extra = session.extraFields || {};
    setReferenceMenu(null);
    setMessages(snap.messages);
    setMessageOffset(snap.messageOffset);
    setHasEarlierMessages(snap.hasEarlierMessages);
    for (const messageId of snap.removedQueuedMessageIds ?? []) removedIdsFor(id).add(messageId);
    if (source === "server") observeQueuedVoiceCorrections(id, snap.messages, snap.incognito);
    // Cached history can render immediately; its queue must wait for the server.
    setQueuedState(source === "cache" ? { chatId: null, messages: [] } : { chatId: id, messages:
      mergeQueuedFollowUps(
        [],
        (snap.queuedMessages ?? []).map((message) => ({
          ...message,
          files: [] as PendingFile[],
          storedAttachments: message.attachments,
        })),
        { removedIds: removedQueueIdsRef.current.get(id), consumedIds: snap.messages.filter((message) => message.role === "user").map((message) => message.id) },
      ),
    });
    setBrowserTabs(browser.tabs);
    setActiveBrowserTabId(browser.activeTabId);
    const activeTab = browser.tabs.find((tab) => tab.id === browser.activeTabId);
    setBrowserUrl(activeTab?.url || "");
    setBrowserInput(activeTab?.url || "");
    setLiveStatus("");
    if (snap.queueMessage) setLiveStatus(snap.queueMessage);
    setBusySynced(
      Boolean(
        runtimeRef.current.has(id) ||
          snap.runStatus === "running" ||
          snap.runStatus === "waiting_for_user" ||
          snap.runStatus === "waiting_input" ||
          (snap.runStatus === "paused" && Boolean(snap.queueMessage)) ||
          snap.pendingQuestion,
      ),
    );
    pendingQuestionIdRef.current = snap.pendingQuestion?.questionId ?? null;
    setPendingQuestion(snap.pendingQuestion ?? null);
    const questionDraft = restoreQuestionDraft(snap.pendingQuestion, extra);
    setQuestionAnswers(questionDraft.answers);
    setQuestionCustom(questionDraft.custom);
    setQuestionCustomActive(questionDraft.customActive);
    setQuestionError(null);
    setQuestionFieldErrors({});
    setPaneKey((k) => k + 1);
  }, [acceptServerSnapshot, clearUnread, observeQueuedVoiceCorrections, setBusySynced, setInput, setReferences, workspaceDefaultCwd]);

  const openDraft = useCallback(
    (opts?: { skipNav?: boolean; projectId?: string | null }) => {
      voiceInsertionRef.current = null;
      if (!opts?.skipNav) setAccountView(null);
      suppressNotesRouteRef.current = true;
      setNotesOpen(false);
      setFocusedNoteId(null);
      setAutomationsOpen(false);
      setProjectHomeId(null);
      if (opts && "projectId" in opts) {
        const nextProjectId = opts.projectId || null;
        setDraftProjectId(nextProjectId);
        draftProjectIdRef.current = nextProjectId;
      } else if (!opts?.skipNav) {
        setDraftProjectId(null);
        draftProjectIdRef.current = null;
      }
      const previousChatId = activeChatIdRef.current;
      persistActiveSnapshot();
      composerPersistChatRef.current = null;
      composerDirtyUntilRef.current = 0;
      inputUpdatedAtRef.current = "";
      setBusySynced(Boolean(previousChatId && runtimeRef.current.has(previousChatId)));
      setAttentionChatIds((current) => current.filter((id) => id !== previousChatId));
      activeChatIdRef.current = null;
      if (!opts?.skipNav) navigateChat(null);
      chatLoadAbortRef.current?.abort();
      chatLoadAbortRef.current = null;
      chatLoadRequestRef.current += 1;
      setLoadingChatId(null);
      pendingQuestionIdRef.current = null;
      setPendingQuestion(null);
      setQuestionAnswers([]);
      setQuestionCustom([]);
      setQuestionCustomActive([]);

      setActiveChatId(null);
      activeChatIdRef.current = null;
      if (activeChatIncognito && previousChatId) {
        void fetch("/api/browser", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "close", chatId: previousChatId }),
        }).catch(() => undefined);
        void fetch(`/api/chats/${previousChatId}`, { method: "DELETE" });
      }
      setActiveChatIncognito(false);
      setIncognito(false);
      setBusySynced(false);
      setChatTitle("New chat");
      setModeId("agent");
      setChatGoal("");
      setChatGoalReferences([]);
      setAgentId(undefined);
      const lastEquippedModelId =
        typeof window !== "undefined" ? localStorage.getItem(MODEL_STORAGE_KEY) : null;
      const nextNewChatModelId =
        (lastEquippedModelId && modelForSelection(models, lastEquippedModelId)
          ? lastEquippedModelId
          : null) ||
        stateRef.current.modelId ||
        models[0]?.id ||
        "";
      const nextNewChatParams =
        stateRef.current.modelId === nextNewChatModelId && stateRef.current.modelParams.length
          ? stateRef.current.modelParams
          : Object.prototype.hasOwnProperty.call(modelParamsByModel, nextNewChatModelId)
            ? modelParamsByModel[nextNewChatModelId] || []
            : modelForSelection(models, nextNewChatModelId)?.defaultParams ?? [];
      if (nextNewChatModelId && nextNewChatParams.length) {
        const nextParamMap = { ...modelParamsByModel, [nextNewChatModelId]: nextNewChatParams };
        persistModelParamsByModel(nextParamMap);
        localStorage.setItem(PARAMS_STORAGE_KEY, JSON.stringify(nextNewChatParams));
      }
      setModelId(nextNewChatModelId);
      setModelParams(nextNewChatParams);
      const browser = normalizeBrowserContext(
        previousChatId
          ? {
              tabs: stateRef.current.browserTabs,
              activeTabId: stateRef.current.activeBrowserTabId,
              sessionKey: previousChatId,
              updatedAt: new Date().toISOString(),
            }
          : undefined,
        previousChatId || "draft",
      );
      setBrowserTabs(browser.tabs);
      setActiveBrowserTabId(browser.activeTabId);
      const activeTab = browser.tabs.find((tab) => tab.id === browser.activeTabId);
      setBrowserUrl(activeTab?.url || "");
      setBrowserInput(activeTab?.url || "");
      setMessages([]);
      const { draftInput, draftReferences } = newChatDraftRef.current;
      draftInputRef.current = draftInput;
      stateRef.current.input = draftInput;
      setInput(draftInput);
      setComposerSyncNonce((current) => current + 1);
      setReferenceMenu(null);
      setReferences(draftReferences);
      setMessageOffset(0);
      setHasEarlierMessages(false);
      setQueuedState({ chatId: null, messages: [] });
      setWorkspaces([]);
      setActiveWorkspaceId(null);
      setWorkspaceOpen(false);
      setLiveStatus("");
      setPaneKey((k) => k + 1);
    },
    [activeChatIncognito, modelParamsByModel, models, navigateChat, persistActiveSnapshot, setBusySynced, setInput, setReferences],
  );

  const prefetchChat = useCallback(async (id: string) => {
    if (!id || activeChatIdRef.current === id || chatCacheRef.current.has(id) || chatPrefetchInFlightRef.current.has(id)) return;
    chatPrefetchInFlightRef.current.add(id);
    const modelReadRevision = chatModelSettingsRef.current!.revision(id);
    try {
      const diskCached = await readClientChatSnapshot<ChatSnapshot>(chatCacheScope, id);
      if (diskCached?.messages?.length) {
        const selection = chatModelSettingsRef.current!.resolve(id, { modelId: diskCached.modelId, modelParams: diskCached.modelParams ?? [] }, modelReadRevision);
        chatCacheRef.current.set(id, { ...diskCached, ...selection });
        return;
      }
      const res = await fetchReadWithRetry(`/api/chats/${id}?messageLimit=${CHAT_MESSAGE_LOAD_LIMIT}&messageOffset=0`, { cache: "no-store" });
      if (!res.ok || activeChatIdRef.current === id) return;
      const data = (await res.json()) as ChatPage;
      const mid = data.chat.modelId || localStorage.getItem(MODEL_STORAGE_KEY) || "";
      const snap: ChatSnapshot = {
        messages: mapApiMessages(data.chat.messages, data.chat.runStatus),
        chatTitle: data.chat.title,
        incognito: Boolean(data.chat.incognito),
        updatedAt: data.chat.updatedAt,
        activityRevision: data.chat.activityRevision,
        agentId: data.chat.agentId,
        ...chatModelSettingsRef.current!.resolve(id, { modelId: mid, modelParams: Array.isArray(data.chat.modelParams) ? data.chat.modelParams : [] }, modelReadRevision),
        removedQueuedMessageIds: data.chat.removedQueuedMessageIds,
        queuedMessages: Array.isArray(data.chat.queuedMessages) ? data.chat.queuedMessages : [],
        workspaces: workspacesFromChat(data.chat),
        browserContext: normalizeBrowserContext(data.chat.browserContext, data.chat.id),
        sessionState: data.chat.sessionState || {},
        runStatus: data.chat.runStatus,
        queueMessage: data.chat.queueMessage,
        pendingQuestion: data.chat.pendingQuestion,
        runtimeMode: normalizeRuntimeMode(data.chat.runtimeMode),
        pendingApproval: data.chat.pendingApproval,
        messageOffset: data.messageOffset ?? 0,
        hasEarlierMessages: Boolean(data.hasEarlierMessages),
      };
      if (snap.incognito) return;
      chatCacheRef.current.set(id, snap);
      void writeClientChatSnapshot(chatCacheScope, id, snap);
    } catch {
      // Prefetch is opportunistic; normal chat loading remains the fallback.
    } finally {
      chatPrefetchInFlightRef.current.delete(id);
    }
  }, [chatCacheScope]);

  const loadChat = useCallback(
    async (id: string, opts?: { skipNav?: boolean; forceReload?: boolean }) => {
      setActiveSubagent(null);
      if (!opts?.skipNav) setAccountView(null);
      if (window.matchMedia("(max-width: 767px), (pointer: coarse)").matches) {
        textareaRef.current?.blur();
        setComposerFocused(false);
        setMobileKeyboardInset(0);
        mobileKeyboardBaselineRef.current = 0;
      }
      if (isMobileChatViewport()) {
        setWorkspaceFullscreen(false);
        setWorkspaceOpen(false);
      }
      setNotesOpen(false);
      setAutomationsOpen(false);
      setProjectHomeId(null);
      const alreadyActive = activeChatIdRef.current === id;
      const previousChatId = activeChatIdRef.current;
      if (!alreadyActive) {
        if (!previousChatId && !stateRef.current.incognito && draftInputLoadedRef.current) {
          saveNewChatDraft(stateRef.current.input, referencesRef.current);
        }
        persistActiveSnapshot();
        setReferences([]);
        composerPersistChatRef.current = null;
        composerDirtyUntilRef.current = 0;
        inputUpdatedAtRef.current = "";
        setQueuedState({ chatId: null, messages: [] });
        setLoadingChatId(id);
        setActiveChatId(id);
      }
      activeChatIdRef.current = id;
      chatLoadAbortRef.current?.abort();
      const controller = new AbortController();
      chatLoadAbortRef.current = controller;
      const requestId = ++chatLoadRequestRef.current;
      chatRefreshEtagRef.current.delete(id);
      const modelReadRevision = chatModelSettingsRef.current!.revision(id);
      const liveModelRevision = liveModelSnapshotRef.current;
      const resolveLoadedModel = (modelId: string, params?: ModelParamSelection[]) => {
        // Navigation and live refresh have separate requests. Do not roll the
        // picker back if live refresh already applied options during this load.
        if (liveModelRevision !== liveModelSnapshotRef.current) {
          return { modelId: stateRef.current.modelId, modelParams: stateRef.current.modelParams };
        }
        return chatModelSettingsRef.current!.resolve(id, { modelId, modelParams: Array.isArray(params) ? params : [] }, modelReadRevision);
      };
      if (!alreadyActive && activeChatIncognito && previousChatId) {
        await fetch("/api/browser", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "close", chatId: previousChatId }),
        }).catch(() => undefined);
        await fetch(`/api/chats/${previousChatId}`, { method: "DELETE" }).catch(() => undefined);
        setActiveChatIncognito(false);
        setIncognito(false);
      }
      if (activeChatIdRef.current !== id || chatLoadRequestRef.current !== requestId) return false;
      stickToBottomRef.current = true;
      userDetachedFromBottomRef.current = false;
      enteringChatRef.current = true;
      if (!opts?.skipNav) navigateChat(id);
      clearUnread(id);
      let cached = chatCacheRef.current.get(id);
      if (!cached && !opts?.forceReload && !activeChatIncognito) {
        const diskCached = await Promise.race([
          readClientChatSnapshot<ChatSnapshot>(chatCacheScope, id),
          new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 75)),
        ]);
        if (
          diskCached?.messages?.length &&
          activeChatIdRef.current === id &&
          chatLoadRequestRef.current === requestId
        ) {
          const selection = resolveLoadedModel(diskCached.modelId, diskCached.modelParams);
          cached = { ...diskCached, ...selection };
          chatCacheRef.current.set(id, cached);
        }
      }
      if (activeChatIdRef.current !== id || chatLoadRequestRef.current !== requestId) return false;
      const hasUsableCachedMessages = Boolean(cached?.messages.length);
      if (
        alreadyActive &&
        loadedChatIdsRef.current.has(id) &&
        hasUsableCachedMessages &&
        !opts?.forceReload
      ) {
        setLoadingChatId(null);
        return true;
      }

      setLoadingChatId(id);
      setBrowserError("");
      browserInputDirtyRef.current = false;
      setBrowserTabs([{ id: "browser-1", title: "New tab", url: "" }]);
      setActiveBrowserTabId("browser-1");
      setBrowserUrl("");
      setBrowserInput("");
      setActiveChatId(id);
      activeChatIdRef.current = id;
      setMessages([]);
      setMessageOffset(0);
      setHasEarlierMessages(false);
      setLoadingEarlierMessages(false);
      pendingQuestionIdRef.current = null;
      setPendingQuestion(null);
      setPendingApproval(null);
      setLiveStatus("");
      setActiveWorkspaceId(null);
      setWorkspaces([]);
      setChatTitle("Loading…");
      setBusySynced(Boolean(runtimeRef.current.get(id)));
      setPendingQuestion(null);
      setQuestionAnswers([]);
      setQuestionCustom([]);
      setQuestionCustomActive([]);

      const useChatCache = true;
      if (
        cached &&
        cached.messages.length > 0 &&
        cached.incognito !== undefined &&
        useChatCache &&
        !opts?.forceReload
      ) {
        if (chatLoadRequestRef.current !== requestId) return false;
        applySnapshot(id, cached, "cache");
        setLoadingChatId(null);
        // Soft revalidate in background without clearing UI
        void (async () => {
          try {
            const res = await fetchReadWithRetry(
              `/api/chats/${id}?messageLimit=${CHAT_MESSAGE_LOAD_LIMIT}&messageOffset=0`,
              { cache: "no-store", signal: controller.signal },
            );
            if (
              !res.ok ||
              activeChatIdRef.current !== id ||
              chatLoadRequestRef.current !== requestId
            ) return;
            const data = (await res.json()) as ChatPage;
            if (activeChatIdRef.current !== id || chatLoadRequestRef.current !== requestId) return;
            if (!acceptServerSnapshot(id, data.chat.updatedAt)) return;
            applyContextUsage(id, data);
            const mid =
              data.chat.modelId ||
              localStorage.getItem(MODEL_STORAGE_KEY) ||
              "";
            if (data.chat.activityRevision !== undefined) renderedActivityRef.current.set(id, data.chat.activityRevision);
            const serverMessages = mapApiMessages(data.chat.messages, data.chat.runStatus);
            const messages = runtimeRef.current.has(id)
              ? mergeMessages(stateRef.current.messages, serverMessages)
              : serverMessages;
            const next: ChatSnapshot = {
              messages: runtimeRef.current.has(id)
                ? mergeMessages(stateRef.current.messages, serverMessages)
                : mergeMessages(cached.messages, serverMessages),
              chatTitle: data.chat.title,
              incognito: Boolean(data.chat.incognito),
              updatedAt: data.chat.updatedAt,
        activityRevision: data.chat.activityRevision,
              agentId: data.chat.agentId,
              ...resolveLoadedModel(mid, data.chat.modelParams),
              removedQueuedMessageIds: data.chat.removedQueuedMessageIds,
              queuedMessages: Array.isArray(data.chat.queuedMessages)
                ? data.chat.queuedMessages
                : [],
              workspaces: workspacesFromChat(data.chat),
              browserContext: normalizeBrowserContext(data.chat.browserContext, id),
              sessionState: data.chat.sessionState || cached.sessionState,
              runStatus: data.chat.runStatus,
              queueMessage: data.chat.queueMessage,
              pendingQuestion: data.chat.pendingQuestion,
        runtimeMode: normalizeRuntimeMode(data.chat.runtimeMode),
        pendingApproval: data.chat.pendingApproval,
              messageOffset: cached.messageOffset,
              hasEarlierMessages: Boolean(data.hasEarlierMessages),
            };
            chatCacheRef.current.set(id, next);
            void writeClientChatSnapshot(chatCacheScope, id, next);
            if (
              activeChatIdRef.current !== id ||
              chatLoadRequestRef.current !== requestId
            ) return;
            setActiveChatIncognito(Boolean(next.incognito));
            setIncognito(Boolean(next.incognito));
            setChatTitle(next.chatTitle);
            setAgentId(next.agentId);
            if (!runtimeRef.current.has(id)) {
              stateRef.current.modelId = next.modelId;
              stateRef.current.modelParams = next.modelParams;
              setModelId(next.modelId);
              setModelParams(next.modelParams);
            }
            // A soft revalidation can finish while the foreground SSE stream
            // is still applying deltas. Keep that live state instead of
            // replacing it with the older durable snapshot.
            setMessages(() => messages);
            applyServerQueuedMessagesRef.current(id, next.queuedMessages, next.removedQueuedMessageIds);
            observeQueuedVoiceCorrections(id, serverMessages, next.incognito);
            setWorkspaces(next.workspaces);
            setBrowserTabs(next.browserContext.tabs);
            setActiveBrowserTabId(next.browserContext.activeTabId);
            const activeTab = next.browserContext.tabs.find(
              (tab) => tab.id === next.browserContext.activeTabId,
            );
            setBrowserUrl(activeTab?.url || "");
            setBrowserInput(activeTab?.url || "");
            const session = next.sessionState || {};
            setChatGoal(session.goal || "");
            setChatGoalReferences(session.goalReferences || []);
            setModeId(session.modeId || "agent");
            const serverRuntimeMode = normalizeRuntimeMode(next.runtimeMode);
            setRuntimeMode(serverRuntimeMode);
            localStorage.setItem(RUNTIME_MODE_STORAGE_KEY, serverRuntimeMode);
            setPendingApproval(next.pendingApproval ?? null);
            setActiveWorkspaceId(
              session.activeWorkspaceId && next.workspaces.some((item) => item.id === session.activeWorkspaceId)
                ? session.activeWorkspaceId
                : next.workspaces[0]?.id ?? null,
            );
            setWorkspaceTab(normalizeWorkspaceTab(session.workspaceTab));
            if (!isMobileChatViewport()) setWorkspaceOpen(Boolean(session.workspaceOpen));
            setWorkspaceWidth(
              typeof session.workspaceWidth === "number"
                ? Math.min(WORKSPACE_MAX_WIDTH, Math.max(WORKSPACE_MIN_WIDTH, session.workspaceWidth))
                : 380,
            );
            const loadedTerminalTabs = normalizeTerminalTabs(session, workspaceDefaultCwd);
            const loadedActiveTerminalTabId =
              session.activeTerminalTabId && loadedTerminalTabs.some((tab) => tab.id === session.activeTerminalTabId)
                ? session.activeTerminalTabId
                : loadedTerminalTabs[0].id;
            setTerminalTabs(loadedTerminalTabs);
            setActiveTerminalTabId(loadedActiveTerminalTabId);
            setRemoteTerminalCwd(loadedTerminalTabs.find((tab) => tab.id === loadedActiveTerminalTabId)?.cwd || workspaceDefaultCwd);
            setRemoteFileCwd(normalizeWorkDirectory(session.fileCwd || session.remoteCwd, workspaceDefaultCwd));
            const remoteInput = session.input;
            if (
              (!inputUpdatedAtRef.current && composerPersistChatRef.current !== id) ||
              shouldAcceptRemoteComposerInput({
                dirtyUntil: composerDirtyUntilRef.current,
                localUpdatedAt: inputUpdatedAtRef.current,
                remoteUpdatedAt: session.inputUpdatedAt,
                remoteInput,
              })
            ) {
              const draftInput = typeof remoteInput === "string" ? remoteInput : "";
              draftInputRef.current = draftInput;
              stateRef.current.input = draftInput;
              setInput(draftInput);
              setReferences(next.incognito ? [] : session.draftReferences ?? []);
              inputUpdatedAtRef.current = session.inputUpdatedAt || "";
              if (composerPersistChatRef.current !== id) composerDirtyUntilRef.current = 0;
              const extra = session.extraFields || {};
              const questionDraft = restoreQuestionDraft(next.pendingQuestion, extra);
              setQuestionAnswers(questionDraft.answers);
              setQuestionCustom(questionDraft.custom);
              setQuestionCustomActive(questionDraft.customActive);
            }
            composerPersistChatRef.current = id;
            pendingQuestionIdRef.current = next.pendingQuestion?.questionId ?? null;
            setPendingQuestion(next.pendingQuestion ?? null);
            setBusySynced(
              next.runStatus === "running" ||
                next.runStatus === "waiting_input" ||
                (next.runStatus === "paused" && Boolean(next.queueMessage)) ||
                next.runStatus === "waiting_for_user" ||
                Boolean(next.pendingQuestion || next.pendingApproval),
            );
          } catch {
            /* ignore */
          }
        })();
        return true;
      }

      try {
        const res = await fetchReadWithRetry(
          `/api/chats/${id}?messageLimit=${CHAT_MESSAGE_LOAD_LIMIT}&messageOffset=0`,
          { cache: "no-store", signal: controller.signal },
        );
        if (chatLoadRequestRef.current !== requestId) return false;
        if (!res.ok) {
          toast.error("Could not open chat");
          navigateChat(null, true);
          return false;
        }
        const data = (await res.json()) as ChatPage;
        if (chatLoadRequestRef.current !== requestId) return false;
        if (!acceptServerSnapshot(id, data.chat.updatedAt)) return false;
        applyContextUsage(id, data);
      const mid =
        data.chat.modelId ||
        localStorage.getItem(MODEL_STORAGE_KEY) ||
        "";
      const snap: ChatSnapshot = {
        messages: mapApiMessages(data.chat.messages, data.chat.runStatus),
        chatTitle: data.chat.title,
        incognito: Boolean(data.chat.incognito),
        updatedAt: data.chat.updatedAt,
        activityRevision: data.chat.activityRevision,
        agentId: data.chat.agentId,
        ...resolveLoadedModel(mid, data.chat.modelParams),
        removedQueuedMessageIds: data.chat.removedQueuedMessageIds,
        queuedMessages: Array.isArray(data.chat.queuedMessages)
          ? data.chat.queuedMessages
          : [],
        workspaces: workspacesFromChat(data.chat),
        browserContext: normalizeBrowserContext(data.chat.browserContext, data.chat.id),
        sessionState: data.chat.sessionState || {},
        runStatus: data.chat.runStatus,
        queueMessage: data.chat.queueMessage,
        pendingQuestion: data.chat.pendingQuestion,
        runtimeMode: normalizeRuntimeMode(data.chat.runtimeMode),
        pendingApproval: data.chat.pendingApproval,
        messageOffset: data.messageOffset ?? 0,
        hasEarlierMessages: Boolean(data.hasEarlierMessages),
      };
      chatCacheRef.current.set(data.chat.id, snap);
      if (!snap.incognito) void writeClientChatSnapshot(chatCacheScope, data.chat.id, snap);
      applySnapshot(data.chat.id, snap);
      setLoadingChatId(null);
      return true;
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return false;
        toast.error("Could not open chat");
        return false;
      } finally {
        if (chatLoadRequestRef.current === requestId) {
          setLoadingChatId(null);
        }
      }
    },
    [acceptServerSnapshot, activeChatIncognito, applyContextUsage, applySnapshot, chatCacheScope, clearUnread, navigateChat, observeQueuedVoiceCorrections, persistActiveSnapshot, saveNewChatDraft, setBusySynced, setInput, setReferences, workspaceDefaultCwd],
  );

  // Prefetch on explicit sidebar hover/focus only. Startup prefetches compete
  // with the foreground chat and block other requests on large histories.

  const loadEarlierMessages = useCallback(async () => {
    const id = activeChatIdRef.current;
    const el = messagesScrollRef.current;
    if (!id || !el || !hasEarlierMessages || earlierMessagesRequestRef.current) return;
    if (enteringChatRef.current) return;
    const controller = new AbortController();
    earlierMessagesRequestRef.current = controller;
    setLoadingEarlierMessages(true);
    setEarlierMessagesError(false);
    try {
      const nextOffset = messageOffset + CHAT_MESSAGE_LOAD_LIMIT;
      const before=stateRef.current.messages.find(message=>message.historyPosition!==undefined)?.historyPosition;
      const cursor=before===undefined ? `messageOffset=${nextOffset}` : `messageBefore=${before}`;
      const res = await fetchReadWithRetry(
        `/api/chats/${id}?messageLimit=${CHAT_MESSAGE_LOAD_LIMIT}&${cursor}`,
        { cache: "no-store", signal: controller.signal },
      );
      if (!res.ok) throw new Error("Could not load older messages");
      const data = (await res.json()) as ChatPage;
      if (controller.signal.aborted || activeChatIdRef.current !== id) return;
      const olderMessages = mapApiMessages(data.chat.messages);
      // Measure when the response arrives: the user may scroll while it loads.
      const previousHeight = el.scrollHeight;
      const previousTop = el.scrollTop;
      const viewportTop = el.getBoundingClientRect().top;
      const anchor = Array.from(el.querySelectorAll<HTMLElement>("[data-message-id]"))
        .find((node) => node.getBoundingClientRect().bottom > viewportTop);
      const anchorTop = anchor?.getBoundingClientRect().top;
      earlierMessagesAnchorRef.current = anchor && anchorTop !== undefined ? { node: anchor, top: anchorTop, root: el } : null;
      setMessages((current) => prependMessages(current, olderMessages));
      setMessageOffset(data.messageOffset ?? nextOffset);
      setHasEarlierMessages(Boolean(data.hasEarlierMessages));
      const restoreReadingPosition = (remainingFrames: number) => {
        if (controller.signal.aborted || activeChatIdRef.current !== id || messagesScrollRef.current !== el) return;
        // Offscreen rows use content-visibility and estimated heights. Track a
        // visible row across the prepend, then settle the next layout frames.
        el.scrollTop = anchor?.isConnected && anchorTop !== undefined
          ? anchoredTranscriptScrollTop(el.scrollTop, anchor.getBoundingClientRect().top, anchorTop)
          : previousTop + el.scrollHeight - previousHeight;
        lastMessageScrollTopRef.current = el.scrollTop;
        if (remainingFrames > 0 && anchor?.isConnected) window.requestAnimationFrame(() => restoreReadingPosition(remainingFrames - 1));
      };
      window.requestAnimationFrame(() => restoreReadingPosition(2));
    } catch {
      if (!controller.signal.aborted && activeChatIdRef.current === id) setEarlierMessagesError(true);
    } finally {
      if (earlierMessagesRequestRef.current === controller) {
        earlierMessagesRequestRef.current = null;
        setLoadingEarlierMessages(false);
      }
    }
  }, [hasEarlierMessages, messageOffset]);
  const loadEarlierMessagesRef = useRef(loadEarlierMessages);
  loadEarlierMessagesRef.current = loadEarlierMessages;

  // Observe the actual top of the transcript, including scrolls whose pinning
  // action is "ignore" and the first message render after an empty chat.
  useEffect(() => {
    const root = messagesScrollRef.current;
    const sentinel = earlierMessagesSentinelRef.current;
    if (!root || !sentinel || earlierMessagesError) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting && shouldLoadEarlierMessages({
        scrollTop: root.scrollTop,
        hasEarlierMessages,
        loading: Boolean(earlierMessagesRequestRef.current),
        enteringChat: enteringChatRef.current,
        userDetached: userDetachedFromBottomRef.current,
      })) void loadEarlierMessagesRef.current();
    }, { root, threshold: 0 });
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [accountView, calendarOpen, activeChatId, paneKey, loadingChatId, isEmpty, notesOpen, automationsOpen, projectHomeId, hasEarlierMessages, showScrollDown, earlierMessagesError]);

  // Older pages are fetched only when the reader scrolls up or requests them.

  async function openSearchResult(chatId: string, messageId?: string) {
    setHighlightedMessageId(messageId || null);
    await loadChat(chatId);
  }

  function exportCurrentChat() {
    const snapshot = stateRef.current;
    const lines = [`# ${snapshot.chatTitle}`, ""];
    for (const message of snapshot.messages) {
      lines.push(`## ${message.role}`, "", message.content || "(no text)", "");
    }
    const blob = new Blob([lines.join("\n")], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${snapshot.chatTitle.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").slice(0, 64) || "chat"}.md`;
    link.click();
    URL.revokeObjectURL(url);
  }

  function persistModelParamsByModel(next: Record<string, ModelParamSelection[]>) {
    setModelParamsByModel(next);
    void fetch("/api/preferences", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ modelParamsByModel: next }),
    });
  }

  function rememberedParamsForModel(
    id: string,
    fallback: ModelParamSelection[] = modelForSelection(models, id)?.defaultParams ?? [],
  ) {
    if (Object.prototype.hasOwnProperty.call(modelParamsByModel, id)) {
      return modelParamsByModel[id] || [];
    }
    if (typeof window !== "undefined" && localStorage.getItem(MODEL_STORAGE_KEY) === id) {
      try {
        const saved = JSON.parse(localStorage.getItem(PARAMS_STORAGE_KEY) || "null");
        if (Array.isArray(saved)) return saved as ModelParamSelection[];
      } catch {
        // Fall back to the model's declared defaults if local storage is malformed.
      }
    }
    return fallback;
  }

  function updateDefaultModel(nextId: string) {
    if (!nextId) return;
    const nextParams = rememberedParamsForModel(nextId);
    const nextMap = { ...modelParamsByModel, [nextId]: nextParams };
    const providerId = parseModelKey(nextId).providerKey;
    const parsedAccount = parseModelKey(nextId);
    const accountKey = parsedAccount.connectionId ? providerId + ":" + parsedAccount.connectionId : providerId;
    const nextLastModelByProvider = { ...lastModelByProvider, [providerId]: nextId, [accountKey]: nextId };
    setLastModelByProvider(nextLastModelByProvider);
    setDefaultModelId(nextId);
    setDefaultModelParams(nextParams);
    persistModelParamsByModel(nextMap);
    if (!activeChatIdRef.current) {
      setModelId(nextId);
      setModelParams(nextParams);
      localStorage.setItem(MODEL_STORAGE_KEY, nextId);
      localStorage.setItem(PARAMS_STORAGE_KEY, JSON.stringify(nextParams));
    }
    void fetch("/api/preferences", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        modelId: nextId,
        modelParams: nextParams,
        lastModelByProvider: nextLastModelByProvider,
      }),
    });
  }

  function updateDefaultModelParams(next: ModelParamSelection[]) {
    const nextMap = defaultModelId
      ? { ...modelParamsByModel, [defaultModelId]: next }
      : modelParamsByModel;
    setDefaultModelParams(next);
    if (subagentModelId === defaultModelId) setSubagentModelParams(next);
    persistModelParamsByModel(nextMap);
    if (!activeChatIdRef.current) {
      setModelParams(next);
      localStorage.setItem(PARAMS_STORAGE_KEY, JSON.stringify(next));
    }
    void fetch("/api/preferences", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        modelParams: next,
      }),
    });
  }

  function updateSubagentModelParams(next: ModelParamSelection[]) {
    setSubagentModelParams(next);
    if (!subagentModelId) return;
    persistModelParamsByModel({ ...modelParamsByModel, [subagentModelId]: next });
  }

  async function selectChain(chain: ModelChain) {
    if (projectModel || loadingChatId || chainSelectionBusyRef.current) return;
    chainSelectionBusyRef.current = true; setChainSelectionBusy(true);
    try {
      const chatId = await ensureChatId();
      if (!chatId) return;
      const step = chain.steps[0];
      await saveChatModelSelection(chatId, { ...step, modelChainId: chain.id }, { modelId: stateRef.current.modelId, modelParams: stateRef.current.modelParams });
      chatModelChain.refresh();
    } catch (error) { toast.error(error instanceof Error ? error.message : "Could not select model chain."); }
    finally { chainSelectionBusyRef.current = false; setChainSelectionBusy(false); }
  }

  async function selectModel(nextId: string) {
    if (projectModel || loadingChatId || chainSelectionBusyRef.current) return;
    if (!nextId || nextId === modelId && !chatModelChain.chain) return;
    const selectedChatId = activeChatIdRef.current;
    if (selectedChatId) {
      const current = stateRef.current;
      await saveChatModelSelection(selectedChatId,
        { modelId: nextId, modelParams: modelForSelection(models, nextId)?.defaultParams ?? [], ...(chatModelChain.chain ? { modelChainId: null } : {}) },
        { modelId: current.modelId, modelParams: current.modelParams });
      chatModelChain.refresh();
      return;
    }
    const chatId = activeChatIdRef.current;
    const chatVersion = chatLoadRequestRef.current;
    const previous = modelSelectionRequestRef.current;
    const request = {
      version: (previous?.version ?? 0) + 1,
      chatId,
      chatVersion,
      pending: true,
      confirmed: previous?.pending && previous.chatId === chatId && previous.chatVersion === chatVersion
        ? previous.confirmed
        : { modelId, modelParams },
    };
    modelSelectionRequestRef.current = request;
    const isCurrent = () => modelSelectionRequestRef.current?.version === request.version
      && activeChatIdRef.current === chatId && chatLoadRequestRef.current === chatVersion;
    const applySelection = (id: string, params: ModelParamSelection[]) => {
      setModelId(id);
      setModelParams(params);
      localStorage.setItem(MODEL_STORAGE_KEY, id);
      localStorage.setItem(PARAMS_STORAGE_KEY, JSON.stringify(params));
    };
    const nextMap = { ...modelParamsByModel };
    if (modelId) nextMap[modelId] = modelParams;
    const nextParams = Object.prototype.hasOwnProperty.call(nextMap, nextId)
      ? nextMap[nextId] || []
      : modelForSelection(models, nextId)?.defaultParams ?? [];
    nextMap[nextId] = nextParams;
    const providerId = parseModelKey(nextId).providerKey;
    const parsedAccount = parseModelKey(nextId);
    const accountKey = parsedAccount.connectionId ? providerId + ":" + parsedAccount.connectionId : providerId;
    const nextLastModelByProvider = { ...lastModelByProvider, [providerId]: nextId, [accountKey]: nextId };
    applySelection(nextId, nextParams);
    try {
      let confirmedId = nextId;
      let confirmedParams = nextParams;
      if (chatId) {
        const response = await fetch(`/api/chats/${chatId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ modelId: nextId, modelParams: nextParams }),
        });
        if (!response.ok) throw new Error("Could not save model selection");
        const data = await response.json();
        if (!isCurrent()) return;
        if (typeof data.chat?.modelId !== "string" || !data.chat.modelId || !Array.isArray(data.chat.modelParams)) {
          throw new Error("Invalid model selection response");
        }
        confirmedId = data.chat.modelId;
        confirmedParams = data.chat.modelParams;
      }
      if (!isCurrent()) return;
      request.confirmed = { modelId: confirmedId, modelParams: confirmedParams };
      request.pending = false;
      applySelection(confirmedId, confirmedParams);
      nextMap[confirmedId] = confirmedParams;
      const confirmedAccount = parseModelKey(confirmedId);
      nextLastModelByProvider[confirmedAccount.providerKey] = confirmedId;
      nextLastModelByProvider[confirmedAccount.connectionId ? confirmedAccount.providerKey + ":" + confirmedAccount.connectionId : confirmedAccount.providerKey] = confirmedId;
      setModelParamsByModel(nextMap);
      setLastModelByProvider(nextLastModelByProvider);
      void fetch("/api/preferences", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          modelParamsByModel: nextMap,
          lastModelByProvider: nextLastModelByProvider,
        }),
      }).then((response) => {
        if (!response.ok) throw new Error("Could not save model preferences");
      }).catch(() => {
        if (isCurrent()) toast.error("Could not save model preferences");
      });
    } catch (error) {
      if (!isCurrent()) return;
      request.pending = false;
      applySelection(request.confirmed.modelId, request.confirmed.modelParams);
      toast.error(error instanceof Error ? error.message : "Could not save model selection");
    }
  }

  useEffect(() => {
    void refreshStatus();
    const t = setInterval(() => void refreshStatus(), 30000);
    return () => clearInterval(t);
  }, [refreshStatus]);

  useEffect(() => {
    if (!authed) return;
    let cancelled = false;
    const loadRemoteHostnames = async () => {
      try {
        const response = await fetch("/api/remote-clients", { cache: "no-store" });
        if (!response.ok) return;
        const data = (await response.json()) as {
          clients?: Array<{ id: string; hostname?: string; name?: string; os?: string }>;
        };
        if (!cancelled) setRemoteHostnames(remoteClientHostnameMap(data.clients || []));
      } catch {
        // Tool chips still render without hostname prefixes.
      }
    };
    void loadRemoteHostnames();
    const timer = window.setInterval(() => void loadRemoteHostnames(), 60_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [authed]);

  useEffect(() => {
    if (!authed) return;
    void loadModes();
    void loadMemories();
    void loadModels();
  }, [authed, loadChats, loadMemories, loadModes, loadModels]);

  useEffect(() => {
    if (!authed) return;
    const currentUrl = new URLSearchParams(window.location.search);
    if (routeChatId !== currentUrl.get("c") || routeView !== currentUrl.get("view")) return;
    const current = activeChatIdRef.current;
    const routeProjectId = parseProjectRouteId(routeChatId);
    if (routeChatId === "calendar") {
      persistActiveSnapshot();setAccountView(null);setNotesOpen(false);setAutomationsOpen(false);setWorkspaceOpen(false);setMobileNavOpen(false);
    } else if (routeChatId === "automations" || routeView === "automations") {
      setAccountView(null);
      setAutomationsOpen(true);
      setNotesOpen(false);
      setWorkspaceOpen(false);
      persistActiveSnapshot();
        setActiveChatId(null);
        activeChatIdRef.current = null;
        setProjectHomeId(null);
    } else if (routeProjectId) {
      setSidebarAllProjects(false);
      setAutomationsOpen(false);
      setNotesOpen(false);
      setWorkspaceOpen(false);
      setWorkspaceFullscreen(false);
      persistActiveSnapshot();
      setActiveChatId(null);
      activeChatIdRef.current = null;
      setProjectHomeId(routeProjectId);
      draftProjectIdRef.current = routeProjectId;
      setDraftProjectId(routeProjectId);
    } else if (routeChatId === "notes") {
      if (suppressNotesRouteRef.current) return;
      setAccountView(null);
      setNotesOpen(true);
      setAutomationsOpen(false);
      setWorkspaceOpen(false);
    } else if (routeChatId) {
      suppressNotesRouteRef.current = false;
      setNotesOpen(false);
      setAutomationsOpen(false);
      if (current !== routeChatId) {
        void loadChat(routeChatId, { skipNav: true });
      }
    } else {
      suppressNotesRouteRef.current = false;
      if (current && !activeChatIncognito && !notesOpen && !automationsOpen) {
        openDraft({ skipNav: true });
      }
    }
  }, [activeChatIncognito, authed, automationsOpen, loadChat, notesOpen, openDraft, persistActiveSnapshot, routeChatId, routeView]);

  const refreshActiveChatFromServer = useCallback(async (chatId: string) => {
    // Durable checkpoints are the same path a reload uses. Keep applying them
    // on the sending device too; mergeMessages preserves in-flight tokens.
    const settings = chatModelSettingsRef.current;
    if (!settings) return;
    const loadRequest = chatLoadRequestRef.current;
    const isCurrent = () => chatModelSettingsRef.current === settings
      && activeChatIdRef.current === chatId && chatLoadRequestRef.current === loadRequest;
    await chatRefreshQueueRef.current(chatId, async () => {
      if (document.visibilityState === "hidden" || !isCurrent()) return;
      const modelReadRevision = settings.revision(chatId);
      try {
        const previousEtag = chatRefreshEtagRef.current.get(chatId);
        const res = await fetchReadWithRetry(
          `/api/chats/${chatId}?messageLimit=${CHAT_MESSAGE_LOAD_LIMIT}&messageOffset=0`,
          { cache: "no-store", headers: previousEtag ? { "If-None-Match": previousEtag } : undefined },
        );
        if (!res.ok || !isCurrent()) return;
        const data = (await res.json()) as ChatPage;
        if (!isCurrent()) return;
        const etag = res.headers.get("etag");
        const activityChanged = chatProgramEventsChanged(stateRef.current.messages, data.chat.messages);
        // Queue/model/session writes deliberately keep the sidebar timestamp.
        // A new ETag still represents a new durable snapshot of those fields.
        const metadataChanged = Boolean(etag && etag !== previousEtag);
        if (!acceptServerSnapshot(chatId, data.chat.updatedAt, !activityChanged && !metadataChanged)) return;
        applyContextUsage(chatId, data);
        const liveRun = runtimeRef.current.has(chatId);
        const modelSnapshotAccepted = !liveRun && settings.acceptsSnapshot(chatId, modelReadRevision);
        if (data.chat.modelId && modelSnapshotAccepted) {
          liveModelSnapshotRef.current++;
          const params = data.chat.modelParams ?? [];
          stateRef.current.modelId = data.chat.modelId;
          stateRef.current.modelParams = params;
          setModelId(data.chat.modelId);
          setModelParams(params);
        }
        // Do not let a 304 hide options that this read did not apply.
        if (etag && (!data.chat.modelId || modelSnapshotAccepted)) {
          chatRefreshEtagRef.current.set(chatId, etag);
          if (chatRefreshEtagRef.current.size > 32) {
            chatRefreshEtagRef.current.delete(chatRefreshEtagRef.current.keys().next().value!);
          }
        }
        if (data.chat.activityRevision !== undefined) renderedActivityRef.current.set(chatId, data.chat.activityRevision);
        setChatTitle(data.chat.title);
        setMessages((current) => mergeMessages(current, mapApiMessages(data.chat.messages, data.chat.runStatus)));
        applyServerQueuedMessagesRef.current(chatId, Array.isArray(data.chat.queuedMessages) ? data.chat.queuedMessages : [], data.chat.removedQueuedMessageIds);
        observeQueuedVoiceCorrections(chatId, data.chat.messages, data.chat.incognito);
        const serverModeId = data.chat.sessionState?.modeId || "agent";
        setChatGoal(data.chat.sessionState?.goal || "");
        setChatGoalReferences(data.chat.sessionState?.goalReferences || []);
        setModeId(serverModeId);
        if (typeof window !== "undefined") localStorage.setItem(MODE_STORAGE_KEY, serverModeId);
        const serverRuntimeMode = normalizeRuntimeMode(data.chat.runtimeMode);
        setRuntimeMode(serverRuntimeMode);
        localStorage.setItem(RUNTIME_MODE_STORAGE_KEY, serverRuntimeMode);
        const serverWorkspaces = workspacesFromChat(data.chat);
        setWorkspaces((current) => {
          const localById = new Map(current.map((item) => [item.id, item]));
          return serverWorkspaces.map((item) =>
            mergeIncomingWorkspace(item, localById.get(item.id), workspaceDraftChangesRef.current.get(item.id)),
          );
        });
        setActiveWorkspaceId((current) =>
          current && serverWorkspaces.some((item) => item.id === current)
            ? current
            : serverWorkspaces[0]?.id ?? null,
        );
        const waitingForInput =
          data.chat.runStatus === "waiting_input" ||
          data.chat.runStatus === "waiting_for_user" ||
          Boolean(data.chat.pendingQuestion || data.chat.pendingApproval);
        const previousQuestionId = pendingQuestionIdRef.current;
        pendingQuestionIdRef.current = data.chat.pendingQuestion?.questionId ?? null;
        setPendingQuestion(data.chat.pendingQuestion ?? null);
        setPendingApproval(data.chat.pendingApproval ?? null);
        if (
          data.chat.pendingQuestion &&
          data.chat.pendingQuestion.questionId !== previousQuestionId
        ) {
          setQuestionAnswers(restoreQuestionDraft(data.chat.pendingQuestion, data.chat.sessionState?.extraFields).answers);
          setQuestionCustom(restoreQuestionDraft(data.chat.pendingQuestion, data.chat.sessionState?.extraFields).custom);
          setQuestionCustomActive(restoreQuestionDraft(data.chat.pendingQuestion, data.chat.sessionState?.extraFields).customActive);
        }
        setBusySynced(
          runtimeRef.current.has(chatId) ||
            data.chat.runStatus === "running" ||
            waitingForInput,
        );
        setLiveStatus(data.chat.queueMessage || "");
        if (data.chat.pendingQuestion?.questionId &&
            notifiedQuestionRef.current !== data.chat.pendingQuestion.questionId) {
          notifiedQuestionRef.current = data.chat.pendingQuestion.questionId;
          const questions = data.chat.pendingQuestion.questions;
          notifyAttentionRef.current(
            chatId,
            data.chat.pendingQuestion.questionId,
            questions.length === 1
              ? questions[0].question
              : `${questions.length} questions need your input.`,
          );
        }
      } catch {
        /* EventSource replay or the disconnected fallback will retry. */
      }
    });
  }, [acceptServerSnapshot, applyContextUsage, observeQueuedVoiceCorrections, setBusySynced]);

  useEffect(() => {
    if (!authed) return;
    const pendingChatSync = pendingChatSyncRef.current;
    const source = new EventSource("/api/chats/events");
    const scheduleRefresh = () => {
      if (chatSyncRefreshTimerRef.current !== null) return;
      chatSyncRefreshTimerRef.current = window.setTimeout(() => {
        chatSyncRefreshTimerRef.current = null;
        const pending = new Map(pendingChatSync);
        pendingChatSync.clear();
        void loadChats();
        const current = activeChatIdRef.current;
        if (!current) return;
        const kind = pending.get(current);
        if (!kind) return;
        if (kind === "deleted") {
          void openDraft();
          return;
        }
        void refreshActiveChatFromServer(current);
      }, 80);
    };
    const onReady = () => {
      chatSyncConnectedRef.current = true;
      const current = activeChatIdRef.current;
      if (current) pendingChatSync.set(current, "updated");
      scheduleRefresh();
    };
    const onChat = (raw: Event) => {
      try {
        const payload = JSON.parse((raw as MessageEvent<string>).data) as {
          chatId?: string;
          kind?: "created" | "updated" | "deleted";
        };
        if (!payload.chatId) return;
        pendingChatSync.set(payload.chatId, payload.kind || "updated");
        scheduleRefresh();
      } catch {
        // A malformed event is ignored; its durable cursor will still advance.
      }
    };
    source.onopen = () => { chatSyncConnectedRef.current = true; };
    source.onerror = () => { chatSyncConnectedRef.current = false; };
    source.addEventListener("ready", onReady);
    source.addEventListener("chat", onChat);
    return () => {
      chatSyncConnectedRef.current = false;
      source.close();
      if (chatSyncRefreshTimerRef.current !== null) {
        window.clearTimeout(chatSyncRefreshTimerRef.current);
        chatSyncRefreshTimerRef.current = null;
      }
      pendingChatSync.clear();
    };
  }, [authed, loadChats, openDraft, refreshActiveChatFromServer]);

  useEffect(() => {
    if (!authed || !activeChatId || loadingChatId) return;
    const currentChatRunsRemotely = chats.some(
      (chat) => chat.id === activeChatId &&
        (chat.runStatus === "running" || chat.runStatus === "waiting_input" || chat.runStatus === "waiting_for_user"),
    );
    const pendingTeamActivity = projectedTranscript.some(item =>
      item.kind === "team-activity" ? item.activities.some(activity => activity.status === "queued" || activity.status === "running")
        : item.kind === "team-review" && ["queued", "running", "switching", "waiting_input", "waiting_for_user"].includes(item.status),
    );
    const liveSnapshot =
      currentChatRunsRemotely ||
      busy ||
      pendingTeamActivity ||
      Boolean(activeChatId && runningChatIds.includes(activeChatId));
    const interval = window.setInterval(() => {
      if (document.visibilityState === "hidden") return;
      if (chatSyncConnectedRef.current && !liveSnapshot) return;
      void refreshActiveChatFromServer(activeChatId);
    }, liveSnapshot ? 2000 : 15000);
    return () => window.clearInterval(interval);
  }, [activeChatId, authed, busy, chats, loadingChatId, projectedTranscript, refreshActiveChatFromServer, runningChatIds]);

  useEffect(() => {
    if (!authed) return;
    const refresh = () => {
      if (document.visibilityState === "hidden") return;
      void loadChats();
      const current = activeChatIdRef.current;
      if (current) void refreshActiveChatFromServer(current);
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [authed, loadChats, refreshActiveChatFromServer]);

  useEffect(() => {
    const current = activeChatIdRef.current;
    if (!authed || !current || stateRef.current.loadingChatId || runningChatIds.includes(current)) return;
    // Catch up on model options skipped while a local stream owned the chat.
    void refreshActiveChatFromServer(current);
  }, [authed, refreshActiveChatFromServer, runningChatIds]);

  useEffect(() => {
    if (!authed) return;
    const hasActiveRun = chats.some((chat) =>
      ["running", "waiting_input", "waiting_for_user"].includes(chat.runStatus || ""),
    );
    const interval = window.setInterval(() => {
      if (document.visibilityState === "hidden") return;
      if (chatSyncConnectedRef.current) return;
      void loadChats();
    }, hasActiveRun ? CHAT_LIST_POLL_ACTIVE_MS : CHAT_LIST_POLL_IDLE_MS);
    return () => window.clearInterval(interval);
  }, [authed, chats, loadChats]);

  useEffect(() => {
    const openLinkedUrl = (event: Event) => {
      workspaceLinkRequestRef.current += 1;
      const url = (event as CustomEvent<unknown>).detail;
      if (typeof url !== "string" || !/^https?:\/\//i.test(url)) return;
      if (!browserEnabled) return;
      setWorkspaceTab("browser");
      setWorkspaceOpen(true);
      openBrowserTabRef.current(url);
    };
    const openLinkedReference = async (event: Event) => {
      const reference = (event as CustomEvent<ReferenceItem>).detail;
      if (!reference?.kind || !reference.id) return;

      if (reference.kind === "skill") {
        setLinkedSkillId(reference.id);
        setMobileNavOpen(false);
        setWorkspaceOpen(false);
        setAccountView("agent-hub");
        return;
      }
      if (reference.kind === "device") {
        setSettingsTab("devices");
        setSettingsSectionRequest("settings-remote-clients");
        openAccountPage("settings");
        return;
      }
      if(reference.kind==="automation"){window.dispatchEvent(new CustomEvent("ai-chat:open-automations",{detail:{id:reference.id}}));return;}
      if(reference.kind==="calendar-event"){window.dispatchEvent(new CustomEvent("ai-chat:open-calendar-event",{detail:{id:reference.id}}));return;}
      const targetChatId =
        reference.chatId ||
        (reference.kind === "chat" ? reference.id : undefined);
      if (reference.kind === "canvas" || reference.kind === "plan") {
        window.dispatchEvent(new CustomEvent("ai-chat:open-workspace", {
          detail: { type: reference.kind, id: reference.id, chatId: targetChatId },
        }));
        return;
      }
      workspaceLinkRequestRef.current += 1;
      if (targetChatId && targetChatId !== activeChatIdRef.current) {
        const opened = await loadChat(targetChatId);
        if (!opened) return;
      }

      if (reference.kind === "chat") return;
      if (reference.kind === "issue") {
        window.dispatchEvent(new CustomEvent("ai-chat:open-issue", { detail: { id: reference.id } }));
        return;
      }
      if (reference.kind === "note") {
        suppressNotesRouteRef.current = false;
        setWorkspaceOpen(false);
        setWorkspaceFullscreen(false);
        setAccountView(null);
        setAutomationsOpen(false);
        setMobileNavOpen(false);
        setNotesOpen(true);
        setFocusedNoteId(null);
        window.setTimeout(() => setFocusedNoteId(reference.id), 0);
        navigateChat("notes");
        return;
      }
      if (reference.kind === "browser" && reference.path) {
        if (!browserEnabled) return;
        navigateBrowserRef.current(reference.path);
        setWorkspaceTab("browser");
        setWorkspaceOpen(true);
        return;
      }
      if (reference.kind === "terminal") {
        const terminalId = reference.id.split(":").at(-1);
        const terminal = terminalTabs.find((tab) => tab.id === terminalId);
        if (terminal) setActiveTerminalTabId(terminal.id);
        setWorkspaceTab("terminal");
        setWorkspaceOpen(true);
        return;
      }
      if (reference.kind === "file" && !targetChatId && reference.target === "server" && reference.path?.startsWith("/")) {
        window.dispatchEvent(new CustomEvent("ai-chat:open-file", { detail: { path: reference.path } }));
        return;
      }
      if (reference.kind === "file" && targetChatId) {
        const response = await fetchReadWithRetry(
          `/api/chats/${targetChatId}?messageLimit=100&messageOffset=0`,
          { cache: "no-store" },
        );
        if (!response.ok) return;
        const data = (await response.json()) as { chat?: Chat };
        const attachmentId = reference.id.split(":").at(-1);
        const attachment = data.chat?.messages
          .flatMap((message) => message.attachments || [])
          .find((item) => item.id === attachmentId || item.name === reference.label);
        if (attachment) {
          setActiveAttachment({ attachment, chatId: targetChatId });
        } else if(reference.target==="server" && reference.path?.startsWith("/")) {
          window.dispatchEvent(new CustomEvent("ai-chat:open-file",{detail:{path:reference.path}}));
        } else {
          setWorkspaceTab("files");setWorkspaceOpen(true);
        }
        return;
      }
      if (reference.kind === "memory") {
        setWorkspaceTab("memory");
        setWorkspaceOpen(true);
      }
    };
    const openLinkedWorkspace = async (event: Event) => {
      const detail = (event as CustomEvent<{ type?: string; id?: string; chatId?: string }>).detail;
      if (!detail?.id || (detail.type !== "plan" && detail.type !== "canvas")) return;
      const requestId = ++workspaceLinkRequestRef.current;
      const sourceChatId = activeChatIdRef.current;
      const contextChatId = detail.chatId || sourceChatId;
      let workspace = sourceChatId && contextChatId === sourceChatId
        ? workspaces.find((item) => item.id === detail.id && item.type === detail.type)
        : undefined;
      try {
        if (!workspace) {
          const params = new URLSearchParams({ kind: detail.type, id: detail.id });
          if (contextChatId) params.set("chatId", contextChatId);
          let response = await fetchReadWithRetry(`/api/internal-workspace?${params}`, { cache: "no-store" });
          // A pasted link may point to another owned chat. Explicit references
          // retain their chat context, including repeated legacy canvas IDs.
          if (response.status === 404 && contextChatId && !detail.chatId) {
            params.delete("chatId");
            response = await fetchReadWithRetry(`/api/internal-workspace?${params}`, { cache: "no-store" });
          }
          if (requestId !== workspaceLinkRequestRef.current || activeChatIdRef.current !== sourceChatId) return;
          if (!response.ok) throw new Error("Workspace unavailable");
          const data = await response.json() as { chatId: string; workspace: WorkspaceItem };
          if (requestId !== workspaceLinkRequestRef.current || activeChatIdRef.current !== sourceChatId) return;
          if (data.chatId !== activeChatIdRef.current) {
            if (!(await loadChat(data.chatId, { forceReload: true }))) return;
          }
          if (requestId !== workspaceLinkRequestRef.current || activeChatIdRef.current !== data.chatId) return;
          workspace = data.workspace;
          const linkedWorkspace = workspace;
          setWorkspaces((current) => {
            const previous = current.find((item) => item.id === linkedWorkspace.id);
            const merged = mergeIncomingWorkspace(linkedWorkspace, previous, data.chatId === sourceChatId ? workspaceDraftChangesRef.current.get(linkedWorkspace.id) : undefined);
            return previous ? current.map((item) => item.id === merged.id ? merged : item) : [...current, merged];
          });
        }
        setAccountView(null);
        setNotesOpen(false);
        setAutomationsOpen(false);
        setProjectHomeId(null);
        setMobileNavOpen(false);
        navigateChat(activeChatIdRef.current);
        setActiveWorkspaceId(workspace.id);
        setWorkspaceTab(detail.type);
        setWorkspaceOpen(true);
      } catch {
        if (requestId === workspaceLinkRequestRef.current) toast.error("Could not open this workspace. It may have been deleted or is unavailable.");
      }
    };
    const openLinkedFile = (event: Event) => {
      workspaceLinkRequestRef.current += 1;
      const detail = (event as CustomEvent<WorkspaceFileRequest>).detail;
      if (!detail || typeof detail.path !== "string") return;
      const diff = detail.diff?.file?.path === detail.path ? detail.diff : undefined;
      const location = diff || detail.path === "/" ? { path: detail.path } : parseWorkspaceFileLink(workspaceFileHref(detail));
      if (!location) return;
      setWorkspaceFileRequest((previous) => ({ ...location, diff, changes: parseFileChangeRanges(detail.changes), id: (previous?.id || 0) + 1 }));
      setWorkspaceTab("files");
      setWorkspaceOpen(true);
    };
    const openLinkedNote = (event: Event) => {
      const detail = (event as CustomEvent<{ id?: string; chatId?: string; blockId?: string }>).detail;
      if (!detail?.id) return;
      void openLinkedReference(new CustomEvent("ai-chat:open-reference", {
        detail: {
          kind: "note",
          id: detail.id,
          label: "Note",
          chatId: detail.chatId,
        } satisfies ReferenceItem,
      })).then(() => {
        if (!detail.blockId || !/^[A-Za-z0-9_-]+$/.test(detail.blockId)) return;
        window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search + "#note-" + encodeURIComponent(detail.id!) + "/block-" + encodeURIComponent(detail.blockId));
        window.dispatchEvent(new CustomEvent("metis:open-note-block", { detail: { id: detail.id, blockId: detail.blockId } }));
      });
    };
    const openLinkedIssue = (event: Event) => {
      const id = (event as CustomEvent<{ id?: string }>).detail?.id;
      if (typeof id !== "string" || !id.trim()) return;
      setFocusedNoteId(null);
      setAccountView(null);
      setNotesOpen(true);
      setAutomationsOpen(false);
      setWorkspaceOpen(false);
      setMobileNavOpen(false);
      navigateChat("notes");
      window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search + "#issue-" + encodeURIComponent(id));
    };
    const openLinkedAutomation = (event: Event) => {
      workspaceLinkRequestRef.current += 1;
      const detail = (event as CustomEvent<{ id?: string }>).detail;
      const id = typeof detail?.id === "string" && detail.id.trim() ? detail.id.trim() : null;
      persistActiveSnapshot();
        setActiveChatId(null);
        activeChatIdRef.current = null;
        setProjectHomeId(null);
      setFocusedAutomationId(id);
      setAccountView(null);
      setAutomationsOpen(true);
      setNotesOpen(false);
      setWorkspaceOpen(false);
      setMobileNavOpen(false);
      navigateChat("automations");
    };
    const openLinkedCalendarEvent=(event:Event)=>{
      const id=(event as CustomEvent<{id?:unknown}>).detail?.id;
      if(typeof id!=="string"||!id.trim()||id.length>200)return;
      workspaceLinkRequestRef.current+=1;persistActiveSnapshot();
      setProjectHomeId(null);setAccountView(null);setNotesOpen(false);setAutomationsOpen(false);setWorkspaceOpen(false);setMobileNavOpen(false);
      navigateChat("calendar");
      window.history.replaceState(window.history.state,"","/?c=calendar#event-"+encodeURIComponent(id));
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    };
    window.addEventListener("ai-chat:open-calendar-event",openLinkedCalendarEvent);
    window.addEventListener("ai-chat:open-browser", openLinkedUrl);
    window.addEventListener("ai-chat:open-reference", openLinkedReference);
    window.addEventListener("ai-chat:open-workspace", openLinkedWorkspace);
    window.addEventListener("ai-chat:open-file", openLinkedFile);
    window.addEventListener("ai-chat:open-note", openLinkedNote);
    window.addEventListener("ai-chat:open-issue", openLinkedIssue);
    window.addEventListener("ai-chat:open-automations", openLinkedAutomation);
    return () => {
      window.removeEventListener("ai-chat:open-calendar-event",openLinkedCalendarEvent);
      window.removeEventListener("ai-chat:open-browser", openLinkedUrl);
      window.removeEventListener("ai-chat:open-reference", openLinkedReference);
      window.removeEventListener("ai-chat:open-workspace", openLinkedWorkspace);
      window.removeEventListener("ai-chat:open-file", openLinkedFile);
      window.removeEventListener("ai-chat:open-note", openLinkedNote);
      window.removeEventListener("ai-chat:open-issue", openLinkedIssue);
      window.removeEventListener("ai-chat:open-automations", openLinkedAutomation);
    };
  }, [activeChatId, browserEnabled, loadChat, messageOffset, navigateChat, openDraft, persistActiveSnapshot, terminalTabs, workspaces]);

  useEffect(() => {
    if (!authed) return;
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      const modifier = event.ctrlKey || event.metaKey;
      const key = String(event.key ?? "").toLowerCase();
      const target = event.target as HTMLElement | null;
      if (target?.closest("[data-browser-viewport]")) return;
 if (event.shiftKey && key === "tab") {
 const inComposer = Boolean(target?.closest(".composer-input-area, .rich-composer-input"));
 const isEditable =
 Boolean(target?.isContentEditable) ||
 target?.tagName === "INPUT" ||
 target?.tagName === "TEXTAREA";
 if (isEditable && !inComposer) return;
 event.preventDefault();
 if (modes.length) {
 const index = Math.max(0, modes.findIndex((mode) => mode.id === modeId));
 const nextMode = modes[(index + 1) % modes.length];
 if (nextMode) void selectModeRef.current(nextMode.id);
 }
 return;
 }
      if (isDocumentFindShortcut(event)) {
        if (target?.closest("[role=dialog]")) return;
        const scope = notesOpen ? document.querySelector("[data-notes-workspace]:not([data-embedded])")
          : workspaceOpen && !accountView && !automationsOpen && !target?.closest(".composer-input-area, [data-chat-find]")
            ? document.querySelector("[data-workspace-document-find]") : null;
        if (requestDocumentFind(scope, target)) {
          event.preventDefault();
          setFindOpen(false);
          return;
        }
        // Monaco's own shortcut is still available for focused diff views.
        if (target?.closest(".monaco-editor")) return;
        event.preventDefault();
        if (notesOpen) {
          window.dispatchEvent(new Event("ai-chat:focus-notes-search"));
          return;
        }
        setFindOpen(true);
        window.setTimeout(() => findInputRef.current?.focus(), 0);
        return;
      }
      if (findOpen && key === "escape") {
        event.preventDefault();
        setFindOpen(false);
        return;
      }
      if (findOpen && key === "enter") {
        event.preventDefault();
        setFindMatchIndex((current) => {
          if (!findMatchCount) return 0;
          return (current + (event.shiftKey ? -1 : 1) + findMatchCount) % findMatchCount;
        });
        return;
      }
      const isEditable =
        target?.isContentEditable ||
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA";

      if (modifier && key === "n") {
        event.preventDefault();
        openDraft();
        return;
      }
      if (modifier && event.shiftKey && key === "o") {
        event.preventDefault();
        openDraft();
        return;
      }
      if (modifier && key === "k") {
        event.preventDefault();
        setCommandPaletteOpen(true);
        return;
      }
      if (key === "/" && !isEditable) {
        event.preventDefault();
        setCommandPaletteOpen(true);
        return;
      }
      if (modifier && event.shiftKey && (key === "arrowup" || key === "arrowdown")) {
        event.preventDefault();
        const currentIndex = activeChatIdRef.current
          ? chats.findIndex((chat) => chat.id === activeChatIdRef.current)
          : -1;
        const nextIndex =
          key === "arrowup"
            ? Math.max(0, currentIndex < 0 ? 0 : currentIndex - 1)
            : Math.min(chats.length - 1, currentIndex < 0 ? 0 : currentIndex + 1);
        const nextChat = chats[nextIndex];
        if (nextChat) void loadChat(nextChat.id);
        return;
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [accountView, authed, automationsOpen, chats, findMatchCount, findOpen, loadChat, modes, modeId, notesOpen, openDraft, workspaceOpen]);

  useEffect(() => {
    if (!authed) return;
    const mobileInteraction = window.matchMedia("(max-width: 767px), (pointer: coarse)").matches;
    if (mobileInteraction) return;
    const timer = window.setTimeout(() => {
      textareaRef.current?.focus({ preventScroll: true });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [authed, activeChatId, paneKey]);

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;

    const updateKeyboardInset = () => {
      if (!composerFocused || !window.matchMedia("(max-width: 767px), (pointer: coarse)").matches) {
        setMobileKeyboardInset(0);
        return;
      }
      const visibleBottom = viewport.height + viewport.offsetTop;
      const currentLayoutHeight = Math.max(window.innerHeight, document.documentElement.clientHeight);
      if (mobileKeyboardBaselineRef.current <= 0) {
        mobileKeyboardBaselineRef.current = Math.max(currentLayoutHeight, visibleBottom);
      }
      const visualShrink = Math.max(0, mobileKeyboardBaselineRef.current - visibleBottom);
      const layoutShrink = Math.max(0, mobileKeyboardBaselineRef.current - currentLayoutHeight);
      const obscured = Math.max(0, visualShrink - layoutShrink);
      setMobileKeyboardInset(obscured > 80 ? Math.round(obscured) : 0);
    };

    updateKeyboardInset();
    viewport.addEventListener("resize", updateKeyboardInset);
    viewport.addEventListener("scroll", updateKeyboardInset);
    window.addEventListener("resize", updateKeyboardInset);
    return () => {
      viewport.removeEventListener("resize", updateKeyboardInset);
      viewport.removeEventListener("scroll", updateKeyboardInset);
      window.removeEventListener("resize", updateKeyboardInset);
    };
  }, [composerFocused]);

  useEffect(() => {
    if (!modelMenuOpen && !mobileModelMenuOpen) return;
    const timer = window.setTimeout(() => {
      if (modelSearchOpen) modelSearchRef.current?.focus();
      const activeModel = document.querySelector<HTMLElement>(
        '[data-model-menu="selector"] [data-model-selected="true"]',
      );
      activeModel?.scrollIntoView({ block: "nearest" });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [mobileModelMenuOpen, modelMenuOpen, modelProviderFilter, modelSearchOpen]);

  // Keep in-memory chat cache warm so switches stay instant
  useEffect(() => {
    if (!activeChatId || activeChatIncognito || loadingChatId || queuedState.chatId !== activeChatId) return;
    if (!shouldPersistClientChatSnapshot({ busy })) return;
    return scheduleUiBackgroundTask(() => {
    const cachedMessages = messages.slice(-CHAT_MESSAGE_PRELOAD_MAX).map((m) => ({
      ...m,
      streaming: false,
      thinkingDone: m.thinking ? true : m.thinkingDone,
    }));
    chatCacheRef.current.set(activeChatId, {
      messages: cachedMessages,
      chatTitle,
      incognito: false,
      agentId,
      modelId,
      modelParams,
      removedQueuedMessageIds: [...removedIdsFor(activeChatId)],
      queuedMessages: queuedMessages.map(({ id, text, referenceText, references, storedAttachments, uploadIds }) => ({
        id,
        text,
        ...(referenceText ? { referenceText } : {}),
        ...(references?.length ? { references } : {}),
          ...(storedAttachments?.length ? { attachments: storedAttachments } : {}),
          ...(uploadIds?.length ? { uploadIds } : {}),
      })),
      workspaces,
      browserContext: normalizeBrowserContext(
        {
          tabs: browserTabs,
          activeTabId: activeBrowserTabId,
          sessionKey: activeChatId,
          updatedAt: new Date().toISOString(),
        },
        activeChatId,
      ),
      runtimeMode,
      pendingApproval: pendingApproval ?? undefined,
      sessionState: {
        terminalCwd: remoteTerminalCwd,
        fileCwd: remoteFileCwd,
        terminalTabs,
        activeTerminalTabId: activeTerminalTabId || undefined,
        workspaceTab,
        activeWorkspaceId,
        workspaceOpen,
        workspaceWidth,
        modeId,
      },
      runStatus: pendingQuestion
        ? "waiting_input"
        : busy
          ? "running"
          : "completed",
      pendingQuestion: pendingQuestion ?? undefined,
      messageOffset: 0,
      hasEarlierMessages: hasEarlierMessages || messages.length > cachedMessages.length,
    });
    pruneMemoryChatCache(
      chatCacheRef.current,
      [activeChatId, ...chats.slice(0, 3).map((chat) => chat.id)],
    );
    });
  }, [
    activeChatId,
    activeChatIncognito,
    loadingChatId,
    queuedState.chatId,
    messages,
    chatTitle,
    agentId,
    modelId,
    modelParams,
    queuedMessages,
    workspaces,
    browserTabs,
    activeBrowserTabId,
    remoteTerminalCwd,
    remoteFileCwd,
    terminalTabs,
    activeTerminalTabId,
    workspaceTab,
    activeWorkspaceId,
    workspaceOpen,
    workspaceWidth,
    modeId,
    runtimeMode,
    busy,
    pendingQuestion,
    pendingApproval,
    messageOffset,
    hasEarlierMessages,
    chats,
  ]);

  // Persist the warm snapshot after activity settles. This makes returning to
  // a chat instant even after a page reload while the server snapshot is
  // revalidated in the background. Never persist incognito chats.
  useEffect(() => {
    if (!activeChatId || activeChatIncognito || loadingChatId || queuedState.chatId !== activeChatId) return;
    if (!shouldPersistClientChatSnapshot({ busy })) return;
    return scheduleUiBackgroundTask(() => {
      const snapshot = chatCacheRef.current.get(activeChatId);
      if (snapshot) void writeClientChatSnapshot(chatCacheScope, activeChatId, snapshot);
    }, 1500);
  }, [
    activeChatId,
    activeChatIncognito,
    loadingChatId,
    queuedState.chatId,
    messages,
    chatTitle,
    modelId,
    modelParams,
    modeId,
    queuedMessages,
    workspaces,
    browserTabs,
    activeBrowserTabId,
    busy,
    pendingQuestion,
    chatCacheScope,
  ]);

  useEffect(() => {
    if (!activeChatId || isDraft || loadingChatId || !queuedMessages.length) return;
    const timer = window.setTimeout(() => persistQueuedFollowUps(activeChatId, queuedMessages), 400);
    return () => window.clearTimeout(timer);
  }, [activeChatId, isDraft, loadingChatId, queuedMessages]);

  useEffect(() => {
    setShowScrollDown(false);
    notifiedPlanRef.current.clear();
    enteringChatRef.current = true;
    stickToBottomRef.current = true;
    userDetachedFromBottomRef.current = false;
    userScrollInputRef.current = false;
  }, [activeChatId, paneKey]);

  useLayoutEffect(() => {
    const el = messagesScrollRef.current;
    if (!el) return;
    const pinMessagesToBottom = () => {
      const node = messagesScrollRef.current;
      if (!node) return;
      if (!shouldPinOpenedChat({
        enteringChat: enteringChatRef.current,
        userDetached: userDetachedFromBottomRef.current,
        userScrollInput: userScrollInputRef.current,
        stickToBottom: stickToBottomRef.current,
      })) return;
      programmaticScrollRef.current = true;
      programmaticUntilRef.current = performance.now() + 160;
      node.scrollTop = pinScrollTop(node.scrollHeight, node.clientHeight);
      lastMessageScrollTopRef.current = node.scrollTop;
    };
    pinMessagesToBottom();
    const frame = window.requestAnimationFrame(() => {
      pinMessagesToBottom();
      programmaticScrollRef.current = false;
      if (loadingChatId) return;
      enteringChatRef.current = false;
    });
    return () => window.cancelAnimationFrame(frame);
  }, [activeChatId, paneKey, loadingChatId]);

  useEffect(() => {
    const el = messagesScrollRef.current;
    if (!el) return;
    lastMessageScrollTopRef.current = el.scrollTop;
    const AT_BOTTOM_PX = 24;
    const SHOW_JUMP_PX = 80;
    const distanceFromBottom = () => el.scrollHeight - el.scrollTop - el.clientHeight;
    const isProgrammaticScroll = () =>
      !userScrollInputRef.current
      && (programmaticScrollRef.current || performance.now() < programmaticUntilRef.current);
    const markProgrammaticScroll = () => {
      programmaticScrollRef.current = true;
      programmaticUntilRef.current = performance.now() + 160;
      window.requestAnimationFrame(() => {
        programmaticScrollRef.current = false;
      });
    };
    const markUserScrollInput = () => {
      earlierMessagesAnchorRef.current = null;
      userScrollInputRef.current = true;
      if (userScrollInputTimerRef.current) window.clearTimeout(userScrollInputTimerRef.current);
      userScrollInputTimerRef.current = window.setTimeout(() => {
        userScrollInputRef.current = false;
      }, 180);
    };
    const pinIfStuckToBottom = () => {
      const anchor = earlierMessagesAnchorRef.current;
      if (anchor?.root === el && anchor.node.isConnected && userDetachedFromBottomRef.current) {
        const nextTop = anchoredTranscriptScrollTop(el.scrollTop, anchor.node.getBoundingClientRect().top, anchor.top);
        if (Math.abs(nextTop - el.scrollTop) > 0.5) el.scrollTop = nextTop;
        lastMessageScrollTopRef.current = el.scrollTop;
        return;
      }
      if (!shouldPinOpenedChat({
        enteringChat: enteringChatRef.current,
        userDetached: userDetachedFromBottomRef.current,
        userScrollInput: userScrollInputRef.current,
        stickToBottom: stickToBottomRef.current,
      })) return;
      const nextTop = pinScrollTop(el.scrollHeight, el.clientHeight);
      if (Math.abs(el.scrollTop - nextTop) < 1) return;
      markProgrammaticScroll();
      el.scrollTop = nextTop;
      lastMessageScrollTopRef.current = el.scrollTop;
    };
    let pinFrame = 0;
    const schedulePinIfStuckToBottom = () => {
      if (pinFrame) return;
      pinFrame = window.requestAnimationFrame(() => {
        pinFrame = 0;
        pinIfStuckToBottom();
      });
    };
    const detachFromBottom = () => {
      enteringChatRef.current = false;
      userDetachedFromBottomRef.current = true;
      stickToBottomRef.current = false;
      expandFromBottomRef.current = distanceFromBottom();
      setShowScrollDown(true);
    };
    const attachToBottom = () => {
      userDetachedFromBottomRef.current = false;
      stickToBottomRef.current = true;
      setShowScrollDown(false);
    };
    const updateScrollState = () => {
      const distance = distanceFromBottom();
      const atBottom = distance <= AT_BOTTOM_PX;
      const nearBottom = distance < SHOW_JUMP_PX;
      const previousTop = lastMessageScrollTopRef.current;
      const scrolledUp = el.scrollTop + 1 < previousTop;
      const scrolledDown = el.scrollTop > previousTop + 1;
      lastMessageScrollTopRef.current = el.scrollTop;
      const layoutResetToTop =
        !userScrollInputRef.current
        && el.scrollTop < 8
        && previousTop > 80
        && el.scrollHeight > el.clientHeight + 80;
      const action = transcriptScrollAction({
        enteringChat: enteringChatRef.current,
        userScrollInput: userScrollInputRef.current,
        userDetached: userDetachedFromBottomRef.current,
        scrolledUp,
        scrolledDown,
        atBottom,
        nearBottom,
        layoutResetToTop,
        stickToBottom: stickToBottomRef.current,
      });
      if (action === "pin") {
        attachToBottom();
        pinIfStuckToBottom();
        return;
      }
      if (action === "detach") {
        detachFromBottom();
        if (el.scrollTop < 80) void loadEarlierMessagesRef.current();
        return;
      }
      if (isProgrammaticScroll()) {
        return;
      }
      if (el.scrollTop < 80 && userDetachedFromBottomRef.current) void loadEarlierMessagesRef.current();
      if (action === "attach") {
        attachToBottom();
      }
    };
    const suspendAutoScrollOnWheel = (event: WheelEvent) => {
      markUserScrollInput();
      if (event.deltaY >= 0) return;
      detachFromBottom();
      if (el.scrollTop < 80) void loadEarlierMessagesRef.current();
    };
    let lastTouchY: number | null = null;
    const markPointerAsUserScroll = () => {
      markUserScrollInput();
    };
    const onTouchStart = (event: TouchEvent) => {
      markUserScrollInput();
      lastTouchY = event.touches[0]?.clientY ?? null;
    };
    const suspendAutoScrollOnTouch = (event: TouchEvent) => {
      markUserScrollInput();
      const y = event.touches[0]?.clientY;
      if (y == null || lastTouchY == null) return;
      if (y > lastTouchY + 2) detachFromBottom();
      lastTouchY = y;
    };
    const onScrollKey = (event: globalThis.KeyboardEvent) => {
      if (["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "].includes(event.key)) markUserScrollInput();
    };
    el.addEventListener("keydown", onScrollKey);
    el.addEventListener("scroll", updateScrollState, { passive: true });
    el.addEventListener("wheel", suspendAutoScrollOnWheel, { passive: true });
    el.addEventListener("touchstart", onTouchStart, { passive: true });
    el.addEventListener("touchmove", suspendAutoScrollOnTouch, { passive: true });
    el.addEventListener("pointerdown", markPointerAsUserScroll, { passive: true });
    const inner = el.firstElementChild;
    const observer = new ResizeObserver(schedulePinIfStuckToBottom);
    if (inner) observer.observe(inner);
    observer.observe(el);
    const frame = window.requestAnimationFrame(pinIfStuckToBottom);
    return () => {
      el.removeEventListener("keydown", onScrollKey);
      el.removeEventListener("scroll", updateScrollState);
      el.removeEventListener("wheel", suspendAutoScrollOnWheel);
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", suspendAutoScrollOnTouch);
      el.removeEventListener("pointerdown", markPointerAsUserScroll);
      observer.disconnect();
      window.cancelAnimationFrame(frame);
      if (pinFrame) window.cancelAnimationFrame(pinFrame);
      if (userScrollInputTimerRef.current) window.clearTimeout(userScrollInputTimerRef.current);
    };
  }, [accountView, calendarOpen, activeChatId, paneKey, loadingChatId, isEmpty, notesOpen, automationsOpen, projectHomeId]);

  useLayoutEffect(() => {
    const el = messagesScrollRef.current;
    const pinned = !showScrollDown;
    if (el && transcriptWasPinnedRef.current && !pinned) {
      const fromBottom = expandFromBottomRef.current;
      el.scrollTop = Math.max(0, el.scrollHeight - el.clientHeight - fromBottom);
    }
    transcriptWasPinnedRef.current = pinned;
  }, [showScrollDown, messages.length]);

  useEffect(() => {
    if (!highlightedMessageId) return;
    const frame = window.requestAnimationFrame(() => {
      const element = document.querySelector<HTMLElement>(
        `[data-message-id="${CSS.escape(highlightedMessageId)}"]`,
      );
      element?.scrollIntoView({ behavior: "smooth", block: "center" });
      setTimeout(() => setHighlightedMessageId(null), 1800);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [highlightedMessageId, messages.length]);

  useEffect(() => () => quoteHighlightCleanup.current?.(), [activeChatId]);

  const canForkCurrentChat = Boolean(activeChatId && !incognito && status?.userId &&
    chats.some(chat => chat.id === activeChatId && chat.ownerId === status.userId));

  useEffect(() => {
    setForkTarget(current => current?.chatId === activeChatId ? current : null);
  }, [activeChatId]);

  function requestFork(message: Msg, trigger: HTMLButtonElement) {
    if (!activeChatId || !canForkCurrentChat || forkInFlight.current) return;
    forkTriggerRef.current = trigger;
    setForkError("");
    setForkAttachmentLimit(false);
    setForkTarget({ chatId: activeChatId, messageId: message.transcriptSourceId || message.id });
  }

  async function confirmFork(includeAttachments: boolean) {
    const target = forkTarget;
    if (!target || target.chatId !== activeChatIdRef.current || !canForkCurrentChat || forkInFlight.current) return;
    forkInFlight.current = true;
    setForking(true);
    setForkError("");
    let forkId: string;
    try {
      const response = await fetch(`/api/chats/${encodeURIComponent(target.chatId)}/fork`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messageId: target.messageId, includeAttachments }),
      });
      const result = await response.json().catch(() => null) as { chatId?: unknown; error?: unknown; code?: unknown } | null;
      if (!response.ok) {
        if (response.status === 413 && result?.code === "FORK_ATTACHMENT_LIMIT") setForkAttachmentLimit(true);
        setForkError(response.status < 500 && typeof result?.error === "string" && result.error
          ? result.error : `Could not fork the conversation (HTTP ${response.status}).`);
        return;
      }
      if (typeof result?.chatId !== "string" || !result.chatId) {
        setForkError("Could not confirm the fork. Check the chat list before trying again.");
        return;
      }
      forkId = result.chatId;
    } catch {
      setForkError("Could not confirm the fork. Check the chat list before trying again.");
      return;
    } finally {
      forkInFlight.current = false;
      setForking(false);
    }
    setForkTarget(null);
    toast.success("Chat fork created");
    try {
      await loadChats();
      if (activeChatIdRef.current === target.chatId) await loadChat(forkId);
    } catch {
      // The server already created the fork. Do not retry the POST from this dialog.
      toast.info("The fork was saved. You can reopen it from the chat list.");
    }
  }

  function jumpToChatQuote(button: HTMLElement, text: string) {
    const scroller = messagesScrollRef.current;
    const quotingMessage = button.closest<HTMLElement>("[data-message-id]");
    quoteHighlightCleanup.current?.();
    quoteHighlightCleanup.current = null;
    const found = scroller && quotingMessage && locateChatQuote(scroller, quotingMessage, text);
    if (!scroller || !found) {
      toast.info("The quoted text is not loaded or has more than one matching reply.");
      return;
    }
    quoteHighlightCleanup.current = markChatQuote(scroller, found);
  }

  useEffect(() => {
    if (!findOpen || !findQuery.trim()) {
      setFindMatchCount(0);
      return;
    }
    const query = findQuery.trim();
    const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const pattern = new RegExp(escaped, "gi");
    const marks: HTMLElement[] = [];
    const articles = document.querySelectorAll<HTMLElement>("[data-message-id]");

    articles.forEach((article) => {
      const walker = document.createTreeWalker(article, NodeFilter.SHOW_TEXT);
      const textNodes: Text[] = [];
      let node: Node | null;
      while ((node = walker.nextNode())) {
        if (node.parentElement?.closest("button, textarea, input, [data-chat-find-ignore]")) continue;
        if (node.textContent?.match(pattern)) textNodes.push(node as Text);
      }
      textNodes.forEach((textNode) => {
        const text = textNode.textContent || "";
        pattern.lastIndex = 0;
        let lastIndex = 0;
        const fragment = document.createDocumentFragment();
        let match: RegExpExecArray | null;
        while ((match = pattern.exec(text))) {
          fragment.append(document.createTextNode(text.slice(lastIndex, match.index)));
          const mark = document.createElement("mark");
          mark.dataset.chatFindMatch = "true";
          mark.className = "rounded-sm bg-amber-300/60 px-0.5 text-inherit dark:bg-amber-400/40";
          mark.textContent = match[0];
          fragment.append(mark);
          marks.push(mark);
          lastIndex = match.index + match[0].length;
        }
        fragment.append(document.createTextNode(text.slice(lastIndex)));
        textNode.replaceWith(fragment);
      });
    });
    setFindMatchCount(marks.length);
    if (findMatchIndex >= marks.length) setFindMatchIndex(Math.max(0, marks.length - 1));
    marks.forEach((mark, index) => {
      if (index === findMatchIndex) {
        mark.classList.add("bg-primary", "text-primary-foreground");
        mark.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    });
    return () => {
      document.querySelectorAll<HTMLElement>("[data-chat-find-match]").forEach((mark) => {
        mark.replaceWith(document.createTextNode(mark.textContent || ""));
      });
    };
  }, [findOpen, findQuery, findMatchIndex, findMatchCount, messages]);

  function scrollMessagesToBottom() {
    stickToBottomRef.current = true;
    userDetachedFromBottomRef.current = false;
    userScrollInputRef.current = false;
    setShowScrollDown(false);
    const el = messagesScrollRef.current;
    if (!el) return;
    programmaticScrollRef.current = true;
    programmaticUntilRef.current = performance.now() + 400;
    el.scrollTo({
      top: el.scrollHeight,
      behavior: "smooth",
    });
    window.setTimeout(() => {
      programmaticScrollRef.current = false;
    }, 400);
  }

  useEffect(() => {
    setComposerFullscreen(false);
  }, [activeChatId, paneKey, accountView, calendarOpen, notesOpen, automationsOpen, projectHomeId, loadingChatId, workspaceFullscreen]);

  useEffect(() => {
    const el = composerContainerRef.current;
    // Keep the collapsed transcript spacer while the editor fills the chat pane.
    if (!el || composerFullscreen) return;

    const updateComposerSpace = () => {
      const height = Math.ceil(el.getBoundingClientRect().height);
      setComposerHeight((current) => (current === height ? current : height));
    };

    updateComposerSpace();
    const observer = new ResizeObserver(updateComposerSpace);
    observer.observe(el);
    return () => observer.disconnect();
  }, [isEmpty, queuedMessages.length, liveStatus, referenceText, pendingFiles.length, composerFullscreen]);



  async function logout() {
    if (!(await flushNoteEditors())) {
      toast.error("Save or resolve your note drafts before signing out.");
      return;
    }
    await fetch("/api/auth", { method: "DELETE" });
    chatModelSettingsRef.current?.dispose();
    chatModelSettingsRef.current = null;
    chatRefreshEtagRef.current.clear();
    window.dispatchEvent(new Event("metis:auth-changed"));
    setAccountView(null);
    setMobileNavOpen(false);
    authedRef.current = false;
    setAuthed(false);
    chatLoadRequestRef.current += 1;
    setActiveChatId(null);
    activeChatIdRef.current = null;
    setMessages([]);
    setQueuedState({ chatId: null, messages: [] });
    removedQueueIdsRef.current.clear();
    attachmentDraftOwnerRef.current = undefined;
    for (const files of pendingByChatRef.current.values()) {
      for (const pending of files) {
        if (pending.previewUrl?.startsWith("blob:")) URL.revokeObjectURL(pending.previewUrl);
        if (pending.uploadTaskId) cancelUpload(pending.uploadTaskId);
      }
    }
    pendingByChatRef.current.clear();
    privateAttachmentDraftKeys.current.clear();
    pendingFilesRef.current = [];
    setVisiblePendingFiles([]);
    restoredAttachmentsRef.current.clear();
    setRestoredAttachmentsByChat(new Map());
    draftInputLoadedRef.current = false;
    draftInputRef.current = "";
    newChatDraftRef.current = { draftInput: "", draftReferences: [] };
    setInput("");
    setComposerSyncNonce((current) => current + 1);
    setReferences([]);
    setChats([]);
    chatCacheRef.current.clear();
    setDurableContext(undefined);
    void clearClientChatSnapshots();
    setUnreadChatIds([]);
    saveUnreadChatIds([]);
    navigateChat(null, true);
  }

  async function resetMetis() {
    const response = await fetch("/api/admin/reset", { method: "POST" });
    const data = (await response.json().catch(() => ({}))) as { error?: string };
    if (!response.ok) throw new Error(data.error || "Metis reset failed.");
    window.localStorage.clear();
    window.sessionStorage.clear();
    toast.success("Metis was reset. Showing the initial setup.");
    window.location.assign("/");
  }

  async function toggleIncognito() {
    if (incognito) {
      const id = activeChatIdRef.current;
      if (id && activeChatIncognito) {
        await fetch(`/api/chats/${id}`, { method: "DELETE" });
        chatCacheRef.current.delete(id);
        void deleteClientChatSnapshot(chatCacheScope, id);
        await openDraft();
      } else {
        setIncognito(false);
      }
      return;
    }
    setIncognito(true);
    setReferences([]);
    setReferenceText("");
    setReferenceMenu(null);
  }

  async function ensureChatId(): Promise<string | null> {
    if (activeChatIdRef.current) return activeChatIdRef.current;
    if (creatingChatRef.current) return creatingChatRef.current;
    const createPromise = (async () => {
      const browserContext = normalizeBrowserContext(
        {
          tabs: stateRef.current.browserTabs,
          activeTabId: stateRef.current.activeBrowserTabId,
          sessionKey: "draft",
          updatedAt: new Date().toISOString(),
        },
        "draft",
      );
      const res = await fetch("/api/chats", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          browserContext,
          modelId: stateRef.current.modelId,
          modelParams: stateRef.current.modelParams,
          incognito,
          modeId,
          runtimeMode,
          ...(!incognito && draftProjectIdRef.current ? { projectId: draftProjectIdRef.current } : {}),
        }),
      });
      if (!res.ok) return null;
      const data = (await res.json()) as { chat: Chat };
      const draftQueuedMessages = stateRef.current.chatId === null ? stateRef.current.queuedMessages : [];
      chatCacheRef.current.set(data.chat.id, {
        messages: stateRef.current.messages,
        chatTitle: data.chat.title,
        incognito: Boolean(data.chat.incognito),
        agentId: undefined,
        modelId: stateRef.current.modelId,
        modelParams: stateRef.current.modelParams,
        runtimeMode: normalizeRuntimeMode(data.chat.runtimeMode),
        queuedMessages: draftQueuedMessages.map(({ id, text, referenceText, references, storedAttachments, uploadIds }) => ({
          id,
          text,
          ...(referenceText ? { referenceText } : {}),
          ...(references?.length ? { references } : {}),
          ...(storedAttachments?.length ? { attachments: storedAttachments } : {}),
          ...(uploadIds?.length ? { uploadIds } : {}),
        })),
        workspaces: [],
        browserContext: normalizeBrowserContext(data.chat.browserContext, data.chat.id),
        sessionState: {
          ...(!data.chat.incognito && !activeChatIdRef.current ? {
            input: stateRef.current.input,
            draftReferences: normalizeComposerDraftReferences(referencesRef.current),
            inputUpdatedAt: inputUpdatedAtRef.current || undefined,
          } : {}),
          terminalCwd: stateRef.current.remoteTerminalCwd,
          fileCwd: stateRef.current.remoteFileCwd,
          terminalTabs: stateRef.current.terminalTabs,
          activeTerminalTabId: stateRef.current.activeTerminalTabId || undefined,
          workspaceTab: stateRef.current.workspaceTab,
          activeWorkspaceId: stateRef.current.activeWorkspaceId,
          workspaceOpen: stateRef.current.workspaceOpen,
          workspaceWidth: stateRef.current.workspaceWidth,
        },
        messageOffset: 0,
        hasEarlierMessages: false,
      });
      const stillOnDraft = !activeChatIdRef.current;
      if (stillOnDraft) {
        if (!data.chat.incognito) {
          composerPersistChatRef.current = data.chat.id;
          saveNewChatDraft("", []);
        }
        setQueuedState({ chatId: data.chat.id, messages: draftQueuedMessages });
        const draftAttachmentKey = composerAttachmentKey(null, Boolean(data.chat.incognito));
        const files = pendingByChatRef.current.get(draftAttachmentKey);
        if (files) {
          pendingByChatRef.current.set(data.chat.id, files);
          pendingByChatRef.current.delete(draftAttachmentKey);
          if (data.chat.incognito) privateAttachmentDraftKeys.current.add(data.chat.id);
          else {
            persistDraftAttachments(data.chat.id);
            persistDraftAttachments(draftAttachmentKey);
          }
        }
        setActiveChatId(data.chat.id);
        activeChatIdRef.current = data.chat.id;
        setActiveChatIncognito(Boolean(data.chat.incognito));
        setChatTitle(data.chat.title);
        navigateChat(data.chat.id, true);
      }
      void loadChats();
      return data.chat.id;
    })();
    creatingChatRef.current = createPromise;
    try {
      return await createPromise;
    } finally {
      if (creatingChatRef.current === createPromise) creatingChatRef.current = null;
    }
  }

  async function saveComposerGoal(value: string, expectedChatId: string | null, candidates: readonly ReferenceItem[]) {
    const goal = value.trim().slice(0, 4000);
    if (activeChatIdRef.current !== expectedChatId) throw new Error("The chat changed. Open /goal in the current chat.");
    const chatId = expectedChatId ?? (goal ? await ensureChatId() : null);
    if (!chatId && goal) throw new Error("Could not create a chat for this goal.");
    if (activeChatIdRef.current !== chatId) throw new Error("The chat changed. Open /goal in the current chat.");
    const goalReferences = goal ? [...new Map(retainComposerDraftReferences(goal, candidates)
      .map(reference => [JSON.stringify([reference.kind, reference.id]), reference] as const)).values()].slice(0, 20) : [];
    if (chatId) {
      // This patch owns only goal metadata. Other tabs may edit the draft,
      // browser or workspace while the goal editor is open.
      const response = await fetch(`/api/chats/${chatId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionState: { goal: goal || null, goalReferences } }),
      });
      if (!response.ok) throw new Error("Could not save the chat goal.");
      const cached = chatCacheRef.current.get(chatId);
      if (cached) {
        const sessionState = { ...cached.sessionState, goal: goal || undefined, goalReferences };
        chatCacheRef.current.set(chatId, { ...cached, sessionState });
      }
    }
    if (activeChatIdRef.current === chatId) {
      setChatGoal(goal);
      setChatGoalReferences(goalReferences);
    }
    return chatId;
  }

  function dismissComposerGoal(focusChatId = goalCommandEditor?.chatId) {
    const cursor = goalCommandEditor?.cursor;
    setGoalCommandEditor(null);
    if (activeChatIdRef.current === focusChatId) focusComposerAfterPicker(cursor);
  }

  function openRename(id: string, currentTitle: string, agentTitleLocked = false) {
    setRenameChatId(id);
    setRenameValue(currentTitle);
    setRenameAgentTitleLocked(agentTitleLocked);
    setRenameOpen(true);
  }

  async function submitRename() {
    if (!renameChatId) return;
    const title = renameValue.trim();
    if (!title) return;
    const res = await fetch(`/api/chats/${renameChatId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title,
        titleSource: "user",
        agentTitleLocked: renameAgentTitleLocked,
      }),
    });
    if (!res.ok) {
      toast.error("Rename failed");
      return;
    }
    if (activeChatId === renameChatId) setChatTitle(title);
    setRenameOpen(false);
    setRenameChatId(null);
    await loadChats();
  }

  async function removeChat(id: string) {
    setDeletingChat(true);
    try {
      const res = await fetch(`/api/chats/${id}`, { method: "DELETE" });
      if (!res.ok) {
        toast.error("Delete failed");
        return;
      }
      chatCacheRef.current.delete(id);
      void deleteClientChatSnapshot(chatCacheScope, id);
      clearUnread(id);
      if (activeChatId === id) openDraft();
      setDeleteTarget(null);
      await loadChats();
    } finally {
      setDeletingChat(false);
    }
  }

  async function openShareDialog() {
    if (!activeChatId) return;
    const chatId = activeChatId;
    setShareData(null);
    setShareDraft(null);
    setExcludedDraftNotes([]);
    setShareError("");
    setSharePanelTab("link");
    setShareOpen(true);
    setShareBusy(true);
    try {
      const res = await fetch(`/api/chats/${chatId}/share`, { cache: "no-store" });
      const data = (await res.json().catch(() => ({}))) as { share?: ChatShareSettings | null; draft?: ChatShareDraft; error?: string };
      if (!res.ok || (!data.share && !data.draft)) throw new Error(data.error || "Unable to load sharing settings");
      if (activeChatIdRef.current !== chatId) return;
      setShareData(data.share || null);
      if (!data.share && data.draft) setShareDraft({ ...data.draft, chatId });
    } catch (error) {
      setShareError(error instanceof Error ? error.message : "Unable to load sharing settings");
    } finally {
      setShareBusy(false);
    }
  }

  async function updateShare(patch: {
    active?: boolean;
    password?: string | null;
    content?: ChatShareSettings["content"];
    noteArtifact?: ChatShareNoteChange;
    initialNotes?: ChatShareNoteSelection[];
  }) {
    if (!activeChatId || shareBusy) return false;
    setShareBusy(true);
    setShareError("");
    try {
      const res = await fetch(`/api/chats/${activeChatId}/share`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const data = (await res.json().catch(() => ({}))) as { share?: ChatShareSettings; error?: string };
      if (!res.ok || !data.share) throw new Error(data.error || "Unable to update share");
      setShareData(data.share);
      void loadChats();
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unable to update share";
      setShareError(message);
      toast.error(message);
      return false;
    } finally {
      setShareBusy(false);
    }
  }

  function toggleShareContent(key: "attachments" | "thinking" | "tools" | "suggestions" | "sources" | "workspaces") {
    if (!shareData) return;
    const content = {
      attachments: shareData.content?.attachments ?? true,
      thinking: shareData.content?.thinking ?? false,
      tools: shareData.content?.tools ?? false,
      suggestions: shareData.content?.suggestions ?? false,
      sources: shareData.content?.sources ?? false,
      workspaces: shareData.content?.workspaces ?? false,
    };
    void updateShare({ content: { ...content, [key]: !content[key] } });
  }

  async function updateChatFlags(
    id: string,
    patch: { pinned?: boolean; archived?: boolean },
  ) {
    const res = await fetch(`/api/chats/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    if (!res.ok) {
      toast.error("Chat update failed");
      return;
    }
    chatCacheRef.current.delete(id);
    if (patch.archived && activeChatIdRef.current === id) {
      openDraft();
    }
    await loadChats();
  }

  async function openChatLogs(id: string) {
    setChatLogsChatId(id);
    setChatLogsOpen(true);
    setChatLogsLoading(true);
    setChatLogsCategory("all");
    try {
      const res = await fetchReadWithRetry(`/api/chats/${encodeURIComponent(id)}/logs`, { cache: "no-store" });
      const data = (await res.json().catch(() => ({}))) as { logs?: ChatLogEntry[]; error?: string };
      if (!res.ok) throw new Error(data.error || "Failed to load chat logs");
      setChatLogs(data.logs || []);
    } catch (error) {
      setChatLogs([]);
      toast.error(error instanceof Error ? error.message : "Failed to load chat logs");
    } finally {
      setChatLogsLoading(false);
    }
  }

  async function revertMessage(
    target: Msg,
    options: { keepMessage?: boolean; successMessage?: string | null; forEdit?: boolean } = {},
  ): Promise<boolean> {
    const chatId = activeChatIdRef.current;
    if (!chatId || reverting) return false;
    const keepMessage = options.keepMessage === true;
    setReverting(true);
    queueDrainBlockedRef.current = true;
    try {
      const res = await fetch(`/api/chats/${chatId}/revert`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messageId: target.id, keepMessage }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        chat?: Chat;
        conflicts?: Array<{ path?: string }>;
        nonReversible?: { count?: number; names?: string[]; tools?: ToolPart[] };
        warnings?: string[];
        error?: string;
      };
      if (!res.ok || !data.chat) {
        toast.error(
          options.forEdit && res.status === 404
            ? "Edit failed: this message is no longer in the chat"
            : data.error || "Revert failed",
        );
        return false;
      }
      if (activeChatIdRef.current !== chatId) return false;
      const nextMessages = mapApiMessages(data.chat.messages, data.chat.runStatus);
      const nextWorkspaces = workspacesFromChat(data.chat);
      const nextModelId = data.chat.modelId || modelId;
      setMessages(nextMessages);
      setWorkspaces(nextWorkspaces);
      setActiveWorkspaceId(nextWorkspaces[0]?.id ?? null);
      setAgentId(data.chat.agentId);
      setChatTitle(data.chat.title);
      setQueuedState({ chatId, messages: (data.chat.queuedMessages ?? []).map((message) => ({
        ...message, files: [], storedAttachments: message.attachments,
      })) });
      setLiveStatus("");
      setBusySynced(false);
      sendInFlightKeysRef.current.delete(chatId);
      sendInFlightKeysRef.current.delete("__draft__");
      lastSendFingerprintRef.current = { text: "", at: 0 };
      setPendingFiles((prev) => {
        for (const file of prev) {
          if (file.previewUrl) URL.revokeObjectURL(file.previewUrl);
        }
        return [];
      });
      chatCacheRef.current.set(chatId, {
        messages: nextMessages,
        chatTitle: data.chat.title,
      incognito: Boolean(data.chat.incognito),
        agentId: data.chat.agentId,
        modelId: nextModelId,
        modelParams,
        removedQueuedMessageIds: data.chat.removedQueuedMessageIds,
        queuedMessages: data.chat.queuedMessages ?? [],
        workspaces: nextWorkspaces,
        browserContext: normalizeBrowserContext(data.chat.browserContext, chatId),
        sessionState: data.chat.sessionState || {
          terminalCwd: stateRef.current.remoteTerminalCwd,
          fileCwd: stateRef.current.remoteFileCwd,
          terminalTabs: stateRef.current.terminalTabs,
          activeTerminalTabId: stateRef.current.activeTerminalTabId || undefined,
          workspaceTab: stateRef.current.workspaceTab,
          activeWorkspaceId: stateRef.current.activeWorkspaceId,
          workspaceOpen: stateRef.current.workspaceOpen,
          workspaceWidth: stateRef.current.workspaceWidth,
        },
        messageOffset: 0,
        hasEarlierMessages: false,
      });
      await loadChats();
      const conflicts = data.conflicts ?? [];
      const nonReversibleCount = data.nonReversible?.count ?? 0;
      const nonReversibleNames = data.nonReversible?.names ?? [];
      const nonReversibleTools = data.nonReversible?.tools
        ?? nonReversibleNames.map((name, index) => ({
          id: `${name}-${index}`,
          name,
          status: "unknown",
        }));
      const warningCount = data.warnings?.length ?? 0;
      if (conflicts.length || nonReversibleCount || warningCount) {
        const names = conflicts
          .map((entry) => entry.path)
          .filter(Boolean)
          .slice(0, 3)
          .join(", ");
        toast.warning(
          [
            conflicts.length ? `${conflicts.length} file conflict${conflicts.length === 1 ? "" : "s"}${names ? `: ${names}` : ""}` : "",
            nonReversibleCount ? `${nonReversibleCount} external action${nonReversibleCount === 1 ? "" : "s"} may need manual cleanup` : "",
            warningCount ? `${warningCount} warning${warningCount === 1 ? "" : "s"}` : "",
          ]
            .filter(Boolean)
            .join(" · "),
          nonReversibleNames.length
            ? {
                action: {
                  label: "Details",
                  onClick: () => setManualCleanupTools(nonReversibleTools),
                },
              }
            : undefined,
        );
        if (options.successMessage) toast.success(options.successMessage);
      } else if (options.successMessage !== null) {
        toast.success(
          options.successMessage ??
            "Message and following changes reverted",
        );
      }
      return true;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Revert failed");
      return false;
    } finally {
      setReverting(false);
      queueDrainBlockedRef.current = false;
      setSendLockTick((value) => value + 1);
    }
  }

  async function confirmRevert() {
    const target = revertTarget;
    const chatId = activeChatIdRef.current;
    if (!target || reverting || !chatId) return;
    if (busy) await stopAgent({ forRevert: true });
    const reverted = await revertMessage(target, {
      keepMessage: false,
      successMessage: "Message and following changes reverted",
    });
    if (reverted && activeChatIdRef.current === chatId) {
      setInput(target.content);
      setComposerSyncNonce((current) => current + 1);
      setReferences(target.references ?? []);
      setReferenceText(target.referenceText ?? "");
      setRestoredAttachments(target.attachments ?? []);
      setRevertTarget(null);
      window.setTimeout(() => textareaRef.current?.focus(), 0);
    }
  }

  function startEditing(message: Msg) {
    if (busy || reverting || !activeChatId || message.role !== "user") return;
    setEditingMessageId(message.id);
    setEditValue(message.content);
  }

  function cancelEditing() {
    if (reverting) return;
    setEditingMessageId(null);
    setEditValue("");
  }

  async function submitEdit(message: Msg) {
    const text = editValue.trim();
    if (!text || busy || reverting) return;
    const reverted = await revertMessage(message, {
      keepMessage: false,
      successMessage: null,
      forEdit: true,
    });
    if (!reverted) return;
    setEditingMessageId(null);
    setEditValue("");
    await send(
      undefined,
      text,
      [],
      false,
      message.referenceText,
      message.references,
      undefined,
      undefined,
      message.attachments,
    );
  }

  async function retryMessage(message: Msg) {
    if (reverting || !activeChatId || !message.content.trim()) return;
    if (busy) await stopAgent({ forRevert: true });
    const text = message.content.trim();
    const reverted = await revertMessage(message, {
      keepMessage: false,
      successMessage: null,
    });
    if (!reverted) return;
    queueDrainBlockedRef.current = false;
    await send(
      undefined,
      text,
      [],
      true,
      message.referenceText,
      message.references,
      undefined,
      undefined,
      message.attachments,
    );
  }

  async function attachProjectFileToNextChat(
    projectId: string,
    file: { id: string; name: string; mimeType: string },
  ) {
    try {
      openDraft({ projectId });
      const response = await fetch(
        `/api/projects/${encodeURIComponent(projectId)}/files/${encodeURIComponent(file.id)}`,
        { credentials: "same-origin" },
      );
      if (!response.ok) throw new Error(`Could not load ${file.name}.`);
      const blob = await response.blob();
      addPendingFiles([new File([blob], file.name, { type: file.mimeType })]);
      toast.success(`${file.name} attached to the next chat`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : `Could not attach ${file.name}.`);
    }
  }

  function activeAttachmentDraftKey() {
    return composerAttachmentKey(activeChatIdRef.current, incognito);
  }

  function persistDraftAttachments(key: string) {
    const ownerId = attachmentDraftOwnerRef.current;
    if (!ownerId || key === "__private_draft__" || privateAttachmentDraftKeys.current.has(key)) return;
    const chatId = key === "__draft__" ? null : key;
    const uploads = (pendingByChatRef.current.get(key) ?? []).flatMap((pending) => {
      const upload = completedPendingUpload(pending);
      return upload ? [upload] : [];
    });
    const stored = (restoredAttachmentsRef.current.get(chatId) ?? []).filter((entry): entry is StoredAttachment =>
      typeof entry.storedName === "string" && typeof entry.size === "number");
    try { saveDraftAttachments(window.localStorage, ownerId, chatId, { uploads, stored }); }
    catch { /* Storage may be unavailable; keep the in-memory draft. */ }
  }

  function setRestoredAttachments(next: MsgAttachment[] | ((previous: MsgAttachment[]) => MsgAttachment[])) {
    const chatId = activeChatIdRef.current;
    const attachments = typeof next === "function" ? next(restoredAttachmentsRef.current.get(chatId) ?? []) : next;
    restoredAttachmentsRef.current.set(chatId, attachments);
    setRestoredAttachmentsByChat(new Map(restoredAttachmentsRef.current));
    if (!incognito && !activeChatIncognito) persistDraftAttachments(activeAttachmentDraftKey());
  }

  function setPendingFiles(next: PendingFile[] | ((previous: PendingFile[]) => PendingFile[])) {
    const key = activeAttachmentDraftKey();
    if (incognito || activeChatIncognito) privateAttachmentDraftKeys.current.add(key);
    const previous = pendingByChatRef.current.get(key) || [];
    const files = typeof next === "function" ? next(previous) : next;
    pendingByChatRef.current.set(key, files);
    pendingFilesRef.current = files;
    setVisiblePendingFiles(files);
    persistDraftAttachments(key);
  }
  useLayoutEffect(() => {
    const previous = boundAttachmentOwnerRef.current;
    if (previous && previous !== draftOwnerId) {
      for (const files of pendingByChatRef.current.values()) {
        for (const pending of files) {
          if (pending.previewUrl?.startsWith("blob:")) URL.revokeObjectURL(pending.previewUrl);
        }
      }
      pendingByChatRef.current.clear();
      privateAttachmentDraftKeys.current.clear();
      restoredAttachmentsRef.current.clear();
      setRestoredAttachmentsByChat(new Map());
      pendingFilesRef.current = [];
      setVisiblePendingFiles([]);
    }
    boundAttachmentOwnerRef.current = draftOwnerId;
  }, [draftOwnerId]);
  useEffect(() => {
    // Resolve chat privacy before reading any draft from browser storage.
    if (loadingChatId) return;
    const key = composerAttachmentKey(activeChatId, incognito);
    const privateDraft = activeChatId ? activeChatIncognito : incognito;
    if (privateDraft) privateAttachmentDraftKeys.current.add(key);
    let pending = pendingByChatRef.current.get(key);
    if (draftOwnerId && !privateDraft && (!pending || !restoredAttachmentsRef.current.has(activeChatId))) {
      try {
        const saved = readDraftAttachments(window.localStorage, draftOwnerId, activeChatId);
        if (!pending) {
          pending = saved.uploads.map((upload) => ({
            id: upload.id, uploaded: upload,
            file: { name: upload.name, size: upload.size, type: upload.mimeType },
            previewUrl: `/api/file-uploads/${encodeURIComponent(upload.id)}/file`,
          }));
          pendingByChatRef.current.set(key, pending);
        }
        if (!restoredAttachmentsRef.current.has(activeChatId)) {
          restoredAttachmentsRef.current.set(activeChatId, saved.stored);
          setRestoredAttachmentsByChat(new Map(restoredAttachmentsRef.current));
        }
      } catch { /* Storage unavailable; do not block the composer. */ }
    }
    const files = pending ?? [];
    pendingFilesRef.current = files;
    setVisiblePendingFiles(files);
  }, [activeChatId, activeChatIncognito, draftOwnerId, incognito, loadingChatId]);

  function addPendingFiles(files: FileList | File[]) {
    if (loadingChatId || activeChatIdRef.current !== activeChatId) return;
    const list = Array.from(files).filter((f) => f.size > 0);
    if (!list.length) return;

    setPendingFiles((prev) => {
      const room = MAX_PENDING_FILES - prev.length;
      if (room <= 0) {
        toast.error(`Max ${MAX_PENDING_FILES} files`);
        return prev;
      }
      if (list.length > room) {
        toast.error(`Max ${MAX_PENDING_FILES} files`);
      }
      // The upload API validates the account limit before accepting file bytes.
      const nextFiles = list.slice(0, room);
      const owner = attachmentDraftOwnerRef.current;
      const privateDraft = incognito || activeChatIncognito;
      const next = nextFiles.map((file) => {
        const id = `pf-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
        const uploadTaskId = startUpload(file, { label: chatTitle || "New chat" });
        if (!privateDraft && owner) {
          void waitForUpload(uploadTaskId).then(() => {
            if (attachmentDraftOwnerRef.current !== owner) return;
            // The selected chat may have changed while bytes were uploading.
            for (const [key, pending] of pendingByChatRef.current) {
              if (pending.some((entry) => entry.id === id)) persistDraftAttachments(key);
            }
          }).catch(() => undefined);
        }
        return { id, uploadTaskId, file, previewUrl: URL.createObjectURL(file) };
      });
      return [...prev, ...next];
    });
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  function removePendingFile(id: string) {
    setPendingFiles((prev) => {
      const target = prev.find((p) => p.id === id);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      if (target?.uploadTaskId) cancelUpload(target.uploadTaskId);
      return prev.filter((p) => p.id !== id);
    });
  }

  function clearPendingFiles(key = activeAttachmentDraftKey(), sentFiles?: PendingFile[]) {
    const previous = pendingByChatRef.current.get(key) || [];
    const sentIds = sentFiles ? new Set(sentFiles.map((file) => file.id)) : undefined;
    for (const pending of previous) {
      if ((!sentIds || sentIds.has(pending.id)) && pending.previewUrl) URL.revokeObjectURL(pending.previewUrl);
    }
    const remaining = sentIds ? previous.filter((file) => !sentIds.has(file.id)) : [];
    pendingByChatRef.current.set(key, remaining);
    if (activeAttachmentDraftKey() === key) {
      pendingFilesRef.current = remaining;
      setVisiblePendingFiles(remaining);
    }
    persistDraftAttachments(key);
  }

  function onComposerPaste(e: ClipboardEvent<HTMLTextAreaElement>) {
    const items = e.clipboardData?.items;
    if (!items) return;
    const imageFiles: File[] = [];
    for (const item of Array.from(items)) {
      if (item.kind === "file" && item.type.startsWith("image/")) {
        const file = item.getAsFile();
        if (file && file.size > 0) imageFiles.push(file);
      }
    }
    if (!imageFiles.length) return;
    e.preventDefault();
    addPendingFiles(imageFiles);
  }

  async function submitQuestionAnswers(result: (QuestionAnswers & { uploadIds?: string[] }) | { cancelled: true }) {
    if (!pendingQuestion || answeringQuestion) return;
    const submittingQuestion = pendingQuestion;
    const submittingChatId = activeChatIdRef.current;
    setAnsweringQuestion(true);
    setQuestionError(null);
    setQuestionFieldErrors({});
    try {
      const res = await fetch("/api/chat/answer", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ questionId: submittingQuestion.questionId, ...("cancelled" in result ? { cancelled: true } : { values: result.values, uploadIds: result.uploadIds }), version: submittingQuestion.version }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; fieldErrors?: Record<string, string>; summary?: string; message?: Chat["messages"][number] };
      if (!res.ok) {
        if (pendingQuestionIdRef.current === submittingQuestion.questionId) setQuestionFieldErrors(data.fieldErrors || {});
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      window.dispatchEvent(new Event("metis:notifications-changed"));
      if ((data.message || data.summary) && submittingChatId === activeChatIdRef.current) {
        const messageId = `question-answer-${submittingQuestion.questionId}`;
        const answerMessage = data.message ? mapApiMessages([data.message])[0] : { id: messageId, role: "user" as const, content: data.summary!, createdAt: new Date().toISOString() };
        setMessages(current => current.some(message => message.id === messageId) ? current : [...current, answerMessage]);
      }
      if (pendingQuestionIdRef.current === submittingQuestion.questionId) {
        pendingQuestionIdRef.current = null;
        setPendingQuestion(null);
      }
      if (submittingChatId) setAttentionChatIds(current => current.filter(id => id !== submittingChatId));
    } catch (error) {
      if (pendingQuestionIdRef.current === submittingQuestion.questionId) setQuestionError(error instanceof Error ? error.message : "Answer failed. Try again.");
    } finally { setAnsweringQuestion(false); }
  }

  async function submitApprovalDecision(decision: ApprovalDecisionValue) {
    if (!pendingApproval || resolvingApproval) return;
    setResolvingApproval(true);
    try {
      const response = await fetch("/api/chat/approval", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ approvalId: pendingApproval.id, decision }),
      });
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`);
      setPendingApproval(null);
      if (activeChatIdRef.current) await loadChat(activeChatIdRef.current, { forceReload: true });
      await loadChats();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Approval failed");
    } finally {
      setResolvingApproval(false);
    }
  }

  async function cancelPendingQuestion() {
    await submitQuestionAnswers({ cancelled: true });
  }

  async function dismissInterruptedRun() {
    setRecoveryStatus(null);
    setRecoveryJobId(null);
    setRecoveryCanResume(false);
    if (!activeChatId || activeChatIncognito) return;
    try {
      await fetch("/api/recovery", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chatId: activeChatId,
          checkpoint: "recovery",
          runStatus: "idle",
          resumeMarker: { safe: true, reason: "Interrupted run dismissed." },
        }),
      });
    } catch {
      // Local dismiss still stands if the snapshot write fails.
    }
  }

  async function resumeInterruptedRun() {
    if (!activeChatId || !recoveryJobId) return;
    try {
      const response = await fetch("/api/chat/resume", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId: activeChatId, jobId: recoveryJobId }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || "Could not resume the interrupted run.");
      setRecoveryStatus("restored");
      setBusySynced(true);
      toast.success("Run queued for manual resume");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not resume the interrupted run.");
    }
  }

  function applyServerQueuedMessages(chatId: string, server: PersistedQueuedMessage[], removedIds?: string[]) {
    if (activeChatIdRef.current !== chatId) return;
    for (const id of removedIds ?? []) removedIdsFor(chatId).add(id);
    const consumed = new Set<string>((stateRef.current.chatId === chatId ? stateRef.current.messages : [])
      .filter((message) => message.role === "user" && !queuedSendRef.current.has(message.id))
      .map((message) => message.id));
    setQueuedState((current) => {
      // A null owner marks a cached/loading view whose queue is not yet hydrated.
      if (current.chatId !== null && current.chatId !== chatId) return current;
      const items = current.chatId === chatId ? current.messages : [];
      const messages = mergeQueuedFollowUps(
        items,
        server.map((message) => ({ ...message, files: [] as PendingFile[], storedAttachments: message.attachments })),
        { consumedIds: consumed, removedIds: removedIdsFor(chatId) },
      );
      return current.chatId === chatId && messages === current.messages ? current : { chatId, messages };
    });
  }
  applyServerQueuedMessagesRef.current = applyServerQueuedMessages;

  function persistQueuedFollowUps(chatId: string | null, items: QueuedMessage[], keepalive = false) {
    if (!chatId || activeChatIdRef.current !== chatId ||
      stateRef.current.chatId !== chatId || stateRef.current.queueChatId !== chatId || stateRef.current.loadingChatId) return;
    const consumed = new Set<string>(stateRef.current.messages
      .filter((message) => message.role === "user" && !queuedSendRef.current.has(message.id))
      .map((message) => message.id));
    const removed = removedIdsFor(chatId);
    const payload = items.filter((item) => !consumed.has(item.id) && !removed.has(item.id));
    // Queue removals use DELETE or dispatch; an empty autosave has no work.
    if (!payload.length) return;
    void saveQueuedFollowUps(chatId, payload.map(({ id, text, referenceText, references, storedAttachments, uploadIds, assistantDeviceId }) => ({
      id,
      text,
      ...(assistantDeviceId ? { assistantDeviceId } : {}),
      ...(referenceText ? { referenceText } : {}),
      ...(references?.length ? { references } : {}),
      ...(storedAttachments?.length ? { attachments: storedAttachments } : {}),
      ...(uploadIds?.length ? { uploadIds } : {}),
    })), { request: fetch, keepalive }).catch((error) => {
      toast.error(error instanceof Error ? error.message : "Could not save queued messages.");
    });
  }

  function queueCurrentMessage(text: string, files: PendingFile[], correction?: { ownerId: string; word: string }) {
    if (activeChatIdRef.current !== activeChatId || loadingChatId || queuedState.chatId !== activeChatId ||
      stateRef.current.chatId !== activeChatId || stateRef.current.queueChatId !== activeChatId || stateRef.current.loadingChatId) return;
    const uploadIds: string[] = [];
    const queuedFiles: PendingFile[] = [];
    for (const pending of files) {
      const uploaded = completedPendingUpload(pending);
      if (!uploaded) {
        toast.error("Wait for attachments to finish uploading before queuing.");
        return;
      }
      uploadIds.push(uploaded.id);
      // The composer releases its blob URL when cleared. A completed upload's
      // authenticated URL stays usable in the queue and on moving it back to edit.
      queuedFiles.push({ ...pending, previewUrl: `/api/file-uploads/${encodeURIComponent(uploaded.id)}/file`, fromQueue: true });
    }
    const current = stateRef.current.queuedMessages.filter((item) => !activeChatId || !removedIdsFor(activeChatId).has(item.id));
    if (!files.length && !restoredAttachments.length && text && current.some((item) => item.text === text && !item.files.length && !item.storedAttachments?.length && !item.uploadIds?.length)) return;
    const id = `q-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    if (activeChatId && correction) queuedVoiceCorrectionsRef.current!.remember(activeChatId, correction.ownerId, id, correction.word);
    const next = [
      ...current,
      {
        id,
        text,
        files: queuedFiles,
        ...(uploadIds.length ? { uploadIds } : {}),
        ...(referenceText.trim() ? { referenceText: referenceText.trim() } : {}),
        ...(references.length ? { references: [...references] } : {}),
        ...(restoredAttachments.length ? { storedAttachments: [...restoredAttachments] } : {}),
      },
    ];
    // Network handoff and the lifecycle snapshot must happen in this event,
    // before React schedules a render or the browser freezes a hidden tab.
    stateRef.current.queuedMessages = next;
    setQueuedMessages(next);
    persistQueuedFollowUps(activeChatId, next);
    setComposerFullscreen(false);
    setInputGuarded("", "queued");
    setComposerSyncNonce((current) => current + 1);
    setReferenceText("");
    setReferences([]);
    clearPendingFiles();
    setRestoredAttachments([]);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  async function sendQueuedMessage(message: QueuedMessage) {
    if (activeChatIdRef.current !== activeChatId || loadingChatId || queuedState.chatId !== activeChatId ||
      !queuedMessages.some((item) => item.id === message.id)) return;
    if (pendingQuestion || pendingQuestionIdRef.current || answeringQuestion) {
      toast.info("Answer the agent's question before sending queued messages.");
      return;
    }
    if (queuedSendRef.current.has(message.id)) return;
    const activeId = activeChatIdRef.current;
    const activeRuntime = activeId ? runtimeRef.current.get(activeId) : undefined;
    const sendLockKey = activeId || "__draft__";
    const canStart = shouldStartQueuedFollowUp({
      drainInFlight: queueDrainRef.current || queuedSendRef.current.size > 0,
      sendInFlight: sendInFlightKeysRef.current.has(sendLockKey),
      busy: busy || busyRef.current,
      waitingForQuestion: Boolean(pendingQuestion || pendingQuestionIdRef.current),
      hasActiveRuntime: Boolean(activeRuntime),
      interruptActiveRun: true,
    });
    if (!canStart) {
      toast.info("Wait for the previous message to be accepted, then try Send now again.");
      return;
    }
    if (!modelId.trim()) {
      toast.error("Select a model first");
      return;
    }
    activeRuntime?.abortController.abort();
    queuedSendRef.current.add(message.id);
    queueDrainRef.current = true;
    queueDrainBlockedRef.current = true;
    let released = false;
    const releaseQueueSubmission = () => {
      if (released) return;
      released = true;
      queuedSendRef.current.delete(message.id);
      queueDrainRef.current = queuedSendRef.current.size > 0;
      queueDrainBlockedRef.current = false;
      setSendLockTick((value) => value + 1);
    };
    try {
      await send(
        undefined,
        message.text,
        message.files,
        true,
        message.referenceText,
        message.references,
        message.id,
        () => {
          releaseQueueSubmission();
          setQueuedMessages((current) => current.filter((item) => item.id !== message.id));
        },
        message.storedAttachments,
        true,
        message.uploadIds,
      );
    } finally {
      releaseQueueSubmission();
    }
  }

  async function removeMessageFromQueue(message: QueuedMessage, onRemoved?: () => void) {
    if (activeChatIdRef.current !== activeChatId || loadingChatId || queuedState.chatId !== activeChatId) return false;
    const chatId = activeChatId;
    const index = queuedMessages.findIndex((item) => item.id === message.id);
    if (index < 0 || queuedSendRef.current.has(message.id)) return false;
    try {
      return await removeQueuedFollowUp({
        chatId,
        messageId: message.id,
        retainDraftPreviews: Boolean(onRemoved),
        removedIds: removedIdsFor(chatId ?? ""),
        removeLocally: () => {
          setQueuedMessages((current) => current.filter((item) => item.id !== message.id));
          onRemoved?.();
          if (!chatId) return;
          const cached = chatCacheRef.current.get(chatId);
          if (!cached) return;
          const next = {
            ...cached,
            queuedMessages: (cached.queuedMessages ?? []).filter((item) => item.id !== message.id),
            removedQueuedMessageIds: [...removedIdsFor(chatId)],
          };
          chatCacheRef.current.set(chatId, next);
          if (!next.incognito) void writeClientChatSnapshot(chatCacheScope, chatId, next);
        },
        restoreLocally: () => {
          if (chatId) {
            chatCacheRef.current.delete(chatId);
            void deleteClientChatSnapshot(chatCacheScope, chatId);
          }
          if (activeChatIdRef.current !== chatId) return;
          setQueuedMessages((current) => {
            if (current.some((item) => item.id === message.id)) return current;
            const next = [...current];
            next.splice(Math.max(0, index), 0, message);
            return next;
          });
        },
      });
    } catch (error) {
      toast.error(onRemoved
        ? "Could not remove the original queued message. It is still queued; your draft has been kept."
        : error instanceof Error ? error.message : "Could not remove queued message");
      return false;
    }
  }

  async function editQueuedMessage(message: QueuedMessage) {
    const sendLockKey = activeChatIdRef.current || "__draft__";
    if (sendInFlightKeysRef.current.has(sendLockKey)) return;
    const editLockKey = "queue-edit:" + sendLockKey;
    let locked = false;
    try {
      // Transfer the draft in the same event as the optimistic removal. The DELETE
      // acknowledgement must never gate editing or overwrite a newer draft/chat.
      await removeMessageFromQueue(message, () => {
        // Keep submission blocked until the original can no longer be sent too.
        sendInFlightKeysRef.current.add(sendLockKey);
        sendInFlightKeysRef.current.add(editLockKey);
        locked = true;
        setSendLockTick((value) => value + 1);
        handleComposerInputChange(message.text, message.text.length);
        if (inputCommitTimerRef.current) window.clearTimeout(inputCommitTimerRef.current);
        inputCommitTimerRef.current = 0;
        setInput(message.text);
        setComposerSyncNonce((current) => current + 1);
        setReferenceText(message.referenceText ?? "");
        setReferences(message.references ?? []);
        setPendingFiles(message.files);
        setRestoredAttachments(message.storedAttachments ?? []);
        setReferenceMenu(null);
        setSlashMenu(null);
        if (fileInputRef.current) fileInputRef.current.value = "";
        const chatId = activeChatIdRef.current;
        window.setTimeout(() => {
          if (activeChatIdRef.current === chatId) textareaRef.current?.focus();
        }, 0);
      });
    } finally {
      if (locked) {
        sendInFlightKeysRef.current.delete(sendLockKey);
        sendInFlightKeysRef.current.delete(editLockKey);
        setSendLockTick((value) => value + 1);
      }
    }
  }

  function moveQueuedMessage(messageId: string, direction: -1 | 1) {
    setQueuedMessages((current) => {
      const index = current.findIndex((item) => item.id === messageId);
      const target = index + direction;
      if (index < 0 || target < 0 || target >= current.length) return current;
      const next = [...current];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }

  function dropQueuedMessage(targetId: string) {
    if (!draggedQueueId || draggedQueueId === targetId) return;
    setQueuedMessages((current) => {
      const from = current.findIndex((item) => item.id === draggedQueueId);
      const to = current.findIndex((item) => item.id === targetId);
      if (from < 0 || to < 0) return current;
      const next = [...current];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return next;
    });
  }

  async function stopAgent(options: { forRevert?: boolean } = {}) {
    const activeId = activeChatIdRef.current;
    if (options.forRevert) queueDrainBlockedRef.current = true;
    else queueDrainBlockedRef.current = false;
    if (activeId) runtimeRef.current.get(activeId)?.abortController.abort();
    if (activeId) clearChatRunning(activeId);
    if (activeId) {
      await fetch("/api/chat/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId: activeId }),
      }).catch(() => undefined);
    }
    setBusySynced(false);
    setLiveStatus("");
  }

  async function buildPlan(
    plan: { title: string; content: string; workspaceLink?: string },
    options: { multiAgent?: boolean } = {},
  ) {
    // React `busy` can lag by a render. Guard Build with refs as well so a
    // double-click or stale plan card cannot submit the same implementation
    // run twice before the disabled state paints.
    const sendLockKey = activeChatIdRef.current || "__draft__";
    if (busyRef.current || sendInFlightKeysRef.current.has(sendLockKey) || buildPlanInFlightRef.current || reverting) return;
    buildPlanInFlightRef.current = true;
    try {
      await selectMode("agent");
      setWorkspaceTab("plan");
      setWorkspaceOpen(true);
      const named = plan.workspaceLink
        ? `[${plan.title}](${plan.workspaceLink})`
        : `"${plan.title}"`;
      const prompt = options.multiAgent
        ? `Build ${named} using parallel subagents for independent streams. Keep this chat as coordinator: give each subagent a tight scoped prompt, do not overlap files, then synthesize. After spawning, mention each as [Name](subagent://Name) so they open on click. Follow the plan already open in the side panel — do not paste it again.`
        : `Build ${named}. Follow the plan already open in the side panel and implement it. If you spawn subagents, mention them as [Name](subagent://Name).`;
      await send(undefined, prompt, [], true);
    } finally {
      buildPlanInFlightRef.current = false;
    }
  }

  function openCalendar() {
    persistActiveSnapshot();
    setNotesOpen(false);
    setAutomationsOpen(false);
    setWorkspaceOpen(false);
    setAccountView(null);
    setMobileNavOpen(false);
    navigateChat("calendar");
  }

  function openWorkspaceTab(tab: WorkspaceCommandTab, toggle = false) {
    if (toggle && workspaceTab === tab) {
      setWorkspaceFullscreen(false);
      setWorkspaceOpen(false);
      return;
    }
    if (tab === "plan" || tab === "canvas") {
      const selected = workspaces.find(item => item.id === activeWorkspaceId && item.type === tab)
        || workspaces.find(item => item.type === tab);
      setActiveWorkspaceId(selected?.id ?? null);
    }
    setWorkspaceTab(tab);
    setWorkspaceMounted(true);
    setWorkspaceOpen(true);
  }

  async function createWorkspaceFromComposer(type: "canvas" | "plan") {
    try { await createWorkspace(type); }
    catch (error) { toast.error(error instanceof Error ? error.message : "Could not create workspace."); }
  }

  function toggleWorkspace() {
    if (workspaceOpen) {
      setWorkspaceFullscreen(false);
      setWorkspaceOpen(false);
      return;
    }
    const selected = workspaces.find((item) => item.id === activeWorkspaceId) || workspaces[0];
    if (isAgentChat && (workspaceTab === "team" || (!selected && (workspaceTab === "canvas" || workspaceTab === "plan")))) {
      setWorkspaceTab("team");
      setWorkspaceMounted(true);
      setWorkspaceOpen(true);
      return;
    }
    if (selected) {
      setActiveWorkspaceId(selected.id);
      if (workspaceTab === "canvas" || workspaceTab === "plan") {
        setWorkspaceTab(selected.type);
      }
    } else if (workspaceTab === "canvas" || workspaceTab === "plan") {
      // An empty Canvas tab reads like a panel that never loaded. Open a real,
      // immediately useful surface instead; generated canvases/plans still
      // switch themselves into view as soon as they arrive.
      setWorkspaceTab(browserEnabled ? "browser" : "files");
    }
    setWorkspaceMounted(true);
    setWorkspaceOpen(true);
  }

  async function cancelSubagent(target: ActiveSubagent | null = selectedSubagent) {
    const childChatId = target?.subagent?.chatId;
    if (!target || !childChatId || cancellingSubagent) return;
    setCancellingSubagent(true);
    try {
      const response = await fetch("/api/chat/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId: childChatId }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
      setActiveSubagent((current) => current?.id === target.id ? { ...current, status: "cancelled" } : current);
      setMessages((current) => current.map((message) => ({
        ...message,
        parts: (message.parts ?? partsFromFlat(message)).map((part) =>
          part.type === "tool" && part.id === target.id
            ? { ...part, status: "cancelled" }
            : part,
        ),
      })).map((message) => ({ ...message, ...withSyncedFlat(message.parts ?? []) })));
      toast.info("Subagent cancelled");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not cancel subagent");
    } finally {
      setCancellingSubagent(false);
    }
  }

  function offerVoiceDictionaryCorrection(word: string, ownerId: string, chatId?: string) {
    const inScope = () => voiceDictionaryOwnerRef.current === ownerId && !stateRef.current.incognito &&
      (!chatId || activeChatIdRef.current === chatId);
    if (!inScope()) return;
    let clicked = false;
    const removeToast = () => { queuedVoiceToastsRef.current.delete(id); };
    const id = toast.info("Add transcription correction?", {
      description: word,
      ...(chatId ? { onDismiss: removeToast, onAutoClose: removeToast } : {}),
      action: { label: "Add to dictionary", onClick: async () => {
        removeToast();
        if (clicked || !inScope()) return;
        clicked = true;
        try {
          const response = await fetch("/api/voice/dictionary", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ word, expectedOwnerId: ownerId }),
          });
          const result = await response.json().catch(() => null) as { added?: boolean; error?: string } | null;
          if (!response.ok || typeof result?.added !== "boolean") throw new Error(result?.error || "Could not save dictionary entry.");
          if (!inScope()) return;
          window.dispatchEvent(new Event("metis:voice-dictionary-changed"));
          toast.success(result.added ? "Added to dictionary" : "Already in dictionary", {
            action: { label: "View dictionary", onClick: () => {
              if (!inScope()) return;
              setSettingsTab("general");
              setSettingsSectionRequest("settings-dictionary");
              setSettingsOpen(true);
            } },
          });
        } catch (error) {
          if (inScope()) toast.error(error instanceof Error ? error.message : "Could not save dictionary entry.");
        }
      } },
    });
    if (chatId) queuedVoiceToastsRef.current.set(id, { chatId, ownerId });
  }
  offerVoiceDictionaryCorrectionRef.current = offerVoiceDictionaryCorrection;

  async function send(
    e?: FormEvent | KeyboardEvent,
    textOverride?: string,
    attachmentsOverride?: PendingFile[],
    force = false,
    referenceTextOverride?: string,
    referencesOverride?: ReferenceItem[],
    messageIdOverride?: string,
    onAccepted?: () => void,
    storedAttachmentsOverride?: MsgAttachment[],
    sendQueuedNow = false,
    queuedUploadIdsOverride?: string[],
  ) {
    if (chainSelectionBusyRef.current) { e?.preventDefault(); return; }
    if (reverting || loadingChatId || activeChatIdRef.current !== activeChatId) return;
    if (
      e &&
      "key" in e &&
      shouldIgnoreComposerEnter({
        key: e.key,
        shiftKey: e.shiftKey,
        repeat: e.repeat,
        isComposing: e.nativeEvent.isComposing,
        keyCode: e.nativeEvent.keyCode,
      })
    ) {
      return;
    }
    e?.preventDefault();
    const isOverride = textOverride !== undefined;
    if (!isOverride && sendInFlightKeysRef.current.has("queue-edit:" + (activeChatIdRef.current || "__draft__"))) {
      toast.info("Wait for the queued message to finish moving before sending.");
      return;
    }
    // Read the live task map: Enter/form submission can beat the next React render.
    if (hasUnfinishedComposerUploads(attachmentsOverride ?? pendingFilesRef.current, getUploadStatus)) return;
    const live = textOverride ?? composerLiveText(textareaRef.current ? composerPlainText(textareaRef.current, "Message Metis…") : "", input);
    let text = live.trim();
    const slashCommand = !isOverride ? matchSlashCommand(text) : null;
    if (slashCommand?.id === "btw") {
      setSlashMenu(null);
      if (!slashCommand.argument) {
        toast.info("Type /btw followed by a side question.");
        return;
      }
      if (!activeChatId || incognito || pendingFilesRef.current.length || restoredAttachments.length ||
          references.length || referenceText.trim()) {
        toast.error("Ask a text-only side question in an active private chat.");
        return;
      }
      const previous = sideQuestionRequest.current;
      if (previous?.pending) return;
      const question = slashCommand.argument;
      const submission = {
        chatId: activeChatId, question,
        requestId: previous?.chatId === activeChatId && previous.question === question
          ? previous.requestId : crypto.randomUUID(),
        pending: true,
      };
      sideQuestionRequest.current = submission;
      try {
        const response = await fetch(`/api/chats/${encodeURIComponent(activeChatId)}/side-question`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ question, requestId: submission.requestId }),
        });
        const result = await response.json().catch(() => ({})) as { chatId?: string; error?: string };
        if (!response.ok || !result.chatId) throw new Error(result.error || "Could not send the side question.");
        sideQuestionRequest.current = null;
        if (activeChatIdRef.current === activeChatId &&
            textareaRef.current && composerPlainText(textareaRef.current, "Message Metis…").trim() === text) {
          setInputGuarded("", "submitted");
          setComposerSyncNonce(value => value + 1);
        }
        const sideChatId = result.chatId;
        void loadChats();
        toast.success("Side question queued", {
          description: "The original run continues.",
          action: { label: "Open side chat", onClick: () => { void loadChat(sideChatId); } },
        });
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Could not send the side question.");
      } finally {
        submission.pending = false;
      }
      return;
    }
    // An explicitly typed standalone /goal with text keeps the existing
    // set-and-send shortcut. The menu action, including inline use, never sends.
    const explicitGoal = slashCommand?.id === "goal" && slashCommand.argument ? slashCommand : null;
    if (!isOverride && slashMenu?.trigger && !explicitGoal) {
      selectSlashCommand(slashRows[selectedSlashIndex]);
      return;
    }
    if (!isOverride && !explicitGoal) {
      const trigger = slashTrigger(live, live.length) ??
        (slashCommand?.id === "goal" ? slashTrigger(live, live.trimEnd().length) : null);
      if (trigger && !live.slice(0, trigger.start ?? 0).trim()) { openSlashMenu(trigger); return; }
      if (/^\/[a-z-]+(?:\s|$)/i.test(text)) { toast.error("Unknown slash command"); return; }
    }
    let goalMessage: string | null = null;
    if (explicitGoal) {
      const action = goalCommandAction(explicitGoal.argument);
      const goal = action.kind === "set" ? action.goal : "";
      try {
        const goalChatId = await saveComposerGoal(goal, activeChatIdRef.current, [...chatGoalReferences, ...references]);
        if (activeChatIdRef.current !== goalChatId) return;
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Could not save the chat goal.");
        return;
      }
      setReferenceMenu(null);
      setSlashMenu(null);
      if (!goal) {
        setComposerFullscreen(false);
        setInputGuarded("", "submitted");
        setReferences([]);
        setComposerSyncNonce((current) => current + 1);
        toast.success("Chat goal cleared");
        return;
      }
      goalMessage = goal;
      text = goal;
    }
    const filesToSend = attachmentsOverride ?? pendingFilesRef.current;
    const referencesToSend = incognito ? [] : (referencesOverride ?? references);
    const storedAttachmentsToSend = storedAttachmentsOverride ?? restoredAttachments;
    const hasComposerContent =
      Boolean(text) ||
      filesToSend.length > 0 ||
      Boolean(queuedUploadIdsOverride?.length) ||
      storedAttachmentsToSend.length > 0 ||
      referencesToSend.length > 0 ||
      !incognito && Boolean((referenceTextOverride ?? referenceText).trim());
    const duplicate = isDuplicateComposerSend(text, lastSendFingerprintRef.current);
    const sendLockKey = activeChatIdRef.current || "__draft__";
    const sendInFlightForChat = sendInFlightKeysRef.current.has(sendLockKey);
    const activeRuntime = activeChatIdRef.current
      ? runtimeRef.current.get(activeChatIdRef.current)
      : undefined;
    const action = decideComposerSend({
      force,
      isOverride,
      hasContent: hasComposerContent,
      sendInFlight: sendInFlightForChat,
      busy: busy || busyRef.current,
      waitingForQuestion: Boolean(pendingQuestion || pendingQuestionIdRef.current),
      duplicate,
      hasActiveRuntime: Boolean(activeRuntime),
    });
    if (action === "ignore") return;
    if (action === "queue") {
      reportUxEvent("send_rejected", {
        reason: duplicate ? "duplicate_fingerprint" : decideReasonForAction(action, { sendInFlight: sendInFlightForChat, busy, pendingQuestion, hasComposerContent }),
      });
    }
    if (text) lastSendFingerprintRef.current = { text, at: Date.now() };
    const correctionOwner = authenticatedOwner;
    const correction = !isOverride && !explicitGoal ? voiceDictionaryCorrection({
      insertion: voiceInsertionRef.current, text, ownerId: correctionOwner, chatId: activeChatIdRef.current, incognito,
    }) : null;
    if (action === "queue") {
      queueCurrentMessage(text, filesToSend, correction && correctionOwner ? { ownerId: correctionOwner, word: correction } : undefined);
      return;
    }
    setBusySynced(true);
    sendInFlightKeysRef.current.add(sendLockKey);
    const sendStartedAt = Date.now();
    let submitLockReleased = false;
    const releaseSubmitLock = () => {
      if (submitLockReleased) return;
      submitLockReleased = true;
      sendInFlightKeysRef.current.delete(sendLockKey);
      setSendLockTick((value) => value + 1);
    };
    let sendSucceeded = false;
    try {
      await sendInner(
        e,
        goalMessage ?? textOverride,
        attachmentsOverride,
        force,
        referenceTextOverride,
        referencesOverride,
        messageIdOverride,
        () => {
          // The POST has been accepted. Keep the run itself scoped through
          // runtimeRef/busy, but do not hold a global composer lock for the
          // entire SSE stream: that incorrectly queues messages in other chats.
          releaseSubmitLock();
          if (correction && correctionOwner) offerVoiceDictionaryCorrection(correction, correctionOwner);
          onAccepted?.();
        },
        storedAttachmentsOverride,
        Boolean(goalMessage),
        sendQueuedNow,
        queuedUploadIdsOverride,
      );
      sendSucceeded = true;
    } catch (error) {
      if (!(error instanceof Error && error.name === "AbortError")) {
        notifyClientError(error, { title: "Message could not be sent" });
        reportClientError(error instanceof Error ? error.message : "Message could not be sent", {
          stack: error instanceof Error ? error.stack : undefined,
        });
      }
    } finally {
      releaseSubmitLock();
      if (!sendSucceeded && !runtimeRef.current.has(activeChatIdRef.current || "")) setBusySynced(false);
      reportUxEvent("send_stream_completed", {
        durationMs: Date.now() - sendStartedAt,
        ok: sendSucceeded,
      });
    }
  }

  function decideReasonForAction(
    action: string,
    ctx: {
      sendInFlight: boolean;
      busy: boolean;
      pendingQuestion: unknown;
      hasComposerContent: boolean;
    },
  ): string {
    if (ctx.sendInFlight) return "lock_held";
    if (ctx.pendingQuestion) return "pending_question";
    if (ctx.busy) return "busy";
    if (!ctx.hasComposerContent) return "empty";
    return action;
  }

  async function sendInner(
    e?: FormEvent | KeyboardEvent,
    textOverride?: string,
    attachmentsOverride?: PendingFile[],
    force = false,
    referenceTextOverride?: string,
    referencesOverride?: ReferenceItem[],
    messageIdOverride?: string,
    onAccepted?: () => void,
    storedAttachmentsOverride?: MsgAttachment[],
    asComposerSubmission = false,
    sendQueuedNow = false,
    queuedUploadIdsOverride?: string[],
  ) {
    const text = (textOverride ?? composerLiveText(textareaRef.current ? composerPlainText(textareaRef.current, "Message Metis…") : "", input)).trim();
    const filesToSend = attachmentsOverride ?? pendingFilesRef.current;
    const uploadOriginKey = activeAttachmentDraftKey();
    const referencesToSend = incognito ? [] : (referencesOverride ?? references);
    const storedAttachmentsToSend = storedAttachmentsOverride ?? restoredAttachments;
    const isOverride = textOverride !== undefined && !asComposerSubmission;
    const hasComposerContent =
      Boolean(text) ||
      filesToSend.length > 0 ||
      Boolean(queuedUploadIdsOverride?.length) ||
      storedAttachmentsToSend.length > 0 ||
      referencesToSend.length > 0 ||
      !incognito && Boolean((referenceTextOverride ?? referenceText).trim());
    if (
      (pendingQuestion && !isOverride) ||
      (!hasComposerContent)
    ) {
      if (!isOverride && hasComposerContent && pendingQuestion) {
        reportUxEvent("send_queued", {
          reason: "pending_question",
        });
        queueCurrentMessage(text, filesToSend);
        setBusySynced(false);
      } else if (!hasComposerContent) {
        reportUxEvent("send_rejected", { reason: "empty" });
      }
      if (!hasComposerContent) setBusySynced(false);
      return;
    }
    if (!modelId.trim()) {
      reportUxEvent("send_rejected", { reason: "no_model" });
      toast.error("Select a model first");
      setBusySynced(false);
      return;
    }

    setBusySynced(true);
    const chatId = await ensureChatId();
    if (!chatId) {
      reportUxEvent("send_rejected", { reason: "chat_create_failed" });
      toast.error("Could not create chat");
      setBusySynced(false);
      return;
    }

    if (!isOverride) clearPendingFiles(pendingByChatRef.current.has(chatId) ? chatId : uploadOriginKey, filesToSend);
    if (!isOverride && activeChatIdRef.current === chatId) {
      setComposerFullscreen(false);
      setInputGuarded("", "submitted");
      draftInputRef.current = "";
      setComposerSyncNonce((current) => current + 1);
      window.setTimeout(() => textareaRef.current?.focus(), 0);
      setReferenceText("");
      setReferences([]);
      setRestoredAttachments([]);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
    if (!force) queueDrainBlockedRef.current = false;
    setRecoveryStatus(null);
    setLiveStatus("");

    const localAttachments: MsgAttachment[] = [
      ...storedAttachmentsToSend,
      ...filesToSend.map((pending) => {
        const uploaded = completedPendingUpload(pending);
        return pendingFileAttachment(pending, uploaded ? `/api/file-uploads/${encodeURIComponent(uploaded.id)}/file` : pending.previewUrl);
      }),
    ];

    const localCreatedAt = new Date().toISOString();
    const userMsg: Msg = {
      id: messageIdOverride || `u-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      role: "user",
      createdAt: localCreatedAt,
      ...(modeProjectId ? { authorName: username } : {}),
      content:
        text ||
        (localAttachments.length
          ? `Attached ${localAttachments.length} file${localAttachments.length === 1 ? "" : "s"}`
          : ""),
      ...(!incognito && (referenceTextOverride ?? referenceText).trim()
        ? { referenceText: (referenceTextOverride ?? referenceText).trim() }
        : {}),
      ...(localAttachments.length ? { attachments: localAttachments } : {}),
      ...(referencesToSend.length ? { references: [...referencesToSend] } : {}),
    };
    let asstId = `a-${Date.now()}`;
    setMessages((m) => [
      ...m,
      userMsg,
      { id: asstId, role: "assistant", content: "", createdAt: localCreatedAt, parts: [], streaming: true },
    ]);

    if (!chatTitle || chatTitle === "New chat") {
      const autoSource =
        text ||
        (localAttachments.length
          ? `Attached ${localAttachments.length} file${localAttachments.length === 1 ? "" : "s"}`
          : "New chat");
      const auto =
        autoSource.length > 48 ? `${autoSource.slice(0, 48)}…` : autoSource;
      setChatTitle(auto);
    }

    const ac = new AbortController();
    const generation = createClientId();
    markChatRunning(chatId, {
      abortController: ac,
      assistantMessageId: asstId,
      generation,
    });
    void refreshActiveChatFromServer(chatId);
    let submissionAccepted = false;

    try {
      const uploadIds = filesToSend.length ? await Promise.all(filesToSend.map(async (pending) => {
        if (pending.uploaded) return pending.uploaded.id;
        const taskId = pending.uploadTaskId || startUpload(pending.file, { label: chatTitle || "Chat" });
        return (await waitForUpload(taskId)).id;
      })) : (queuedUploadIdsOverride ?? []);

      let res = await fetch("/api/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Metis-Device-Id": getMetisDeviceId(),
        },
        body: JSON.stringify({
          chatId,
          messageId: userMsg.id,
          ...(sendQueuedNow ? { sendQueuedNow: true } : {}),
          message: text,
          streamDeviceId: getMetisDeviceId() || undefined,
          referenceText: !incognito ? ((referenceTextOverride ?? referenceText) || undefined) : undefined,
          references: referencesToSend.length ? referencesToSend : undefined,
          agentId: agentId || undefined,
          modelId,
          modelParams,
          ...(uploadIds.length
            ? { uploadIds }
            : {}),
          ...(storedAttachmentsToSend.length
            ? { storedAttachments: storedAttachmentsToSend }
            : {}),
          incognito,
        }),
        signal: ac.signal,
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: res.statusText }));
        const msg =
          (err as { error?: string }).error || `HTTP ${res.status}`;
        notifyClientError(msg, { title: "Message could not be sent", key: `send-error:${userMsg.id}` });
        if (sendQueuedNow) {
          if (activeChatIdRef.current === chatId) {
            setMessages((m) => m.filter((x) => x.id !== userMsg.id && x.id !== asstId));
            setBusySynced(false);
          }
          return;
        }
        if (activeChatIdRef.current === chatId) {
          setMessages((m) =>
            m.map((x) =>
              x.id === asstId
                ? { ...x, content: "", errorMessage: msg, streaming: false }
                : x,
            ),
          );
          setBusySynced(false);
        }
        return;
      }

      let runJobId: string | undefined;
      const streamType = res.headers.get("content-type") || "";
      const jsonAccepted = !streamType.includes("text/event-stream") && (res.status === 202 || streamType.includes("application/json"));
      submissionAccepted = true;
      if (!jsonAccepted) onAccepted?.();
      if (jsonAccepted) {
        const queued = (await res.json().catch(() => ({}))) as { jobId?: string; queueMessage?: string };
        onAccepted?.();
        if (queued.queueMessage && activeChatIdRef.current === chatId) {
          setLiveStatus(queued.queueMessage);
        }
        if (!queued.jobId) throw new Error("The server did not return a job id");
        runJobId = queued.jobId;
        res = await fetch(
          `/api/runs?chatId=${encodeURIComponent(chatId)}&jobId=${encodeURIComponent(queued.jobId)}&events=1&stream=1&deviceId=${encodeURIComponent(getMetisDeviceId())}`,
          { cache: "no-store", signal: ac.signal, headers: { "X-Metis-Device-Id": getMetisDeviceId() } },
        );
        if (!res.ok) throw new Error(`Stream connection failed (HTTP ${res.status})`);
      }

      let reader = res.body?.getReader();
      if (!reader) throw new Error("No response body");
      let decoder = new TextDecoder();
      let buffer = "";
      let lastEventId = 0;
      let terminalEventSeen = false;
      let retryAssistantPending = false;
      let reconnectAttempts = 0;

      const reconnectRunStream = async () => {
        if (!runJobId || ac.signal.aborted) return false;
        while (reconnectAttempts < 6 && !ac.signal.aborted) {
          reconnectAttempts += 1;
          if (activeChatIdRef.current === chatId) setLiveStatus("Reconnecting to agent…");
          await new Promise((resolve) => window.setTimeout(resolve, Math.min(2_000, 250 * (2 ** (reconnectAttempts - 1)))));
          try {
            const next = await fetch(
              `/api/runs?chatId=${encodeURIComponent(chatId)}&jobId=${encodeURIComponent(runJobId)}&events=1&stream=1&after=${lastEventId}&deviceId=${encodeURIComponent(getMetisDeviceId())}`,
              {
                cache: "no-store",
                signal: ac.signal,
                headers: { "X-Metis-Device-Id": getMetisDeviceId() },
              },
            );
            if (!next.ok) throw new Error(`Stream reconnect failed (HTTP ${next.status})`);
            const nextReader = next.body?.getReader();
            if (!nextReader) throw new Error("No response body while reconnecting");
            reader = nextReader;
            decoder = new TextDecoder();
            buffer = "";
            return true;
          } catch (reconnectError) {
            if ((reconnectError as Error).name === "AbortError") throw reconnectError;
            if (reconnectAttempts >= 6) throw reconnectError;
          }
        }
        return false;
      };

      let lastStreamSequence = 0;
      const applyStreamText = (chunk: string) => {
        const id = asstId;
        const sequence = lastStreamSequence;
        startTransition(() => {
          setMessages((m) =>
            m.map((x) => {
              if (x.id !== id) return x;
              const parts = [...(x.parts ?? partsFromFlat(x))];
              for (let i = 0; i < parts.length; i++) {
                const p = parts[i];
                if (p.type === "thinking" && !p.done) {
                  parts[i] = { ...p, done: true };
                }
              }
              const last = parts[parts.length - 1];
              if (last?.type === "text") {
                parts[parts.length - 1] = {
                  type: "text",
                  content: last.content + chunk,
                };
              } else {
                parts.push({ type: "text", content: chunk });
              }
              return {
                ...x,
                ...withSyncedFlat(parts, { thinkingDone: true }),
                ...(sequence > 0 && (x.serverSequence || 0) < sequence ? { serverSequence: sequence } : {}),
              };
            }),
          );
        });
      };
      const textBatcher = createStreamTextBatcher(applyStreamText);

      while (true) {
        let readResult: ReadableStreamReadResult<Uint8Array>;
        try {
          readResult = await reader.read();
        } catch (streamError) {
          if (await reconnectRunStream()) continue;
          throw streamError;
        }
        const { done, value } = readResult;
        if (done) {
          if (!terminalEventSeen && await reconnectRunStream()) continue;
          break;
        }
        reconnectAttempts = 0;
        buffer += decoder.decode(value, { stream: true });
        const parts = buffer.split("\n\n");
        buffer = parts.pop() || "";

        for (const part of parts) {
          const lines = part.split("\n");
          let event = "message";
          let eventId = 0;
          let data = "";
          for (const line of lines) {
            if (line.startsWith("id:")) {
              const parsedId = Number(line.slice(3).trim());
              if (Number.isFinite(parsedId) && parsedId > 0) eventId = parsedId;
            }
            if (line.startsWith("event:")) event = line.slice(6).trim();
            if (line.startsWith("data:")) data += line.slice(5).trim();
          }
          if (!data) continue;
          let payload: Record<string, unknown> = {};
          try {
            payload = JSON.parse(data) as Record<string, unknown>;
          } catch {
            continue;
          }
          if (eventId > lastEventId) lastEventId = eventId;
          const sequence = typeof payload.sequence === "number" ? payload.sequence : eventId;
          const isActiveChat = activeChatIdRef.current === chatId;
          if (sequence > 0) lastStreamSequence = sequence;
          if (event === "done" || event === "error") terminalEventSeen = true;
          if (runtimeRef.current.get(chatId)?.generation !== generation) continue;

          if ((!isActiveChat || document.hidden) &&
              ["text", "textDelta", "tool", "toolCall", "toolResult", "thinking", "message", "done"].includes(event)) {
            markUnread(chatId);
          }
          // The server remains the source of truth for background chats, but
          // their stream must never mutate the message list currently shown.
          // Questions still pass through so the user gets an attention badge.
          if (!sleepModeRef.current && event === "error" && typeof payload.message === "string") {
            notifyClientError(payload.message, {
              title: "Run failed",
              key: `run-error:${chatId}`,
              action: { label: "Open chat", onClick: () => { void loadChat(chatId); } },
            });
          }
          if (!isActiveChat && event !== "question") continue;

          if (event === "assistantId" && typeof payload.messageId === "string") {
            textBatcher.flush();
            const serverMessageId = payload.messageId;
            const previousId = asstId;
            if (retryAssistantPending && serverMessageId !== previousId) {
              setMessages(messages => {
                const finalized = messages.map(message => message.id === previousId
                  ? { ...message, streaming: false, thinkingDone: true } : message);
                if (finalized.some(message => message.id === serverMessageId)) return finalized;
                return [...finalized, {
                  id: serverMessageId, role: "assistant", content: "", parts: [],
                  createdAt: new Date().toISOString(), streaming: true,
                }];
              });
            } else {
              setMessages((messages) =>
                messages.map((message) =>
                  message.id === previousId
                    ? { ...message, id: serverMessageId }
                    : message,
                ),
              );
            }
            retryAssistantPending = false;
            asstId = serverMessageId;
          } else if (event === "text" && typeof payload.text === "string") {
            textBatcher.push(payload.text);
          } else if (
            event === "suggestions" &&
            Array.isArray(payload.suggestions)
          ) {
            textBatcher.flush();
            const nextSuggestions = normalizeSuggestions(payload.suggestions);
            setMessages((m) =>
              m.map((x) =>
                x.id === asstId
                  ? { ...x, suggestions: nextSuggestions }
                  : x,
              ),
            );
          } else if (event === "text-reset") {
            textBatcher.clear();
            // Refusal-retry: drop any streamed text so the retried
            // answer replaces the refused response instead of appending to it.
            setMessages((m) =>
              m.map((x) => {
                if (x.id !== asstId) return x;
                const parts = [...(x.parts ?? partsFromFlat(x))].filter(
                  (p) => p.type !== "text",
                );
                return {
                  ...x,
                  ...withSyncedFlat(parts, {}),
                };
              }),
            );
          } else if (event === "thinking") {
            textBatcher.flush();
            startTransition(() => {
            setMessages((m) =>
              m.map((x) => {
                if (x.id !== asstId) return x;
                const parts = [...(x.parts ?? partsFromFlat(x))];
                const done =
                  payload.done === true ? true : undefined;
                const durationMs =
                  typeof payload.durationMs === "number"
                    ? payload.durationMs
                    : undefined;
                let thinkingIdx = -1;
                for (let i = parts.length - 1; i >= 0; i--) {
                  if (parts[i].type === "thinking") {
                    thinkingIdx = i;
                    break;
                  }
                }
                if (typeof payload.text === "string") {
                  if (payload.replace || thinkingIdx < 0) {
                    const prevThinking: ThinkingPart | null =
                      thinkingIdx >= 0 && parts[thinkingIdx].type === "thinking"
                        ? (parts[thinkingIdx] as ThinkingPart)
                        : null;
                    const nextThinking: MsgPart = {
                      type: "thinking",
                      content: payload.text,
                      done: done ?? false,
                      durationMs:
                        durationMs ?? prevThinking?.durationMs,
                    };
                    if (thinkingIdx >= 0) parts[thinkingIdx] = nextThinking;
                    else parts.push(nextThinking);
                  } else {
                    const prev = parts[thinkingIdx];
                    if (prev.type === "thinking") {
                      parts[thinkingIdx] = {
                        ...prev,
                        content: prev.content + payload.text,
                        done: done ?? prev.done,
                        durationMs: durationMs ?? prev.durationMs,
                      };
                    }
                  }
                } else if (thinkingIdx >= 0) {
                  const prev = parts[thinkingIdx];
                  if (prev.type === "thinking") {
                    parts[thinkingIdx] = {
                      ...prev,
                      done: done ?? prev.done,
                      durationMs: durationMs ?? prev.durationMs,
                    };
                  }
                }
                const flat = withSyncedFlat(parts);
                return {
                  ...x,
                  ...flat,
                  thinkingDone:
                    payload.done === true ? true : x.thinkingDone,
                };
              }),
            );
            });
          } else if (event === "compaction") {
            textBatcher.flush();
            const status = payload.status === "error"
              ? "error"
              : payload.status === "completed"
                ? "completed"
                : "started";
            const nextCompaction: MsgPart = {
              type: "compaction",
              status,
              beforeTokens: typeof payload.beforeTokens === "number" ? payload.beforeTokens : undefined,
              targetTokens: typeof payload.targetTokens === "number" ? payload.targetTokens : undefined,
              afterTokens: typeof payload.afterTokens === "number" ? payload.afterTokens : undefined,
              removedMessages: typeof payload.removedMessages === "number" ? payload.removedMessages : undefined,
              message: typeof payload.message === "string" ? payload.message : undefined,
            };
            setMessages((m) =>
              m.map((x) => {
                if (x.id !== asstId) return x;
                const parts = [...(x.parts ?? partsFromFlat(x))];
                const index = parts.findIndex((part) => part.type === "compaction");
                if (index >= 0) parts[index] = nextCompaction;
                else parts.push(nextCompaction);
                return { ...x, parts };
              }),
            );
          } else if (
            event === "tool" &&
            (typeof payload.callId === "string" || typeof payload.call_id === "string")
          ) {
            textBatcher.flush();
            const toolMessageId = asstId;
            const callId =
              typeof payload.callId === "string" ? payload.callId : String(payload.call_id);
            const name =
              typeof payload.name === "string" ? payload.name : "tool";
            const status =
              typeof payload.status === "string"
                ? payload.status
                : "running";
            const detail =
              typeof payload.detail === "string" ? payload.detail : undefined;
            const path =
              typeof payload.path === "string" ? payload.path : undefined;
            const diff =
              payload.diff && typeof payload.diff === "object"
                ? payload.diff as ToolPart["diff"]
                : undefined;
            const phase = payload.phase === "preparing" || payload.phase === "executing" ? payload.phase : undefined;
            const source = payload.source === "mcp" || payload.source === "native" || payload.source === "browser" ? payload.source : undefined;
            const inputChars = typeof payload.inputChars === "number" && Number.isFinite(payload.inputChars) && payload.inputChars >= 0 ? payload.inputChars : undefined;
            const input = typeof payload.input === "string" ? payload.input : undefined;
            const result = typeof payload.result === "string" ? payload.result : undefined;
            const subagent =
              payload.subagent && typeof payload.subagent === "object"
                ? payload.subagent as ToolPart["subagent"]
                : undefined;
            const todos =
              Array.isArray(payload.todos)
                ? payload.todos as ToolPart["todos"]
                : todosFromToolPayload(input, result);
            const resolvedKind =
              (typeof payload.kind === "string" && payload.kind !== "mcp" && payload.kind !== "other"
                ? payload.kind as ToolPart["kind"]
                : undefined)
              ?? classifyToolKind(name, input, result);
            const attachmentPayload =
              payload.attachment && typeof payload.attachment === "object"
                ? payload.attachment as Partial<MsgAttachment>
                : undefined;
            const providedAttachment =
              attachmentPayload &&
              typeof attachmentPayload.id === "string" &&
              typeof attachmentPayload.name === "string" &&
              typeof attachmentPayload.mimeType === "string" &&
              (attachmentPayload.kind === "image" || attachmentPayload.kind === "file") &&
              typeof attachmentPayload.storedName === "string" &&
              typeof attachmentPayload.size === "number"
                ? attachmentPayload as MsgAttachment
                : undefined;
            if (
              typeof window !== "undefined" &&
              /(^|_)(create|update|edit|list|search)_?note(s)?$/i.test(name)
            ) {
              window.dispatchEvent(new CustomEvent("ai-chat:notes-updated", {
                detail: { chatId },
              }));
            }
            if (activeChatIdRef.current === chatId) {
              setLiveStatus(
                status === "running"
                  ? `Agent running · ${name.replaceAll("_", " ")}${detail ? ` · ${detail}` : ""}`
                  : "",
              );
            }
            setMessages((m) =>
              m.map((x) => {
                if (x.id !== toolMessageId) return x;
                const parts = [...(x.parts ?? partsFromFlat(x))];
                const exactIndex = parts.findIndex(
                  (p) => p.type === "tool" && p.id === callId,
                );
                const workspaceIndex = exactIndex < 0 && (resolvedKind === "plan" || resolvedKind === "canvas")
                  ? parts.findIndex(
                    (p) => p.type === "tool" && p.id.startsWith("workspace-") && p.kind === resolvedKind,
                  )
                  : -1;
                const idx = exactIndex >= 0 ? exactIndex : workspaceIndex;
                const prevTool: ToolMsgPart | null =
                  idx >= 0 && parts[idx].type === "tool"
                    ? (parts[idx] as ToolMsgPart)
                    : null;
                const next: MsgPart = {
                  type: "tool",
                  id: prevTool?.id || callId,
                  name,
                  status,
                  phase: phase ?? (status === "running" ? prevTool?.phase : undefined),
                  inputChars: inputChars ?? prevTool?.inputChars,
                  source: source ?? prevTool?.source,
                  detail: detail ?? prevTool?.detail,
                  kind: resolvedKind ?? prevTool?.kind,
                  path: path ?? prevTool?.path,
                  diff: diff ?? prevTool?.diff,
                  input: input ?? prevTool?.input,
                  result: result ?? prevTool?.result,
                  subagent: subagent ?? prevTool?.subagent,
                  todos: todos ?? prevTool?.todos,
                };
                if (idx >= 0) {
                  parts[idx] = prevTool ? { ...prevTool, ...next } : next;
                } else {
                  parts.push(next);
                }
                return {
                  ...x,
                  ...withSyncedFlat(parts),
                  ...(providedAttachment
                    ? {
                        attachments: [
                          ...(x.attachments || []).filter((item) => item.id !== providedAttachment.id),
                          providedAttachment,
                        ],
                      }
                    : {}),
                };
              }),
            );
            setActiveSubagent((current) =>
              current?.id === callId
                ? {
                    ...current,
                    name,
                    status,
                    detail: detail ?? current.detail,
                    kind: resolvedKind ?? current.kind,
                    path: path ?? current.path,
                    diff: diff ?? current.diff,
                    input: input ?? current.input,
                    result: result ?? current.result,
                    subagent: subagent ?? current.subagent,
                  }
                : current,
            );
          } else if (
            event === "question" &&
            typeof payload.questionId === "string" &&
            Array.isArray(payload.questions)
          ) {
            const questions = normalizeStoredQuestions(payload.questions);
            if (questions.length > 0) {
              const isSameQuestion = pendingQuestionIdRef.current === payload.questionId;
              if (activeChatIdRef.current === chatId) {
                pendingQuestionIdRef.current = payload.questionId;
              }
              setAttentionChatIds((current) => current.includes(chatId) ? current : [...current, chatId]);
              setChats((current) => current.map((chat) => chat.id === chatId ? { ...chat, runStatus: "waiting_for_user" } : chat));
              notifiedQuestionRef.current = payload.questionId;
              if (activeChatIdRef.current === chatId) {
                setPendingQuestion({
                  title: typeof payload.title === "string" ? payload.title : undefined,
                  description: typeof payload.description === "string" ? payload.description : undefined,
                  language: typeof payload.language === "string" ? payload.language : undefined,
                  submitLabel: typeof payload.submitLabel === "string" ? payload.submitLabel : undefined,
                  responseTemplate: typeof payload.responseTemplate === "string" ? payload.responseTemplate : undefined,
                  columns: payload.columns === 2 ? 2 : 1,
                  questionId: payload.questionId,
                  ordinaryUploads: payload.ordinaryUploads === true ? true : undefined,
                  secureBrowserInput: payload.secureBrowserInput && typeof payload.secureBrowserInput === "object" ? payload.secureBrowserInput as PendingQuestion["secureBrowserInput"] : undefined,
                  runId: typeof payload.runId === "string" ? payload.runId : undefined,
                  jobId: typeof payload.jobId === "string" ? payload.jobId : undefined,
                  version: typeof payload.version === "number" ? payload.version : undefined,
                  expiresAt: typeof payload.expiresAt === "string" ? payload.expiresAt : undefined,
                  status: "waiting_for_user",
                  questions,
                });
                if (!isSameQuestion) {
                  setQuestionAnswers(initialQuestionAnswers(questions));
                  setQuestionError(null);
                  setQuestionFieldErrors({});
                  setQuestionCustom(questions.map(() => ""));
                  setQuestionCustomActive(questions.map(() => false));
                }
                setBusySynced(true);
              }
              notifyAttention(
                chatId,
                payload.questionId,
                questions.length === 1
                  ? questions[0].question
                  : `${questions.length} questions need your input.`,
              );
            }
          } else if (
            event === "workspace" &&
            payload.workspace &&
            typeof payload.workspace === "object"
          ) {
            if (activeChatIdRef.current !== chatId) continue;
            const workspace = payload.workspace as WorkspaceItem;
            setWorkspaces((current) => mergeWorkspaceItems(current, workspace));
            const keepCanvasVisible =
              workspace.type === "plan" && workspaceOpen && workspaceTab === "canvas";
            if (!keepCanvasVisible) {
              setActiveWorkspaceId(workspace.id);
              setWorkspaceTab(workspace.type === "plan" ? "plan" : "canvas");
              if (!isMobileChatViewport()) setWorkspaceOpen(true);
            }
            setMessages((current) =>
              current.map((message) => {
                if (message.id !== asstId) return message;
                const parts = [...(message.parts ?? partsFromFlat(message))];
                const workspaceTool: ToolPart = {
                  id: `workspace-${workspace.id}`,
                  name: workspace.type === "plan" ? "create_plan" : "create_canvas",
                  status: "completed",
                  kind: workspace.type,
                  result: JSON.stringify({
                    title: workspace.name,
                    content: workspace.content,
                    id: workspace.id,
                    workspaceLink: `workspace://${workspace.type}/${workspace.id}`,
                  }),
                };
                const existingIndex = parts.findIndex(
                  (part) =>
                    part.type === "tool" &&
                    (part.id === workspaceTool.id || part.kind === workspace.type),
                );
                if (existingIndex >= 0) {
                  const previous = parts[existingIndex];
                  if (previous.type === "tool") {
                    parts[existingIndex] = { ...previous, ...workspaceTool };
                  }
                } else {
                  parts.push({ type: "tool", ...workspaceTool });
                }
                return { ...message, ...withSyncedFlat(parts) };
              }),
            );
            if (workspace.type === "plan" && !notifiedPlanRef.current.has(workspace.id)) {
              notifiedPlanRef.current.add(workspace.id);
              const preview = workspace.content.replace(/\s+/g, " ").trim();
              toast.success("Plan ready", {
                description: `${workspace.name}: ${preview.slice(0, 140)}${preview.length > 140 ? "…" : ""}`,
              });
            }
          } else if (event === "canvas" && typeof payload.canvas === "string") {
            if (activeChatIdRef.current !== chatId) continue;
            const now = new Date().toISOString();
            const workspace: WorkspaceItem = {
              id: "canvas-default",
              type: "canvas",
              name: "Canvas",
              content: payload.canvas.slice(0, 100_000),
              createdAt: now,
              updatedAt: now,
            };
            setWorkspaces((current) => mergeWorkspaceItems(current, workspace));
            setActiveWorkspaceId(workspace.id);
            setWorkspaceTab("canvas");
            if (!isMobileChatViewport()) setWorkspaceOpen(true);
            setMessages((current) =>
              current.map((message) => {
                if (message.id !== asstId) return message;
                const parts = [...(message.parts ?? partsFromFlat(message))];
                const workspaceTool: ToolPart = {
                  id: `workspace-${workspace.id}`,
                  name: "create_canvas",
                  status: "completed",
                  kind: "canvas",
                  result: JSON.stringify({
                    title: workspace.name,
                    content: workspace.content,
                    id: workspace.id,
                    workspaceLink: "workspace://canvas/canvas-default",
                  }),
                };
                const existingIndex = parts.findIndex(
                  (part) => part.type === "tool" && part.id === workspaceTool.id,
                );
                if (existingIndex >= 0) {
                  const previous = parts[existingIndex];
                  if (previous.type === "tool") {
                    parts[existingIndex] = { ...previous, ...workspaceTool };
                  }
                } else {
                  parts.push({ type: "tool", ...workspaceTool });
                }
                return { ...message, ...withSyncedFlat(parts) };
              }),
            );
          } else if (
            event === "agentId" &&
            typeof payload.agentId === "string"
          ) {
            if (activeChatIdRef.current === chatId) setAgentId(payload.agentId);
          } else if (event === "run-event") {
            const control = parseRunControlEvent(payload);
            if (control) {
              // A resumed model/wait starts a new assistant message, just like a retry.
              retryAssistantPending = true;
              textBatcher.flush();
              setMessages(current => current.map(message => {
                if (message.id !== asstId) return message;
                const parts = [...(message.parts ?? partsFromFlat(message))];
                if (!parts.some(part => (part.type === "model-switch" || part.type === "provider-wait") && part.id === control.id)) parts.push(control);
                return { ...message, ...withSyncedFlat(parts, { streaming: false, thinkingDone: true }) };
              }));
            }
          } else if (event === "status") {
            if (payload.status === "retrying_provider" && typeof payload.id === "string"
              && typeof payload.attempt === "number" && typeof payload.maxRetries === "number"
              && typeof payload.message === "string" && typeof payload.detail === "string") {
              textBatcher.flush();
              retryAssistantPending = true;
              const retryMessageId = asstId;
              const retryEvent: ProviderRetryPart = {
                type: "provider-retry", id: payload.id, attempt: payload.attempt,
                maxRetries: payload.maxRetries, message: payload.message, detail: payload.detail,
              };
              setMessages(current => current.map(message => {
                if (message.id !== retryMessageId) return message;
                const parts = [...(message.parts ?? partsFromFlat(message))];
                if (!parts.some(part => part.type === "provider-retry" && part.id === retryEvent.id)) parts.push(retryEvent);
                return { ...message, ...withSyncedFlat(parts, { streaming: false, thinkingDone: true }) };
              }));
            }
            const rawStatus = typeof payload.status === "string" ? payload.status : "";
            if (rawStatus === "waiting_provider_limit" && activeChatIdRef.current === chatId) setProviderWaitRevision(value => value + 1);
            const statusLabel = ["retrying_provider", "waiting_memory", "queued"].includes(rawStatus) ? ""
              : rawStatus === "waiting_provider_limit" ? "Waiting for provider reset"
              : rawStatus.toLowerCase() === "running" ? "Agent running" : rawStatus;
            const label = [statusLabel, typeof payload.message === "string" ? payload.message : ""]
              .filter(Boolean)
              .join(" · ");
            if (activeChatIdRef.current === chatId) setLiveStatus(label);
          } else if (
            event === "error" &&
            typeof payload.message === "string"
          ) {
            textBatcher.flush();
            const errMsg = payload.message;
            setAttentionChatIds((current) => current.includes(chatId) ? current : [...current, chatId]);
            setChats((current) => current.map((chat) => chat.id === chatId ? { ...chat, badge: "red" } : chat));
            setMessages((m) =>
              m.map((x) => {
                if (x.id !== asstId) return x;
                const parts = [...(x.parts ?? partsFromFlat(x))].map((p) =>
                  p.type === "thinking" ? { ...p, done: true } : p,
                );
                return {
                  ...x,
                  ...withSyncedFlat(parts, {
                    thinkingDone: true,
                    streaming: false,
                    errorMessage: errMsg,
                  }),
                };
              }),
            );
          } else if (event === "done") {
            textBatcher.flush();
            if (!sleepModeRef.current) playFinishSound();
            // A completed run may have consumed provider quota. Refresh once here
            // instead of waiting for the background poll so the footer reflects
            // the selected provider's new usage promptly.
            void refreshPlanUsage(true);
            if (typeof document !== "undefined" && document.hidden) {
              markUnread(chatId);
            } else if (activeChatIdRef.current === chatId) {
              clearUnread(chatId);
            }
            if (activeChatIdRef.current === chatId) {
              pendingQuestionIdRef.current = null;
              setPendingQuestion(null);
              setAttentionChatIds((current) => current.filter((id) => id !== chatId));
              setQuestionAnswers([]);
              setQuestionCustom([]);
              setQuestionCustomActive([]);
            }
            if (activeChatIdRef.current === chatId && typeof payload.title === "string") {
              setChatTitle(payload.title);
            }
            setMessages((m) =>
              m.map((x) => {
                if (x.id !== asstId) return x;
                const parts = [...(x.parts ?? partsFromFlat(x))].map((p) =>
                  p.type === "thinking" ? { ...p, done: true } : p,
                );
                return {
                  ...x,
                  ...withSyncedFlat(parts, {
                    thinkingDone: true,
                    streaming: false,
                  }),
                };
              }),
            );
            if (activeChatIdRef.current === chatId) setLiveStatus("");
            void loadChats();
            void loadMemories();
          }
        }
      }
      textBatcher.flush();
      if (terminalEventSeen && activeChatIdRef.current === chatId) {
        // Reconcile the durable snapshot without clearing and rebuilding the
        // active chat. mergeMessages fills any dropped stream delta in place.
        void refreshActiveChatFromServer(chatId);
      }
    } catch (err) {
      if (sendQueuedNow && !submissionAccepted && activeChatIdRef.current === chatId) {
        setMessages((m) => m.filter((x) => x.id !== userMsg.id && x.id !== asstId));
      }
      if ((err as Error).name !== "AbortError") {
        const msg = err instanceof Error ? err.message : "Request failed";
        notifyClientError(msg, {
          title: submissionAccepted ? "Agent connection lost" : "Message could not be sent",
          key: `send-error:${userMsg.id}`,
        });
        reportClientError(`send stream failed: ${msg}`, {
          stack: err instanceof Error ? err.stack : undefined,
        });
        setMessages((m) =>
          m.map((x) =>
            x.id === asstId
              ? {
                  ...x,
                  errorMessage: msg,
                  thinkingDone: true,
                  streaming: false,
                }
              : x,
          ),
        );
      }
    } finally {
      setMessages((m) =>
        m.map((x) => {
          if (x.id !== asstId) return x;
          const parts = [...(x.parts ?? partsFromFlat(x))].map((p) =>
            p.type === "thinking" ? { ...p, done: true } : p,
          );
          return {
            ...x,
            ...withSyncedFlat(parts, {
              thinkingDone: true,
              streaming: false,
            }),
          };
        }),
      );
      const stillCurrentRun = runtimeRef.current.get(chatId)?.generation === generation;
      if (stillCurrentRun) clearChatRunning(chatId);
      if (stillCurrentRun && activeChatIdRef.current === chatId && !pendingQuestionIdRef.current) {
        setBusySynced(false);
        setLiveStatus("");
      }
      void loadChats();
    }
  }

  useEffect(() => {
    if (!activeChatIdRef.current || !queuedMessages.length) return;
    persistQueuedFollowUps(activeChatId, queuedMessages);
  }, [activeChatId, queuedMessages, busy, pendingQuestion]);

  useEffect(() => {
    const flush = () => {
      persistActiveSnapshot();
      if (!activeChatIdRef.current && !stateRef.current.incognito && draftInputLoadedRef.current) {
        saveNewChatDraft(stateRef.current.input, referencesRef.current);
      }
      const current = stateRef.current;
      persistQueuedFollowUps(current.chatId, current.queuedMessages, true);
    };
    const retryQueue = () => {
      const current = stateRef.current;
      persistQueuedFollowUps(current.chatId, current.queuedMessages);
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") flush();
      else retryQueue();
    };
    window.addEventListener("pagehide", flush);
    window.addEventListener("pageshow", retryQueue);
    window.addEventListener("online", retryQueue);
    window.addEventListener("focus", retryQueue);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("pagehide", flush);
      window.removeEventListener("pageshow", retryQueue);
      window.removeEventListener("online", retryQueue);
      window.removeEventListener("focus", retryQueue);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [persistActiveSnapshot, saveNewChatDraft]);

  const normalizedModelSearch = modelSearch.trim().toLowerCase();
  const availableProviders = modelAccountGroups(models, configuredModelProviders);
  const selectedKey = parseModelKey(modelId);
  const selectedProvider = availableProviders.find((provider) => provider.value === modelAccountKey({ id: modelId }));
  const selectedConnection = selectedKey.connectionId
    ? configuredModelProviders.find((provider) => provider.id === selectedKey.connectionId)
    : undefined;
  const selectedModel =
    modelForSelection(models, modelId) ||
    (() => {
      const displayName = selectedKey.modelId || modelId || "Select a model";
      return {
        id: modelId,
        displayName,
        providerId: selectedKey.providerKey,
        providerName: selectedProvider?.label,
        connectionId: selectedKey.connectionId,
        connectionLabel: selectedConnection?.label,
        contextWindow: contextWindowForModel({ id: selectedKey.modelId || modelId, displayName }),
      } satisfies ModelInfo;
    })();
  const selectedAccountLabel = modelAccountLabel(selectedModel, availableProviders);
  const selectedModelLabel = (!projectModel && chatModelChain.chain ? chatModelChain.chain.name + " · " : "") + modelDisplayName(selectedModel) + (selectedAccountLabel ? " · " + selectedAccountLabel : "");
  const selectedContextWindow = contextWindowForSelection(selectedModel, modelParams);
  const contextUsage = durableContext?.chatId === activeChatId ? durableContext.usage : undefined;
  const latestUsage = selectContextSample(contextUsage, {
    ...selectedKey,
    connectionId: selectedKey.connectionId ?? selectedModel.connectionId,
    contextWindow: selectedContextWindow,
  });
  const draftContextTokens = useMemo(() => activeChatId ? 0 : messages.reduce(
    (total, message) => total + deriveMessageTokens(message, [message.role, message.content, message.tools], () =>
      estimateContextTokens({ role: message.role, content: message.content, tools: message.tools || [] })),
    0,
  ), [activeChatId, messages]);
  const contextReady = !activeChatId || contextUsage !== undefined;
  const contextUsed = latestUsage?.used ?? contextUsage?.estimatedTokens ?? draftContextTokens;
  const contextTotal = resolveContextTotal(
    latestUsage?.contextWindowSource === "runtime"
      ? latestUsage.contextWindow
      : selectedContextWindow ?? latestUsage?.contextWindow,
    contextUsed,
  );
  const contextEstimated = latestUsage?.estimated ?? true;
  const contextModelMaximum = contextWindowForModel(selectedModel);
  const contextSelection = contextSelectionLabel(selectedModel, modelParams);
  const contextCompacting = busy && contextTotal > 0 && contextPressure(contextUsed, contextTotal).compactRecommended;
  const { snapshot: planUsageSnapshot, refresh: refreshPlanUsage } = usePlanUsageSnapshot(Boolean(authed));
  const selectedUsage = usageForSelectedProvider(planUsageSnapshot, {
    providerId: selectedModel.providerId,
    providerName: selectedModel.providerName,
    connectionLabel: selectedModel.connectionLabel,
    connectionId: selectedKey.connectionId || selectedModel.connectionId,
    modelId: selectedKey.modelId || selectedModel.id,
  });
  const usageSelectionKey = `${selectedModel.providerId || ""}|${selectedKey.connectionId || ""}|${selectedKey.modelId || ""}`;
  useEffect(() => {
    if (!authed) return;
    void refreshPlanUsage(true);
  }, [authed, usageSelectionKey, busy, refreshPlanUsage]);
  const selectedUsageProviderName =
    selectedModel.connectionLabel ||
    selectedModel.providerName ||
    selectedProvider?.label ||
    selectedKey.providerKey;
  const selectedAttrs = modelAttrSummary(selectedModel, modelParams);
  const selectedMode = modes.find((mode) => mode.id === modeId) || modes.find(mode => mode.id === "agent") || modes[0];
  const projectModelLock = projectModel ? projectModelLockMessage(modeProject?.name || "this project") : undefined;
 const activeProjectId = projectHomeId || chats.find(chat => chat.id === activeChatId)?.projectId || draftProjectId || null;
 const isAgentChat = !notesOpen && !automationsOpen && !projectHomeId && Boolean(activeChatId && sidebarProjects.find(project => project.id === activeProjectId)?.mode === "agents");

  const workspaceCommandTabs = WORKSPACE_COMMAND_TABS.filter(tab => (tab.id !== "browser" || browserEnabled) && (tab.id !== "team" || isAgentChat));
  const modelOptionLock = projectModelLock || (chatModelChain.chain ? "Model options are set in Settings → Models → Model Chains." : undefined);
  const slashCommands = slashMenu ? composerCommands({
    modes: modes.map(mode => ({ id: mode.id, label: mode.name, detail: mode.description, current: mode.id === selectedMode?.id,
      icon: <ModeIcon mode={mode} className="size-4 shrink-0 text-muted-foreground" />, run: () => void selectMode(mode.id).catch(() => toast.error("Could not save agent mode")) })),
    access: RUNTIME_MODE_OPTIONS.map(option => ({ id: option.value, label: option.label, current: runtimeMode === option.value,
      icon: <RuntimeModeIcon mode={option.value} className="size-4 shrink-0 text-muted-foreground" />,
      run: () => void selectRuntimeMode(option.value).catch(() => toast.error("Could not save runtime mode")) })),
    accessIcon: <RuntimeModeIcon mode={runtimeMode} className="size-4 shrink-0 text-muted-foreground" />,
    models, selectedModel, modelParams, chains: modelChains.chains, chainId: chatModelChain.chain?.id, favoriteModelIds: favoriteModelKeys,
    modelIcon: model => <ProviderLogo providerId={model.providerId} />,
    modelId, modelLabel: selectedModelLabel, modelLock: projectModelLock || (loadingChatId ? "Wait for this chat to load." : undefined),
    optionLock: modelOptionLock || (loadingChatId ? "Wait for this chat to load." : undefined),
    onModel: id => void selectModel(id).catch(() => toast.error("Could not save model selection")),
    onChain: chain => void selectChain(chain),
    onModelParams: applyModelParams,
    workspaceTabs: workspaceCommandTabs, onWorkspace: tab => openWorkspaceTab(tab),
    canCreate: !creatingWorkspace && !incognito && loadingChatId === null,
    onCreate: type => void createWorkspaceFromComposer(type),
    onSettings: () => openAccountPage("settings"), onAgentHub: () => openAccountPage("agent-hub"), onCalendar: openCalendar,
    onChatSearch: () => setCommandPaletteOpen(true), onFiles: () => fileInputRef.current?.click(),
    goalDisabled: Boolean(loadingChatId || reverting),
    onGoal: ({ cursor } = {}) => setGoalCommandEditor({ chatId: activeChatIdRef.current, initialGoal: chatGoal, cursor }),
  }) : [];
  const slashScope = slashMenu ? commandScope(slashCommands, slashMenu.path) : undefined;
  const slashRows = slashMenu ? commandResults(slashCommands, slashMenu.path, slashMenu.query) : [];
  const selectedSlashIndex = Math.min(slashIndex, Math.max(0, slashRows.length - 1));
  const providerQueryMatch = normalizedModelSearch.match(/^([a-z0-9_-]+):(.*)$/);
  const providerQuery = providerQueryMatch &&
    availableProviders.some((provider) => provider.providerId === providerQueryMatch[1])
    ? providerQueryMatch[1]
    : null;
  const effectiveProviderFilter = providerQuery || (modelProviderFilter === "chains" && !modelChains.chains.length ? "all" : modelProviderFilter);
  const matchingChains = effectiveProviderFilter === "all" || effectiveProviderFilter === "chains"
    ? modelChains.chains.filter(chain => (chain.name + " " + chain.steps.map(step => modelForSelection(models, step.modelId)?.displayName || step.modelId).join(" ")).toLowerCase().includes(normalizedModelSearch)) : [];
  const modelSearchTerm = providerQuery
    ? providerQueryMatch?.[2].trim() || ""
    : normalizedModelSearch;
  const providerModels = effectiveProviderFilter === "all"
    ? models
    : models.filter((model) => modelMatchesAccount(model, effectiveProviderFilter));
  const matchingModels = providerModels.filter((model) =>
    `${model.displayName} ${model.id} ${model.description || ""} ${model.providerName || ""} ${model.connectionLabel || ""}`
      .toLowerCase()
      .includes(modelSearchTerm),
  );
  const customPinnedEntries = favoriteModelKeys
    .filter((key) => !models.some((model) => model.id === key))
    .map((key) => {
      const parsed = parseModelKey(key);
      const provider = availableProviders.find((entry) => entry.value === modelAccountKey({ id: key }));
      return {
        id: key,
        displayName: parsed.modelId,
        providerId: parsed.providerKey,
        providerName: provider?.label || parsed.providerKey,
        connectionId: parsed.connectionId,
        connectionLabel: provider?.label,
        source: "discovered" as const,
        contextWindow: contextWindowForModel({ id: parsed.modelId, displayName: parsed.modelId }),
      } satisfies ModelInfo;
    })
    .filter((model) =>
      modelMatchesAccount(model, effectiveProviderFilter) &&
      `${model.displayName} ${model.id} ${model.providerName || ""}`
        .toLowerCase()
        .includes(modelSearchTerm),
    );
  const favoriteEntries = effectiveProviderFilter === "all"
    ? [
        ...matchingModels.filter((model) => favoriteModelKeys.includes(model.id)),
        ...customPinnedEntries,
      ]
    : [];
  const featuredIds = new Set(favoriteEntries.map((entry) => entry.id));
  const groupedModels = new Map<string, ModelAccountGroup & { models: ModelInfo[] }>();
  if (!modelSearchTerm || effectiveProviderFilter !== "all") {
    for (const provider of availableProviders) {
      if (effectiveProviderFilter !== "all" && provider.value !== effectiveProviderFilter && provider.providerId !== effectiveProviderFilter) continue;
      groupedModels.set(provider.value, { ...provider, models: [] });
    }
  }
  for (const model of matchingModels.filter((entry) => !featuredIds.has(entry.id))) {
    const accountKey = modelAccountKey(model);
    const group = groupedModels.get(accountKey);
    if (group) {
      group.models.push(model);
    } else {
      const account = availableProviders.find(provider => provider.value === accountKey)!;
      groupedModels.set(accountKey, { ...account, models: [model] });
    }
  }

  function useCustomModel(providerId: string, connectionId?: string) {
    const accountKey = connectionId ? providerId + ":" + connectionId : providerId;
    const customId = customModelInputs[accountKey]?.trim();
    if (!customId) return;
    const nextId = modelKey(providerId, customId, connectionId);
    void selectModel(nextId);
    setModelSearch("");
    setModelMenuOpen(false);
    setMobileModelMenuOpen(false);
  }

  function renderModelOption(model: ModelInfo) {
    const favorite = favoriteModelKeys.includes(model.id);
    return (
      <DropdownMenuItem
        key={model.id}
        data-model-selected={model.id === selectedModel.id ? "true" : "false"}
        onClick={() => {
          void selectModel(model.id);
          setModelSearch("");
        }}
        className="flex items-center gap-2"
      >
        <Check
          className={cn(
            "size-3.5 shrink-0",
            model.id === selectedModel.id ? "opacity-100" : "opacity-0",
          )}
        />
        <ProviderLogo providerId={model.providerId} />
        <span className="min-w-0 flex-1 truncate">
          {modelDisplayName(model)}
          {model.connectionLabel || model.providerName ? (
            <span className="ml-1 text-[10px] text-muted-foreground">
              · {model.connectionLabel || model.providerName}
            </span>
          ) : null}
        </span>
        <button
          type="button"
          className="shrink-0 rounded p-1 text-muted-foreground hover:text-foreground"
          aria-label={favorite ? `Unpin ${model.displayName}` : `Pin ${model.displayName}`}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            toggleFavoriteModel(model.id);
          }}
        >
          <Pin className={cn("size-3", favorite ? "fill-current text-primary" : "")} />
        </button>
      </DropdownMenuItem>
    );
  }

  const canSend = !chainSelectionBusy && Boolean(input.trim() || pendingFiles.length || restoredAttachments.length);
  const transcriptPinned = !showScrollDown;
  const transcriptMessages = useMemo(() => visibleTranscriptMessages(projectedTranscript, transcriptPinned), [projectedTranscript, transcriptPinned]);
  const hiddenTranscriptCount = hiddenTranscriptMessageCount(projectedTranscript.length, transcriptMessages.length);
  const hasConnectedProvider = Boolean(
    status?.cursorSdkConfigured ||
    status?.providers?.some((provider) => provider.enabled && provider.hasSecret),
  );
  const providerSetupRequired = modelsLoaded && status !== null && !hasConnectedProvider;
  const browserPhase = browserViewportPhase({
    loading: browserLoading,
    hasFrame: browserHasFrame,
    url: browserUrl,
  });
  const showBrowserFrame = browserFrameVisible({
    loading: browserLoading,
    hasFrame: browserHasFrame,
    url: browserUrl,
  });

  function commitComposerParentState(value: string) {
    const editEpoch = ++inputEpochRef.current;
    setInputState((current) => editEpoch === inputEpochRef.current ? value : current);
  }

  function handleComposerInputChange(value: string, cursorPosition: number) {
    const previousValue = previousComposerInputRef.current;
    previousComposerInputRef.current = value;
    draftInputRef.current = value;
    stateRef.current.input = value;
    const edit = composerUserEditMeta();
    inputUpdatedAtRef.current = edit.updatedAt;
    composerDirtyUntilRef.current = edit.dirtyUntil;
    if (activeChatIdRef.current) composerPersistChatRef.current = activeChatIdRef.current;
    if (inputCommitTimerRef.current) window.clearTimeout(inputCommitTimerRef.current);
    if (shouldCommitComposerParentState(previousValue, value)) {
      inputCommitTimerRef.current = 0;
      commitComposerParentState(value);
    } else {
      inputCommitTimerRef.current = window.setTimeout(() => {
        inputCommitTimerRef.current = 0;
        commitComposerParentState(draftInputRef.current);
      }, COMPOSER_STATE_COMMIT_MS);
    }
    updateComposerReferenceMenu(value, cursorPosition, cursorPosition);
  }

  function updateComposerReferenceMenu(value: string, cursorPosition: number, selectionEnd = cursorPosition) {
    const trigger = slashTrigger(value, cursorPosition, selectionEnd);
    if (!trigger) {
      slashDismissedRef.current = null;
      setSlashMenu(current => current?.trigger ? null : current);
    } else if (slashTriggerIdentity(trigger) !== slashDismissedRef.current) {
      setReferenceMenu(null);
      if (slashTriggerIdentity(slashMenu?.trigger) !== slashTriggerIdentity(trigger)) {
        setSlashIndex(0);
        setSlashMenu({ trigger, path: trigger.scope ? [trigger.scope] : [], query: trigger.query });
      }
      return;
    }
    const mention = composerMentionQuery(value, cursorPosition, selectionEnd, referencesRef.current.flatMap(composerReferenceLabels));
    if (!mention) {
      referenceAutocompleteDismissedRef.current = null;
      setReferenceMenu(null);
      return;
    }
    setSlashMenu(null);
    if (referenceAutocompleteDismissedRef.current === mention.start) {
      setReferenceMenu(null);
      return;
    }
    referenceAutocompleteDismissedRef.current = null;
    setReferenceMenu(current => {
      if (current?.start === mention.start && current.query === mention.query && current.end === mention.end) return current;
      return { ...mention, kind: null };
    });
    if (referenceMenu?.query !== mention.query) setReferenceIndex(0);
  }

  function focusComposerAfterPicker(cursor?: number) {
    const chat = activeChatIdRef.current;
    window.requestAnimationFrame(() => {
      const element = textareaRef.current;
      if (!element || chat !== activeChatIdRef.current) return;
      element.focus();
      if (cursor !== undefined) element.setSelectionRange(cursor, cursor);
    });
  }

  function openSlashMenu(trigger: SlashTrigger | null, path = trigger?.scope ? [trigger.scope] : []) {
    setReferenceMenu(null);
    slashDismissedRef.current = null;
    setSlashIndex(0);
    setSlashMenu({ trigger, path, query: trigger?.query || "" });
    window.requestAnimationFrame(() => slashSearchInputRef.current?.focus());
  }

  function dismissSlashMenu(restoreFocus = false) {
    if (!slashMenu) return;
    slashDismissedRef.current = slashTriggerIdentity(slashMenu.trigger);
    setSlashMenu(null);
    if (restoreFocus) focusComposerAfterPicker(slashMenu.trigger ? (slashMenu.trigger.start ?? 0) + slashMenu.trigger.raw.length : undefined);
  }

  function selectSlashCommand(item: ComposerCommand | undefined) {
    if (!slashMenu || !item || item.disabled) return;
    const live = textareaRef.current?.value ?? draftInputRef.current;
    const rest = consumeSlashTrigger(live, slashMenu.trigger);
    if (rest === null) { dismissSlashMenu(true); return; }
    if ("children" in item) {
      const path = item.parentId ? [item.parentId, item.id] : [...slashMenu.path, item.id];
      setSlashMenu({ ...slashMenu, path, query: item.number?.value || "" });
      setSlashIndex(0);
      window.requestAnimationFrame(() => slashSearchInputRef.current?.focus());
      return;
    }
    const cursor = slashMenu.trigger ? slashMenu.trigger.start ?? 0 : undefined;
    dismissSlashMenu();
    if (live !== rest) {
      setInput(rest);
      setComposerSyncNonce(current => current + 1);
    }
    item.run({ cursor });
    if (item.restoreFocus !== false) focusComposerAfterPicker(cursor);
  }

  function backSlashMenu() {
    if (!slashMenu) return;
    setSlashMenu({ ...slashMenu, path: slashMenu.path.slice(0, -1), query: "" });
    setSlashIndex(0);
    window.requestAnimationFrame(() => slashSearchInputRef.current?.focus());
  }

  function handleSlashKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (!slashMenu || composerIsComposing(event.nativeEvent)) return false;
    const inSearch = event.target === slashSearchInputRef.current;
    if (inSearch && !slashMenu.query && slashMenu.path.length && ["Backspace", "ArrowLeft"].includes(event.key)) {
      event.preventDefault();
      backSlashMenu();
      return true;
    }
    const action = composerReferenceKeyAction({
      key: event.key, shiftKey: event.shiftKey, repeat: event.repeat, count: slashRows.length, index: selectedSlashIndex,
    });
    if (action?.type === "dismiss") { event.preventDefault(); dismissSlashMenu(true); return true; }
    if (action?.type === "move") { event.preventDefault(); setSlashIndex(action.index); return true; }
    if (action?.type === "select" && !slashRows[action.index]?.disabled) {
      event.preventDefault();
      selectSlashCommand(slashRows[action.index]);
      return true;
    }
    if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); return true; }
    return false;
  }

  function syncComposerMention(value: string, cursor: number) {
    handleComposerInputChange(value, cursor);
    if (inputCommitTimerRef.current) window.clearTimeout(inputCommitTimerRef.current);
    inputCommitTimerRef.current = 0;
    setInput(value);
    setComposerSyncNonce(current => current + 1);
  }

  function selectReferenceCategory(kind: ReferenceKind | null) {
    if (!referenceMenu) return;
    const chatId = activeChatIdRef.current;
    const live = textareaRef.current?.value ?? draftInputRef.current;
    const replacement = replaceComposerMentionCategory(live, referenceMenu, kind);
    if (!replacement) return;
    syncComposerMention(replacement.value, replacement.cursor);
    setReferenceIndex(0);
    setReferenceMenu({ start: referenceMenu.start, end: replacement.cursor, query: replacement.query, kind, search: "" });
    window.requestAnimationFrame(() => {
      if (activeChatIdRef.current !== chatId) return;
      textareaRef.current?.setSelectionRange(replacement.cursor, replacement.cursor);
      referenceSearchInputRef.current?.focus();
    });
  }

  function handleReferenceKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (!referenceMenu || composerIsComposing(event.nativeEvent)) return false;
    if (event.key === "Backspace" && referenceSearchKind && !referenceSearchQuery && event.target === referenceSearchInputRef.current) {
      event.preventDefault(); selectReferenceCategory(null); return true;
    }
    const action = composerReferenceKeyAction({
      key: event.key, shiftKey: event.shiftKey, repeat: event.repeat,
      count: referenceCategoriesVisible ? REFERENCE_KINDS.length : referenceResults.length,
      index: referenceIndex,
    });
    if (action) {
      event.preventDefault();
      if (action.type === "move") setReferenceIndex(action.index);
      else if (action.type === "dismiss") {
        referenceAutocompleteDismissedRef.current = referenceMenu.start;
        setReferenceMenu(null);
        focusComposerAfterPicker(referenceMenu.end);
      } else if (referenceCategoriesVisible) selectReferenceCategory(REFERENCE_KINDS[action.index]);
      else if (!referenceLoading && !referenceError) void selectReference(referenceResults[action.index]);
      return true;
    }
    // A picker with no results must never turn Enter into a chat submission.
    if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); return true; }
    return false;
  }

  async function selectReference(reference: ReferenceItem) {
    if (!referenceMenu || !reference) return;
    const chatId = activeChatIdRef.current;
    const live = textareaRef.current?.value ?? draftInputRef.current;
    const replacement = replaceComposerMention(live, referenceMenu, composerReferenceLabel(reference));
    if (!replacement) return;
    // Select immediately; a slow terminal snapshot cannot overwrite new typing.
    setReferences(current => current.some(item => item.kind === reference.kind && item.id === reference.id)
      ? current : [...current, reference]);
    syncComposerMention(replacement.value, replacement.cursor);
    referenceAutocompleteDismissedRef.current = null;
    setReferenceMenu(null);
    focusComposerAfterPicker(replacement.cursor);
    if (reference.kind === "terminal" && reference.sessionId && !reference.content) {
      try {
        const response = await fetch(`/api/remote?sessionId=${encodeURIComponent(reference.sessionId)}&cursor=0`, { cache: "no-store" });
        if (!response.ok || activeChatIdRef.current !== chatId) return;
        const data = await response.json() as { chunks?: Array<{ data?: string }> };
        if (activeChatIdRef.current !== chatId) return;
        const content = (data.chunks || []).map(chunk => chunk.data || "").join("").slice(-30_000);
        setReferences(current => current.map(item => item.kind === reference.kind && item.id === reference.id ? { ...item, content } : item));
      } catch { /* Keep the selected terminal usable without a live snapshot. */ }
    }
  }

  function removeReference(reference: ReferenceItem) {
    const live = textareaRef.current?.value ?? draftInputRef.current;
    const value = removeComposerReferenceItemMention(live, reference, referencesRef.current);
    setReferences((current) => current.filter(
      (item) => !(item.kind === reference.kind && item.id === reference.id),
    ));
    syncComposerMention(value, Math.min(textareaRef.current?.selectionStart ?? value.length, value.length));
    setReferenceMenu(null);
  }

  async function createWorkspace(type: "canvas" | "plan", sourceUrl?: string) {
    if (workspaceCreatePendingRef.current) return;
    workspaceCreatePendingRef.current = true;
    setCreatingWorkspace(true);
    const startingChatId = activeChatIdRef.current;
    try {
      const chatId = startingChatId || await ensureChatId();
      if (!chatId) throw new Error("Could not create a chat.");
      if (activeChatIdRef.current !== chatId) return;
      const response = await fetch("/api/workspaces", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId, type, ...(sourceUrl ? { sourceUrl } : { requestId: createClientId() }) }),
      });
      const body = await response.json() as { workspace?: WorkspaceItem; error?: string };
      if (!response.ok || !body.workspace) throw new Error(body.error || "Could not create workspace.");
      if (activeChatIdRef.current !== chatId) {
        // The saved document remains in its source chat when navigation wins the race.
        chatCacheRef.current.delete(chatId);
        return;
      }
      const workspace = body.workspace;
      const next = mergeWorkspaceItems(stateRef.current.workspaces, workspace);
      stateRef.current.workspaces = next;
      setWorkspaces(next);
      setActiveWorkspaceId(workspace.id);
      setWorkspaceTab(type);
      setWorkspaceMounted(true);
      setWorkspaceOpen(true);
      setActiveAttachment(null);
    } finally {
      workspaceCreatePendingRef.current = false;
      setCreatingWorkspace(false);
    }
  }

  async function saveWorkspaceDraft(chatId: string, workspaceId: string) {
    if (activeChatIdRef.current !== chatId) return;
    const workspace = stateRef.current.workspaces.find((item) => item.id === workspaceId);
    if (!workspace) return;
    try {
      const response = await fetch("/api/workspaces", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chatId,
          id: workspace.id,
          version: workspace.version || 1,
          title: workspace.name,
          content: workspace.content,
        }),
      });
      const body = await response.json().catch(() => ({})) as {
        workspace?: WorkspaceItem;
        error?: string;
      };
      if (response.status === 409 && body.workspace) {
        const pending = workspaceDraftChangesRef.current.get(workspaceId);
        setWorkspaces((current) => current.map((item) =>
          item.id === workspaceId ? mergeIncomingWorkspace(body.workspace!, item, pending) : item,
        ));
        if (pending) scheduleWorkspaceDraftSave(workspaceId);
        else toast.info("Workspace changed by the agent", {
          description: "The newer agent version is now shown.",
        });
        return;
      }
      if (!response.ok || !body.workspace) {
        throw new Error(body.error || "Could not save workspace.");
      }
      const remaining = remainingWorkspaceDraft(workspaceDraftChangesRef.current.get(workspaceId), workspace);
      if (remaining) workspaceDraftChangesRef.current.set(workspaceId, remaining);
      else workspaceDraftChangesRef.current.delete(workspaceId);
      setWorkspaces((current) => current.map((item) =>
        item.id === workspaceId
          ? mergeIncomingWorkspace(body.workspace!, item, workspaceDraftChangesRef.current.get(workspaceId))
          : item,
      ));
      if (workspaceDraftChangesRef.current.has(workspaceId) && !workspaceSaveTimersRef.current.has(workspaceId)) {
        scheduleWorkspaceDraftSave(workspaceId);
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not save workspace.");
    }
  }

  function scheduleWorkspaceDraftSave(workspaceId: string) {
    const chatId = activeChatIdRef.current;
    if (!chatId) return;
    const existing = workspaceSaveTimersRef.current.get(workspaceId);
    if (existing) window.clearTimeout(existing);
    const timer = window.setTimeout(() => {
      workspaceSaveTimersRef.current.delete(workspaceId);
      void saveWorkspaceDraft(chatId, workspaceId);
    }, 500);
    workspaceSaveTimersRef.current.set(workspaceId, timer);
  }

  useEffect(() => {
    const complete = (event: Event) => {
      const detail = (event as CustomEvent<{chatId:string;workspace:WorkspaceItem}>).detail;
      if(!detail || activeChatIdRef.current !== detail.chatId)return;
      setWorkspaces(current => current.map(item => item.id === detail.workspace.id ? mergeIncomingWorkspace(detail.workspace,item,workspaceDraftChangesRef.current.get(item.id)) : item));
    };
    window.addEventListener("metis:workspace-upload-complete",complete);
    return () => window.removeEventListener("metis:workspace-upload-complete",complete);
  }, []);

  function updateWorkspaceDraft(
    workspaceId: string,
    patch: WorkspaceDraftPatch,
  ) {
    workspaceDraftChangesRef.current.set(workspaceId, {
      ...workspaceDraftChangesRef.current.get(workspaceId),
      ...patch,
    });
    setWorkspaces((current) => current.map((item) =>
      item.id === workspaceId
        ? { ...item, ...patch, updatedAt: new Date().toISOString() }
        : item,
    ));
    scheduleWorkspaceDraftSave(workspaceId);
  }

  function saveWorkspaceList(chatId: string, next: WorkspaceItem[]) {
    void fetch(`/api/chats/${chatId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ workspaces: next }),
    }).then((response) => {
      if (!response.ok) throw new Error("Could not save workspaces.");
    }).catch((error) => {
      toast.error(error instanceof Error ? error.message : "Could not save workspaces.");
    });
  }

  function updateWorkspaceList(next: WorkspaceItem[]) {
    setWorkspaces(next);
    const chatId = activeChatIdRef.current;
    if (!chatId) return;
    if (workspaceListSaveTimerRef.current) {
      window.clearTimeout(workspaceListSaveTimerRef.current);
    }
    workspaceListSaveTimerRef.current = window.setTimeout(() => {
      workspaceListSaveTimerRef.current = null;
      saveWorkspaceList(chatId, next);
    }, 500);
  }

  function duplicateWorkspace(workspace: WorkspaceItem) {
    const timestamp = new Date().toISOString();
    const baseName = workspace.name.replace(/\s+\(\d+\)$/, "");
    const names = new Set(workspaces.map((item) => item.name.toLocaleLowerCase()));
    let copyName = `${baseName} copy`;
    let suffix = 2;
    while (names.has(copyName.toLocaleLowerCase())) copyName = `${baseName} copy ${suffix++}`;
    const copy = { ...workspace, id: createClientId(), name: copyName, createdAt: timestamp, updatedAt: timestamp, version: 1 };
    updateWorkspaceList([...workspaces, copy].slice(-20));
    setActiveWorkspaceId(copy.id);
    setWorkspaceTab(copy.type);
  }

  function deleteWorkspace(workspace: WorkspaceItem) {
    const remaining = workspaces.filter((item) => item.id !== workspace.id);
    updateWorkspaceList(remaining);
    setActiveWorkspaceId(remaining.find((item) => item.type === workspace.type)?.id ?? null);
  }

  function focusWorkspaceTitle(workspace: WorkspaceItem) {
    setActiveWorkspaceId(workspace.id);
    setWorkspaceTab(workspace.type);
    window.setTimeout(() => {
      document.querySelector<HTMLInputElement>(`[aria-label="${workspace.type === "plan" ? "Plan" : "Canvas"} title"]`)?.focus();
    }, 0);
  }

  async function copyWorkspaceRaw(workspace: WorkspaceItem) {
    try {
      await navigator.clipboard.writeText(workspace.content);
      toast.success(`Raw ${workspace.type} content copied`);
    } catch {
      toast.error(`Could not copy ${workspace.type} content`);
    }
  }



  const queuedList = queuedMessages.length > 0 ? (
    <div className="space-y-1.5 px-1">
      {queuedMessages.map((message, index) => {
        const attachments = [
          ...message.files.map((pending) => pendingFileAttachment(pending)),
          ...(message.storedAttachments ?? []),
        ];
        return (
          <QueuedAttachmentPreview key={message.id} attachments={attachments} chatId={activeChatId} suspended={Boolean(draggedQueueId)}>
            {({ expanded, trigger }) => <div
              tabIndex={0}
              aria-label={`Queued message ${index + 1}`}
              onDragOver={(event) => {
                event.preventDefault();
                if (draggedQueueId !== message.id) setDragOverQueueId(message.id);
              }}
              onDrop={(event) => {
                event.preventDefault();
                dropQueuedMessage(message.id);
                setDraggedQueueId(null);
                setDragOverQueueId(null);
              }}
              className={cn(
                "group/queue flex items-start gap-2 rounded-lg border bg-muted/20 px-2.5 py-2 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                dragOverQueueId === message.id ? "border-primary/70 bg-primary/10" : "border-border/40",
                draggedQueueId === message.id && "opacity-50",
              )}
            >
              <span
                draggable
                role="button"
                tabIndex={0}
                aria-label={`Reorder queued message ${index + 1}`}
                title="Drag to reorder"
                onDragStart={(event) => {
                  event.dataTransfer.effectAllowed = "move";
                  event.dataTransfer.setData("text/plain", message.id);
                  setDraggedQueueId(message.id);
                }}
                onDragEnd={() => {
                  setDraggedQueueId(null);
                  setDragOverQueueId(null);
                }}
                onKeyDown={(event) => {
                  if (event.key === "ArrowUp" || event.key === "ArrowDown") {
                    event.preventDefault();
                    moveQueuedMessage(message.id, event.key === "ArrowUp" ? -1 : 1);
                  }
                }}
                className="flex size-6 shrink-0 cursor-grab items-center justify-center rounded text-muted-foreground/70 hover:bg-muted hover:text-foreground active:cursor-grabbing"
              >
                <GripVertical className="size-3.5" aria-hidden="true" />
              </span>
              <div className="min-w-0 flex-1 pt-1.5">
                {trigger(<QueuedPromptPreview
                  expanded={expanded}
                  text={`${index + 1}. ${message.text || `Attached ${Math.max(message.files.length, message.uploadIds?.length ?? 0) + (message.storedAttachments?.length ?? 0)} file(s)`}`}
                />)}
                {message.referenceText || message.references?.length || attachments.length ? (
                  <div className="mt-1 flex min-w-0 flex-wrap items-center gap-1 text-[10px] text-muted-foreground/80">
                    {message.referenceText ? (
                      <span className="max-w-full truncate rounded border border-primary/20 bg-primary/[0.06] px-1.5 py-0.5">
                        Referenced: {message.referenceText}
                      </span>
                    ) : null}
                    {message.references?.map((reference) => (
                      <span
                        key={`${reference.kind}-${reference.id}`}
                        className="max-w-full truncate rounded border border-border/50 bg-muted/30 px-1.5 py-0.5"
                      >
                        @{reference.label}
                      </span>
                    ))}
                    {attachments.map((attachment) => (
                      <button
                        key={attachment.id}
                        type="button"
                        aria-label={`Preview ${attachment.name}`}
                        title={attachment.name}
                        className="max-w-full truncate rounded border border-border/50 bg-muted/30 px-1.5 py-0.5 text-left hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                        onClick={() => setActiveAttachment({ attachment, chatId: activeChatId ?? undefined })}
                      >
                        {attachment.name}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
              <Button type="button" size="xs" variant="ghost" className="h-7 shrink-0 px-2 text-xs" disabled={Boolean(pendingQuestion) || answeringQuestion} title={pendingQuestion ? "Answer the agent's question first" : undefined} onClick={() => sendQueuedMessage(message)}>
                Send now
              </Button>
              <Button type="button" size="icon-xs" variant="ghost" className="size-7 shrink-0 max-md:min-h-11 max-md:min-w-11" aria-label="Edit queued message" title="Edit queued message" onClick={() => editQueuedMessage(message)}>
                <Pencil className="size-3.5" />
              </Button>
              <Button type="button" size="icon-xs" variant="ghost" className="size-7 shrink-0 max-md:min-h-11 max-md:min-w-11" aria-label="Remove queued message" onClick={() => { void removeMessageFromQueue(message); }}>
                <X className="size-3.5" />
              </Button>
            </div>}
          </QueuedAttachmentPreview>
        );
      })}
    </div>
  ) : null;


  function renderModelDropdownContent(align: "start" | "center" = "start") {
    return (
              <DropdownMenuContent
                align={align}
                collisionPadding={8}
                data-model-menu="selector"
                className="w-[calc(100vw-1rem)] max-w-[calc(100vw-1rem)] rounded-xl p-1.5 sm:w-72 sm:p-1"
              >
                <div className="p-1.5">
                  {modelSearchOpen ? (
                    <div className="flex items-center gap-1">
                      <Input
                        ref={modelSearchRef}
                        value={modelSearch}
                        onChange={(event) => setModelSearch(event.target.value)}
                        placeholder="Search or provider:model…"
                        aria-label="Search models"
                        className="h-10 flex-1 text-sm sm:h-8 sm:text-xs"
                        onKeyDown={(event) => event.stopPropagation()}
                      />
                      <Button
                        type="button"
                        size="icon-xs"
                        variant="ghost"
                        className="size-8 shrink-0"
                        aria-label="Close model search"
                        onClick={() => {
                          setModelSearch("");
                          setModelSearchOpen(false);
                        }}
                      >
                        <X className="size-3.5" />
                      </Button>
                    </div>
                  ) : (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-8 w-full justify-start gap-2 px-2 text-xs font-normal text-muted-foreground"
                      onClick={() => setModelSearchOpen(true)}
                    >
                      <Search className="size-3.5" />
                      Search models
                    </Button>
                  )}
                </div>
                <div className="flex gap-1 overflow-x-auto border-b border-border/60 px-1 pb-1">
                  {[
                    { value: "all", providerId: "", label: "All" },
                    ...(modelChains.chains.length ? [{ value: "chains", providerId: "", label: "Chains" }] : []),
                    ...availableProviders,
                  ].map((provider) => (
                    <button
                      key={provider.value}
                      type="button"
                      aria-pressed={effectiveProviderFilter === provider.value}
                      className={cn(
                        "inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] transition-colors",
                        effectiveProviderFilter === provider.value
                          ? "bg-muted text-foreground ring-1 ring-border/70"
                          : "text-muted-foreground hover:bg-muted/70 hover:text-foreground",
                      )}
                      onClick={() => {
                        setModelProviderFilter(provider.value);
                        setModelSearch("");
                        if (provider.value === "all" || provider.value === "chains") return;
                        const rememberedModelId = lastModelByProvider[provider.value];
                        if (
                          rememberedModelId &&
                          rememberedModelId !== modelId &&
                          modelMatchesAccount({ id: rememberedModelId }, provider.value) &&
                          models.some((model) => model.id === rememberedModelId)
                        ) {
                          void selectModel(rememberedModelId);
                        }
                      }}
                    >
                      {provider.value === "all" ? null : provider.value === "chains" ? <Link2 className="size-3" aria-hidden="true"/> : <ProviderLogo providerId={provider.providerId} className="size-3" />}
                      {provider.label}
                    </button>
                  ))}
                </div>
                <div className="max-h-[min(52dvh,24rem)] overflow-y-auto sm:max-h-60">
                  {matchingChains.length ? <div aria-label="Model chains"><p className="flex items-center gap-1.5 px-2.5 pb-1 pt-2 text-[10px] font-medium uppercase tracking-wide text-muted-foreground"><Link2 className="size-3"/>Chains</p>{matchingChains.map(chain => <DropdownMenuItem key={chain.id} disabled={chainSelectionBusy || Boolean(projectModel)} className="min-h-11 gap-2" onSelect={() => { setModelMenuOpen(false); setMobileModelMenuOpen(false); void selectChain(chain); }}><Check className={cn("size-3.5 shrink-0", chatModelChain.chain?.id === chain.id ? "opacity-100" : "opacity-0")}/><Link2 className="size-4 shrink-0"/><span className="min-w-0"><span className="block truncate text-xs">{chain.name}</span><span className="block truncate text-[10px] text-muted-foreground">{chain.steps.map(step => modelForSelection(models, step.modelId)?.displayName || step.modelId).join(" → ")}</span></span></DropdownMenuItem>)}</div> : null}
                  {chatModelChain.error && <p role="alert" className="px-2.5 py-2 text-xs text-destructive">{chatModelChain.error}<button type="button" className="ml-2 underline" onClick={chatModelChain.refresh}>Retry</button></p>}
                  {modelChains.error && <p role="alert" className="px-2.5 py-2 text-xs text-destructive">{modelChains.error}<button type="button" className="ml-2 underline" onClick={modelChains.refresh}>Retry</button></p>}
                  {favoriteEntries.length ? (
                    <div>
                      <div className="flex items-center gap-1.5 px-2.5 pb-1 pt-2 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                        <Pin className="size-3 fill-current text-primary" aria-hidden="true" />
                        Pinned
                      </div>
                      {favoriteEntries.map(renderModelOption)}
                    </div>
                  ) : null}
                  {[...groupedModels.entries()].map(([accountKey, group]) => {
                    const { providerId, connectionId } = group;
                    const pinnedCustom = customPinnedEntries.find((model) => modelAccountKey(model) === accountKey);
                    const customValue =
                      customModelInputs[accountKey] ||
                      pinnedCustom?.displayName ||
                      (modelAccountKey({ id: modelId }) === accountKey && !models.some((model) => model.id === modelId)
                        ? selectedKey.modelId
                        : "");
                    const customKey = customValue.trim()
                      ? modelKey(providerId, customValue.trim(), connectionId)
                      : "";
                    const customPinned = customKey ? favoriteModelKeys.includes(customKey) : false;
                    return (
                      <div key={accountKey}>
                        <div className="flex items-center gap-1.5 px-2.5 pb-1 pt-2 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                          <ProviderLogo providerId={providerId} className="size-3" />
                          {group.label}
                        </div>
                        {group.models.map(renderModelOption)}
                        <div className="py-1">
                          <div className="flex items-center gap-1.5 rounded-md px-1.5 py-1">
                            <Check className={cn("size-3.5 shrink-0", modelId === customKey ? "opacity-100" : "opacity-0")} />
                            <ProviderLogo providerId={providerId} className="size-4" />
                            <Input
                              value={customValue}
                              onChange={(event) =>
                                setCustomModelInputs((current) => ({
                                  ...current,
                                  [accountKey]: event.target.value,
                                }))
                              }
                              onKeyDown={(event) => {
                                event.stopPropagation();
                                if (event.key === "Enter") {
                                  event.preventDefault();
                                  useCustomModel(providerId, connectionId);
                                }
                              }}
                              placeholder="Custom model ID"
                              aria-label={`Custom ${group.label} model ID`}
                              className="h-7 min-w-0 flex-1 border-0 bg-transparent px-0 pl-1.5 text-xs shadow-none focus-visible:ring-0"
                            />
                            <button
                              type="button"
                              disabled={!customKey}
                              className="shrink-0 rounded p-1 text-muted-foreground hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
                              aria-label={customPinned ? `Unpin custom ${group.label} model` : `Pin custom ${group.label} model`}
                              onClick={(event) => {
                                event.preventDefault();
                                event.stopPropagation();
                                if (customKey) toggleFavoriteModel(customKey);
                              }}
                            >
                              <Pin className={cn("size-3", customPinned ? "fill-current text-primary" : "")} />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                  {matchingModels.length === 0 && customPinnedEntries.length === 0 && matchingChains.length === 0 ? (
                    <p className="px-2.5 py-3 text-xs text-muted-foreground">
                      No models found.
                    </p>
                  ) : null}
                </div>
              </DropdownMenuContent>
    );
  }

  function toggleComposerFullscreen() {
    setComposerMotion(composerFullscreen ? "collapse" : "expand");
    setComposerFullscreen(!composerFullscreen);
    textareaRef.current?.focus({ preventScroll: true });
  }

  const resumableComposerScope = authenticatedOwner && activeChatId && !loadingChatId && !incognito && !activeChatIncognito &&
    !settingsOpen && !accountView && !calendarOpen && !notesOpen && !automationsOpen && !projectHomeId &&
    !workspaceFullscreen && !pendingQuestion && !providerSetupRequired && !reverting
    ? JSON.stringify([authenticatedOwner, activeChatId]) : null;
  const rememberComposerCaret = useComposerResume(textareaRef, authenticatedOwner ?? null, resumableComposerScope);

  const composerCanExpand = (composerOverflowing || composerFullscreen) && (!voiceRecording || composerFullscreen) && !workspaceFullscreen;
  const activeComposerPickerClass = cn(composerPickerSurfaceClass, composerFullscreen && "bottom-3 mb-0");
  const composer = providerSetupRequired ? (
    <ProviderSetupPrompt onClick={() => setProviderSetupOpen(true)} />
  ) : (
    <div className={cn("w-full space-y-2", composerFullscreen && "flex min-h-0 flex-1 flex-col overflow-hidden")}>
      {queuedList && <QueuedMessagesDisclosure key={activeChatId ?? "draft"} count={queuedMessages.length}>{queuedList}</QueuedMessagesDisclosure>}
      {chatGoal ? <ChatGoalBanner goal={chatGoal} references={chatGoalReferences} /> : null}
      {referenceText ? (
        <div className="flex items-center gap-2 rounded-lg border border-border/60 bg-muted/25 px-3 py-2 text-xs">
          <Reply className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate text-muted-foreground">
            Referenced to: <span className="text-foreground/80">{referenceText}</span>
          </span>
          <Button type="button" size="icon-xs" variant="ghost" className="size-5 shrink-0" aria-label="Remove reference" onClick={() => setReferenceText("")}>
            <X className="size-3" />
          </Button>
        </div>
      ) : null}
      <ChatAttachmentPreviews attachments={restoredAttachments} chatId={activeChatId} label="Restored attachments" className="px-1"
        onRemove={(id) => setRestoredAttachments((current) => current.filter((item) => item.id !== id))} />
      <ComposerReferenceChips references={references} onRemove={removeReference} />
      <div className={cn("composer-frame flex flex-col gap-1", composerFullscreen && "min-h-0 flex-1")}>
      <form
        ref={composerFormRef}
        aria-label={composerFullscreen ? "Full-screen composer" : undefined}
        data-composer-expanded={composerFullscreen || undefined}
        data-composer-rail={composerFullscreen && pendingFiles.length > 0 || undefined}
        data-composer-motion={composerMotion === (composerFullscreen ? "expand" : "collapse") ? composerMotion : undefined}
        onAnimationEnd={event => {
          if (event.target === event.currentTarget && (event.animationName === "composer-expand" || event.animationName === "composer-collapse"))
            setComposerMotion(null);
        }}
        onKeyDown={(event) => {
          if (!composerFullscreen || event.defaultPrevented || event.key !== "Escape" || composerIsComposing(event.nativeEvent)) return;
          event.preventDefault();
          event.stopPropagation();
          toggleComposerFullscreen();
        }}
        onBlur={event => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) dismissSlashMenu(); }}
        onSubmit={(e) => void send(e)}
        className={cn(
          "relative flex w-full flex-col justify-center gap-1.5 rounded-[1.25rem] bg-muted/20 p-1.5 ring-1 ring-inset ring-border/30 transition-[background-color,box-shadow] focus-within:bg-muted/25 focus-within:ring-border/45",
          composerFullscreen && "min-h-0 flex-1",
        )}
      >
          {composerCanExpand ? (
            <Button
              type="button"
              size="icon"
              variant="ghost"
              aria-label={composerFullscreen ? "Exit full-screen composer" : "Expand message composer"}
              title={composerFullscreen ? "Exit full-screen composer" : "Expand message composer"}
              aria-pressed={composerFullscreen}
              className="absolute right-2 top-2 z-20 size-11 text-muted-foreground pointer-fine:size-8"
              onMouseDown={(event) => event.preventDefault()}
              onClick={toggleComposerFullscreen}
            >
              {composerFullscreen ? <Minimize2 className="size-4" /> : <Fullscreen className="size-4" />}
            </Button>
          ) : null}
        {slashMenu ? (
          <div data-composer-picker="commands" className={activeComposerPickerClass}>
            <ComposerCommandPicker inputRef={slashSearchInputRef} scope={slashScope} query={slashMenu.query} rows={slashRows} index={selectedSlashIndex}
              onIndex={setSlashIndex} onSelect={selectSlashCommand}
              onQuery={query => { setSlashIndex(0); setSlashMenu(current => current ? { ...current, query } : current); }}
              onBack={slashMenu.path.length || slashMenu.query ? backSlashMenu : undefined}
              onKeyDown={event => { if (handleSlashKeyDown(event)) event.stopPropagation(); else if (event.key === "Enter" && !composerIsComposing(event.nativeEvent)) event.preventDefault(); }} />
          </div>
        ) : null}
        {referenceMenu ? (
          <div id="composer-reference-popover" data-composer-picker="references" className={activeComposerPickerClass}>
            <ReferencePicker id="composer-reference-list" optionIdPrefix="composer-reference" inputRef={referenceSearchInputRef}
              kind={referenceSearchKind} query={referenceSearchQuery} results={referenceResults}
              loading={referenceLoading} indexing={referenceIndexing} notice={referenceNotice} error={referenceError} retry={retryReferenceSearch}
              index={referenceIndex} onIndex={setReferenceIndex} onCategory={selectReferenceCategory}
              onQuery={search=>{setReferenceIndex(0);setReferenceMenu(current=>current?{...current,kind:referenceSearchKind,search}:current);}}
              onSelect={reference=>void selectReference(reference)}
              onKeyDown={event=>{if(handleReferenceKeyDown(event))event.stopPropagation();else if(event.key==="Enter"&&!composerIsComposing(event.nativeEvent))event.preventDefault();}}
            />
          </div>
        ) : null}
        <input
          ref={fileInputRef}
          type="file"
          multiple
          className="hidden"
          onChange={(e) => {
            const selectedFiles = e.target.files;
            if (!selectedFiles?.length) return;
            if (selectedFiles.length > MAX_PENDING_FILES) {
              toast.error(`You can select up to ${MAX_PENDING_FILES} files at once`);
            }
            addPendingFiles(Array.from(selectedFiles).slice(0, MAX_PENDING_FILES));
          }}
        />
        {pendingFiles.length > 0 ? <div data-composer-attachment-rail className={cn("min-w-0", !composerFullscreen && composerCanExpand && "pr-11")} role="group" aria-label="Draft attachments">
        {composerFullscreen && <p className="mb-1 px-1 text-xs font-medium text-muted-foreground">Attachments <span className="tabular-nums">· {pendingFiles.length}</span></p>}
        <ChatAttachmentPreviews attachments={pendingFiles.filter((pending) => pending.fromQueue).map((pending) => pendingFileAttachment(pending))}
          label="Attachments from the queue" className="px-1 pt-1" onRemove={removePendingFile} stacked={composerFullscreen} />
        {pendingFiles.some((pending) => !pending.fromQueue) ? (
          <div className={cn("flex max-w-full gap-2 px-1 pt-1 pb-1", composerFullscreen ? "flex-col" : "overflow-x-auto overscroll-x-contain")}>
            {pendingFiles.filter((pending) => !pending.fromQueue).map((p) => (
              <div
                key={p.id}
                role="button"
                tabIndex={0}
                title={`Open ${p.file.name}`}
                onClick={() => setActiveAttachment({
                  attachment: pendingFileAttachment(p),
                  chatId: activeChatId ?? undefined,
                })}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    event.currentTarget.click();
                  }
                }}
                className={cn("group relative flex shrink-0 items-center gap-2 rounded-xl border border-border/40 bg-background/50 p-1 hover:bg-background/80", composerFullscreen ? "w-full" : "w-44")}
              >
                {p.file.type.startsWith("image/") && p.previewUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={p.previewUrl}
                    alt={p.file.name}
                    className="size-9 shrink-0 rounded-lg object-cover"
                  />
                ) : (
                  <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-secondary/80">
                    <AttachmentIcon mimeType={p.file.type} className="size-4 text-muted-foreground" />
                  </div>
                )}
                <div className="min-w-0 flex-1"><span className="block truncate text-xs text-foreground/90">{p.file.name}</span><UploadProgress taskId={p.uploadTaskId} /></div>
                <button
                  type="button"
                  aria-label={`Remove ${p.file.name}`}
                  className="flex size-6 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-secondary hover:text-foreground"
                  onClick={(event) => {
                    event.stopPropagation();
                    removePendingFile(p.id);
                  }}
                >
                  <X className="size-3.5" />
                </button>
              </div>
            ))}
          </div>
        ) : null}
        </div> : null}
        <div data-composer-entry className={cn("flex w-full items-end gap-1", composerFullscreen && "grid min-h-0 flex-1 grid-cols-[auto_1fr_auto_auto] grid-rows-[minmax(0,1fr)_auto]")}>
          {voiceRecording || voiceState === "permission" || voiceState === "uploading" || voiceState === "transcribing" ? (
            <Button type="button" variant="ghost" size="icon" aria-label="Cancel voice input" className="size-11 shrink-0 self-end rounded-full sm:size-9" onClick={resetVoiceComposer}>
              <X className="size-4" />
            </Button>
          ) : (
            <ComposerAddMenu onCommands={() => openSlashMenu(null)} onFiles={() => fileInputRef.current?.click()} onContext={() => {
                  const current = composerLiveText(textareaRef.current ? composerPlainText(textareaRef.current, "Message Metis…") : "", input);
                  const prefix = current && !/\s$/.test(current) ? `${current} ` : current;
                  const next = `${prefix}@`;
                  setInput(next);
                  setComposerSyncNonce((value) => value + 1);
                  dismissSlashMenu();
                  setReferenceMenu({ query: "", kind: null, start: prefix.length, end: next.length });
                  referenceAutocompleteDismissedRef.current = null;
                  window.requestAnimationFrame(() => textareaRef.current?.focus());
                }} />
          )}
          <div data-onboarding-target="chat" className={cn("composer-input-area relative min-h-0 min-w-0 flex-1",
            composerFullscreen && "col-span-4 col-start-1 row-start-1 self-stretch")}>
          <RichComposerInput
            ref={textareaRef}
            value={input}
            syncNonce={composerSyncNonce}
            fillHeight={composerFullscreen}
            onOverflowChange={setComposerOverflowing}
            mentionLabels={references.flatMap(composerReferenceLabels)}
            onChange={(value, cursor) => {
              const insertion = voiceInsertionRef.current;
              if (insertion && (!value.trim() || !value.startsWith(insertion.prefix))) voiceInsertionRef.current = null;
              else if (insertion?.finalizedAt !== undefined) insertion.userEdited = true;
              handleComposerInputChange(value, cursor);
            }}
            onSelectionChange={(value, start, end) => {
              if (value !== draftInputRef.current) return;
              if (activeChatIdRef.current === activeChatId) rememberComposerCaret(value);
              updateComposerReferenceMenu(value, start, end);
            }}
            aria-controls={slashMenu ? COMMAND_LIST_ID : referenceMenu ? "composer-reference-list" : undefined}
            aria-expanded={slashMenu || referenceMenu ? true : undefined}
            aria-activedescendant={slashMenu && slashRows.length ? pickerOptionId(COMMAND_OPTION_PREFIX, selectedSlashIndex)
              : referenceMenu && referenceIndex < (referenceCategoriesVisible ? REFERENCE_KINDS.length : referenceResults.length)
                ? pickerOptionId("composer-reference", referenceIndex) : undefined}
            onPaste={onComposerPaste}
            onFocus={() => {
              const viewport = window.visualViewport;
              mobileKeyboardBaselineRef.current = Math.max(
                window.innerHeight,
                document.documentElement.clientHeight,
                viewport ? viewport.height + viewport.offsetTop : 0,
              );
              setComposerFocused(true);
            }}
            onBlur={() => {
              setComposerFocused(false);
              setMobileKeyboardInset(0);
              mobileKeyboardBaselineRef.current = 0;
              const live = textareaRef.current
                ? composerPlainText(textareaRef.current, "Message Metis…")
                : draftInputRef.current;
              draftInputRef.current = live;
              stateRef.current.input = live;
              if (inputCommitTimerRef.current) {
                window.clearTimeout(inputCommitTimerRef.current);
                inputCommitTimerRef.current = 0;
              }
              if (input !== live) commitComposerParentState(live);
            }}
            onKeyDown={(e) => {
            if (composerIsComposing(e.nativeEvent)) return;
            if (handleSlashKeyDown(e)) return;
            if (handleReferenceKeyDown(e)) return;
            if (e.key === "Enter" && !e.shiftKey) {
              if (
                shouldIgnoreComposerEnter({
                  key: e.key,
                  shiftKey: e.shiftKey,
                  repeat: e.repeat,
                  isComposing: e.nativeEvent.isComposing,
                  keyCode: e.nativeEvent.keyCode,
                })
              ) {
                if (e.repeat) e.preventDefault();
                return;
              }
              e.preventDefault();
              void send(e);
            }
            }}
            placeholder="Message Metis…"
            className={cn("max-sm:min-h-9 max-sm:px-3 max-sm:py-1.5 max-sm:text-[15px]", voiceRecording && voiceState === "recording" ? voiceLiveTranscript ? "hidden" : "opacity-0" : "dark:bg-transparent",
              composerCanExpand && !composerFullscreen && "pr-11 max-sm:pr-12")}
            aria-label="Message"
          />
          {voiceRecording && voiceState === "recording" && voiceLiveTranscript ? (
            <VoiceTranscriptPreview text={voiceLiveTranscript} />
          ) : voiceRecording && voiceState === "recording" ? (
            <div
              ref={voiceWaveformRef}
              className="pointer-events-none absolute inset-0 z-10 flex items-center justify-between overflow-hidden bg-transparent px-3"
              aria-label="Audio waveform"
            >
              {Array.from({ length: 72 }, (_, index) => (
                  <span
                    key={index}
                    className="h-1 w-px rounded-full bg-primary/65 transition-[height]"
                    style={{ height: "2px" }}
                  />
              ))}
            </div>
          ) : null}
        </div>
          <div className={cn("contents", composerFullscreen && "col-start-3 row-start-2 block")}>
          <VoiceInput
            chatId={activeChatId}
            enabled={voiceInputEnabled}
            maxDurationSeconds={voiceMaxDurationSeconds}
            provider={voiceProvider}
            modelId={voiceModelId}
            realtime={voiceRealtime}
            endpoint={voiceEndpoint}
            connectionId={voiceConnectionId}
            onOpenSettings={() => {
              setSettingsTab("general");
              setSettingsSectionRequest("settings-voice-input");
              setSettingsOpen(true);
            }}
            onRecordingChange={setVoiceRecording}
            onStateChange={setVoiceState}
            onPreviewChange={setVoiceLiveTranscript}
            onWaveformLevelChange={handleVoiceWaveformLevelChange}
            stopSignal={voiceStopSignal}
            cancelSignal={voiceCancelSignal}
            onStart={() => { voiceInsertionRef.current = null; }}
            onTranscriptFinalized={(transcript) => {
              const insertion = voiceInsertionRef.current;
              // Do not promote an interim transcript the final recognizer changed unless
              // the existing finalizer actually replaced it in the same untouched draft.
              if (insertion && insertion.chatId === activeChatIdRef.current &&
                  insertion.ownerId === voiceDictionaryOwnerRef.current && insertion.transcript === transcript.trim()) {
                insertion.finalizedAt = Date.now();
              }
            }}
            onTranscript={(transcript) => {
              const live = composerLiveText(textareaRef.current ? composerPlainText(textareaRef.current, "Message Metis…") : "", input);
              const next = composerTranscriptInsert(live, transcript);
              const spoken = transcript.trim();
              const insertion: ComposerVoiceInsertion | null = spoken && authenticatedOwner && !incognito ? {
                prefix: next.slice(0, next.length - spoken.length), transcript: spoken,
                ownerId: authenticatedOwner, chatId: activeChatIdRef.current,
              } : null;
              voiceInsertionRef.current = insertion;
              handleComposerInputChange(next, next.length);
              if (inputCommitTimerRef.current) window.clearTimeout(inputCommitTimerRef.current);
              inputCommitTimerRef.current = 0;
              setInput(next);
              setComposerSyncNonce((current) => current + 1);
              window.requestAnimationFrame(() => textareaRef.current?.focus());
              return composerTranscriptFinalizer(live, () => ({
                text: draftInputRef.current, chatId: activeChatIdRef.current,
                epoch: inputEpochRef.current, editedAt: inputUpdatedAtRef.current,
              }), (finalText) => {
                if (insertion && voiceInsertionRef.current === insertion && finalText.startsWith(insertion.prefix)) {
                  insertion.transcript = finalText.slice(insertion.prefix.length);
                }
                handleComposerInputChange(finalText, finalText.length);
                if (inputCommitTimerRef.current) window.clearTimeout(inputCommitTimerRef.current);
                inputCommitTimerRef.current = 0;
                setInput(finalText);
                setComposerSyncNonce((current) => current + 1);
              });
            }}
          />
          </div>
          <Button
            type={voiceRecording || (busy && !canSend) || voiceState === "permission" || voiceState === "uploading" || voiceState === "transcribing" ? "button" : "submit"}
            size="icon"
            disabled={voiceState === "permission" || voiceState === "uploading" || voiceState === "transcribing" ? true : !voiceRecording && (attachmentSendBlocked || (!canSend && !busy))}
            aria-label={voiceRecording ? "Stop recording" : attachmentSendBlocked ? "Waiting for attachments" : voiceState === "permission" || voiceState === "uploading" || voiceState === "transcribing" ? "Transcribing voice input" : busy && !canSend ? "Stop agent" : busy ? "Queue message" : "Send"}
            title={attachmentSendBlocked ? "Finish uploading or remove the unfinished attachment before sending" : undefined}
            className={cn("size-11 shrink-0 self-end rounded-full sm:size-9", composerFullscreen && "col-start-4 row-start-2")}
            onClick={
              voiceRecording
                ? () => setVoiceStopSignal((current) => current + 1)
                : busy && !canSend
                  ? () => void stopAgent()
                  : undefined
            }
          >
            {voiceState === "permission" || voiceState === "uploading" || voiceState === "transcribing" ? (
              <LoaderCircle className="size-4 animate-spin" />
            ) : voiceRecording || (busy && !canSend) ? (
              <Square className="size-3.5 fill-current" />
            ) : (
              <ArrowUp className="size-4" />
            )}
          </Button>
        </div>
      </form>
      <div className="flex min-h-8 items-center px-1.5 md:min-h-7 md:px-1">
        {!modelsLoaded ? (
          <div className="flex items-center gap-2 px-1.5 text-xs text-muted-foreground/70" role="status" aria-label="Loading models">
            <Skeleton className="h-6 w-24 rounded-full bg-muted/60" />
            <span>Loading models…</span>
          </div>
        ) : (
          <div className="group/model flex min-w-0 flex-1 items-center gap-0.5 overflow-hidden">
            {selectedMode ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    aria-label={`Agent mode: ${selectedMode.name}`}
                    className="hidden h-7 min-w-0 max-w-[11rem] shrink-0 items-center gap-1.5 rounded-md border-0 bg-transparent px-1.5 text-xs font-medium text-muted-foreground/75 hover:bg-muted/35 hover:text-foreground md:flex"
                    title={`${selectedMode.name} — ${selectedMode.description}`}
                  >
                    <ModeIcon mode={selectedMode} className="size-3.5 shrink-0" />
                    <span className="truncate">{selectedMode.name}</span>
                    <ChevronDown className="size-3 shrink-0 opacity-55" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" collisionPadding={8} className="w-[min(15rem,calc(100vw-1rem))] rounded-xl">
                  <div className="px-2 py-1.5 text-[11px] text-muted-foreground">Agent mode</div>
                  {modes.map((mode) => (
                    <DropdownMenuItem key={mode.id} onClick={() => void selectMode(mode.id)}>
                      <ModeIcon mode={mode} className="size-4" />
                      <span className="min-w-0 flex-1">
                        <span className="block">{mode.name}</span>
                        <span className="block truncate text-[11px] text-muted-foreground">{mode.description}</span>
                      </span>
                      {mode.id === selectedMode.id ? <Check className="size-3.5" /> : null}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  aria-label={`Runtime permissions: ${RUNTIME_MODE_OPTIONS.find((option) => option.value === runtimeMode)?.label || "Full access"}`}
                  className="hidden size-7 shrink-0 items-center justify-center rounded-md border-0 bg-transparent p-0 text-muted-foreground/65 hover:bg-muted/35 hover:text-foreground md:flex md:h-7 md:w-auto md:max-w-32 md:gap-1.5 md:px-1.5"
                  title={`Runtime permissions: ${RUNTIME_MODE_OPTIONS.find((option) => option.value === runtimeMode)?.label || "Full access"}`}
                >
                  <RuntimeModeIcon mode={runtimeMode} className="size-3.5 shrink-0" />
                  <span className="hidden truncate md:inline">
                    {RUNTIME_MODE_OPTIONS.find((option) => option.value === runtimeMode)?.label || "Full access"}
                  </span>
                  <ChevronDown className="hidden size-3 shrink-0 opacity-60 md:block" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" collisionPadding={8} className="w-[min(15rem,calc(100vw-1rem))] rounded-xl">
                <div className="px-2 py-1.5 text-[11px] text-muted-foreground">Runtime permissions</div>
                {RUNTIME_MODE_OPTIONS.map((option) => (
                  <DropdownMenuItem
                    key={option.value}
                    title={option.value === "auto-accept-edits" ? "Accept file edits; ask before commands" : option.value === "auto" ? "Run file edits and commands automatically" : undefined}
                    onClick={() => void selectRuntimeMode(option.value)}
                  >
                    <RuntimeModeIcon mode={option.value} className="size-4" />
                    <span className="min-w-0 flex-1">{option.label}</span>
                    {option.value === runtimeMode ? <Check className="size-3.5" /> : null}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
            {projectModelLock ? <ProjectModelLock message={projectModelLock} className="hidden min-w-0 max-w-[22rem] shrink md:inline-flex">
              <Button type="button" variant="ghost" size="sm" disabled aria-label={`Model: ${selectedModelLabel}`} className="h-7 min-w-0 max-w-full shrink gap-1.5 px-1.5 text-xs">
                <ProviderLogo providerId={selectedModel.providerId}/><span className="truncate">{selectedModelLabel} {selectedAttrs}</span>
              </Button>
            </ProjectModelLock> : (
            <DropdownMenu
              open={modelMenuOpen}
              onOpenChange={(open) => {
                setModelMenuOpen(open);
                if (!open) return;
                setModelSearch("");
                setModelSearchOpen(false);
                setModelProviderFilter(modelAccountKey({ id: modelId }));
              }}
            >
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="hidden h-7 min-w-0 max-w-[22rem] shrink justify-start gap-1.5 rounded-md px-1.5 text-xs font-normal text-foreground/90 hover:bg-muted/25 hover:text-foreground md:inline-flex"
                  title={`Model: ${selectedModelLabel}`}
                  aria-label={`Model: ${selectedModelLabel}${selectedAttrs ? " "+selectedAttrs : ""}`}
                >
                  {modelId ? <ProviderLogo providerId={selectedModel.providerId} /> : null}
                  <span className="min-w-0 truncate">
                    <span className="text-foreground">{selectedModelLabel}</span>
                    {selectedAttrs ? (
                      <span className="hidden text-muted-foreground md:inline">{" "}{selectedAttrs}</span>
                    ) : null}
                  </span>
                  <ChevronDown className="size-3 shrink-0 opacity-60" />
                </Button>
              </DropdownMenuTrigger>
              {renderModelDropdownContent("start")}
            </DropdownMenu>
            )}
            <span className="order-2 ml-auto flex size-8 shrink-0 items-center justify-center md:order-none md:ml-0 md:size-auto">
              <ModelOptionsMenu
                model={selectedModel}
                modelParams={modelParams}
                onModelParamsChange={applyModelParams}
                modelLockReason={modelOptionLock}
                mobileComposerControls={{
                  modes,
                  selectedModeId: selectedMode?.id,
                  onModeChange: (nextModeId) => void selectMode(nextModeId),
                  runtimeMode,
                  runtimeOptions: RUNTIME_MODE_OPTIONS,
                  onRuntimeModeChange: (nextRuntimeMode) => void selectRuntimeMode(nextRuntimeMode as RuntimeMode),
                }}
                className="size-8 rounded-lg border-0 bg-transparent text-muted-foreground/55 hover:bg-muted/35 hover:text-foreground md:size-7 md:rounded-md"
              />
            </span>
            <div className="order-1 flex min-w-0 shrink-0 items-center gap-1 md:order-none md:ml-auto md:mr-1.5 md:gap-0.5">
              <div className="flex min-w-0 items-center gap-1 text-[10px] text-muted-foreground/45 md:hidden">
                <span className="shrink-0">Context</span>
                {contextReady ? <ContextUsageText
                  used={contextUsed}
                  total={contextTotal}
                  modelMaximum={contextModelMaximum}
                  estimated={contextEstimated}
                  measuredAt={contextEstimated ? undefined : latestUsage?.completedAt}
                  source={contextEstimated
                    ? "current chat estimate"
                    : latestUsage?.contextWindowSource === "runtime"
                      ? "provider context telemetry"
                      : "last model run"}
                  selectionLabel={contextSelection}
                  compacting={contextCompacting}
                  className="h-8 px-0.5 text-[10px] text-muted-foreground/70 hover:text-foreground"
                /> : <span aria-label="Context count unavailable">—</span>}
                <span aria-hidden="true" className="mx-0.5 h-3 w-px shrink-0 bg-border/55" />
                <span className="shrink-0">Usage</span>
                <PlanUsageGauge
                  provider={selectedUsage}
                  providerName={selectedUsageProviderName}
                  className="h-8 px-0.5 text-[10px]"
                />
              </div>
              {contextReady ? <ContextUsageText
                used={contextUsed}
                total={contextTotal}
                modelMaximum={contextModelMaximum}
                estimated={contextEstimated}
                measuredAt={contextEstimated ? undefined : latestUsage?.completedAt}
                source={contextEstimated
                  ? "current chat estimate"
                  : latestUsage?.contextWindowSource === "runtime"
                    ? "provider context telemetry"
                    : "last model run"}
                selectionLabel={contextSelection}
                compacting={contextCompacting}
                className="hidden h-7 px-0.5 text-[11px] text-muted-foreground/50 hover:text-foreground md:inline-flex"
              /> : <span className="hidden md:inline" aria-label="Context count unavailable">—</span>}
              <PlanUsageGauge
                provider={selectedUsage}
                providerName={selectedUsageProviderName}
                className="hidden h-7 px-1 text-[10px] md:inline-flex"
              />
            </div>
          </div>
        )}
      </div>
      </div>
    </div>
  );

  
 function queuedCountForChat(chatId: string) {
  return activeChatId === chatId && queuedState.chatId === chatId
    ? queuedState.messages.length
    : chats.find(chat => chat.id === chatId)?.queuedMessageCount || 0;
 }

 function renderProjectAgentActions(agent: ProjectAgent, agents: ProjectAgent[], showQueueCount = true) {
  return <>{showQueueCount ? <SidebarQueuedCount count={queuedCountForChat(agent.chatId)}/> : null}<ProjectAgentActions agent={agent} agents={agents} pinned={chats.find(chat => chat.id === agent.chatId)?.pinned} onTogglePin={() => void updateChatFlags(agent.chatId, { pinned: !chats.find(chat => chat.id === agent.chatId)?.pinned })} onViewLogs={() => void openChatLogs(agent.chatId)} onArchived={() => { chatCacheRef.current.delete(agent.chatId); if (activeChatIdRef.current === agent.chatId) openProjectHome(agent.projectId); void loadChats(); }}/></>
 }

 async function moveChatToProject(chatId: string, projectId: string | null) {
 const res = await fetch(`/api/chats/${chatId}`, {
 method: "PATCH",
 headers: { "Content-Type": "application/json" },
 body: JSON.stringify({ projectId }),
 });
 if (!res.ok) {
 toast.error("Could not move chat");
 return;
 }
 await loadChats();
 }

 function openProjectHome(projectId: string) {
 setAccountView(null);
 setSidebarAllProjects(false);
 setNotesOpen(false);
 setAutomationsOpen(false);
 setWorkspaceOpen(false);
 setWorkspaceFullscreen(false);
 persistActiveSnapshot();
 setActiveChatId(null);
 activeChatIdRef.current = null;
 if (projectHomeId !== projectId) {
 setPaneKey((k) => k + 1);
 }
 setProjectHomeId(projectId);
 draftProjectIdRef.current = projectId;
 setDraftProjectId(projectId);
 navigateChat(projectRouteId(projectId));
 setMobileNavOpen(false);
    if (typeof window !== "undefined" && window.innerWidth < 768) {
      setDesktopSidebarOpen(false);
    }
 }

 const sidebar = (mobile = false) => (
    <div className="flex h-full min-w-0 flex-col overflow-hidden">
      <div
        className={cn(
          "relative z-10 shrink-0 items-center justify-center px-3 pb-2 pt-6",
          mobile ? "flex md:hidden" : "hidden md:flex",
        )}
        aria-label="Metis"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/hand-left.png"
          alt=""
          aria-hidden="true"
          className="absolute left-0 z-10 h-9 w-auto max-w-[5rem] object-contain"
        />
        <span role="img" aria-label="Metis" className="metis-wordmark relative z-20 shrink-0 text-foreground/90" />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/hand-right.png"
          alt=""
          aria-hidden="true"
          className="absolute right-0 z-10 h-9 w-auto max-w-[5rem] object-contain"
        />
      </div>
      <div className="relative z-0 shrink-0 px-2 pb-1 pt-3">
        <button
          type="button"
          className={cn(
            "flex w-full min-w-0 items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] transition-colors",
            isDraft && !calendarOpen && !notesOpen && !automationsOpen && !projectHomeId
              ? "text-primary"
              : "text-muted-foreground hover:bg-white/[0.03] hover:text-foreground",
          )}
          onClick={() => sidebarProjectId && sidebarProjects.find(p => p.id === sidebarProjectId)?.mode === "agents" ? window.dispatchEvent(new CustomEvent("metis:new-project-agent", { detail: { projectId: sidebarProjectId, target: "nav" } })) : openDraft({ projectId: sidebarProjectId })}
        >
          <Plus className="size-3.5 shrink-0 opacity-60" />
          <span className="min-w-0 truncate">{sidebarProjectId && sidebarProjects.find(p => p.id === sidebarProjectId)?.mode === "agents" ? "New agent" : "New chat"}</span>
        </button>
        <button
          type="button"
          className="flex w-full min-w-0 items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] text-muted-foreground transition-colors hover:bg-white/[0.03] hover:text-foreground"
          onClick={() => {
            setCommandPaletteOpen(true);
          }}
        >
          <Search className="size-3.5 shrink-0 opacity-60" />
          <span className="min-w-0 flex-1 truncate">Search chats</span>
          <kbd className="hidden text-[10px] text-muted-foreground/70 lg:inline">
            {isMacPlatform ? "⌘K" : "Ctrl K"}
          </kbd>
        </button>
        <button
          type="button"
          className={cn(
            SIDEBAR_NAV_ITEM_CLASS,
            notesOpen
              ? "text-foreground"
              : "text-muted-foreground hover:bg-white/[0.03] hover:text-foreground",
          )}
          onClick={() => {
            setAccountView(null);
      setNotesOpen(true);
            setAutomationsOpen(false);
            setWorkspaceOpen(false);
            navigateChat("notes");
          }}
        >
          <NotebookPen className="size-3.5 shrink-0 opacity-60" />
          <span data-onboarding-target="notebooks" className="min-w-0 truncate">Notebooks</span>
        </button>
        <button
          type="button"
          className={cn(
            SIDEBAR_NAV_ITEM_CLASS,
            calendarOpen
              ? "text-foreground"
              : "text-muted-foreground hover:bg-white/[0.03] hover:text-foreground",
          )}
          onClick={openCalendar}
        >
          <CalendarDays aria-hidden="true" className="size-3.5 shrink-0 opacity-60" />
          <span className="min-w-0 truncate">Calendar</span>
        </button>
        <button
          type="button"
          className={cn(
            SIDEBAR_NAV_ITEM_CLASS,
            automationsOpen
              ? "text-foreground"
              : "text-muted-foreground hover:bg-white/[0.03] hover:text-foreground",
          )}
          onClick={() => {
            persistActiveSnapshot();
                    setActiveChatId(null);
                    activeChatIdRef.current = null;
                    setProjectHomeId(null);
            setAccountView(null);
      setAutomationsOpen(true);
            setFocusedAutomationId(null);
            setNotesOpen(false);
            setWorkspaceOpen(false);
            navigateChat("automations");
          }}
        >
          <CalendarClock className="size-3.5 shrink-0 opacity-60" />
          <span className="min-w-0 truncate">Automations</span>
        </button>
        
      </div>
      <div data-onboarding-target="projects" className="metis-sidebar-scroll min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-2">
        <div className="space-y-0.5 pb-3 pt-1">
          {!chatsLoaded ? (
            <div className="space-y-1 px-1.5 py-1" aria-label="Loading chats" role="status">
              {[0, 1, 2, 3, 4].map((item) => (
                <div key={item} className="flex items-center gap-2 rounded-lg px-1 py-2">
                  <Skeleton className="size-3.5 rounded-full bg-muted/60" />
                  <Skeleton className={cn("h-3 rounded-full bg-muted/60", item % 2 ? "w-32" : "w-44")} />
                </div>
              ))}
            </div>
          ) : (
            <ProjectNav
              projectActivity={projectActivity}
              chats={chats.map(chat => ({ ...chat, unread: unreadChatIds.includes(chat.id), ...(chat.id === activeChatId && busy ? { runStatus: pendingQuestion || pendingApproval ? "waiting_input" : "running", pendingQuestion: pendingQuestion ?? chat.pendingQuestion, pendingApproval: pendingApproval ?? chat.pendingApproval } : {}) }))}
              activeChatId={documentVisible && !calendarOpen && !notesOpen && !automationsOpen && !projectHomeId ? activeChatId : null}
              activeProjectId={sidebarProjectId}
              notesOpen={notesOpen}
              renderAgentActions={renderProjectAgentActions}
              renderChat={(chat) => {
                const c = chats.find((item) => item.id === chat.id);
                if (!c) return null;
                return (
                  <Fragment key={c.id}>
            <div
              key={c.id}
              className={cn(
                "group flex w-full min-w-0 items-center gap-0.5 overflow-hidden rounded-lg",
              )}
            >
              <button
                type="button"
                className={cn(
                  "min-w-0 flex-1 overflow-hidden pl-1.5 pr-2.5 py-2 text-left text-[13px] text-ellipsis whitespace-nowrap",
                  notesOpen
                    ? "text-muted-foreground hover:text-foreground"
                    : activeChatId === c.id
                      ? "text-primary hover:text-primary"
                      : "text-muted-foreground hover:text-foreground",
                )}
                onPointerEnter={() => void prefetchChat(c.id)}
                onFocus={() => void prefetchChat(c.id)}
                onClick={() => void loadChat(c.id)}
                title={c.title || "Untitled"}
              >
                <span className="flex min-w-0 items-center gap-2">
                  {c.projectId ? (() => {
                    const project = sidebarProjects.find((item) => item.id === c.projectId);
                    if (!project) return null;
                    return (
                      <ProjectAvatar
                        id={project.id}
                        icon={project.icon || "folder"}
                        color={project.color || "#64748b"}
                        hasLogo={Boolean(project.logoStoredName)}
                        updatedAt={project.updatedAt}
                        label={project.name}
                        className="size-3.5 rounded-md"
                      />
                    );
                  })() : null}
                  {projectChatAgents[c.id] ? <TeamAgentAvatar color={projectChatAgents[c.id].color} name={projectChatAgents[c.id].name} animated={(isAgentChat && activeChatId === c.id) || runningChatIds.includes(c.id) || c.runStatus === "running"} decorative className="size-5" /> : null}
                  {runningChatIds.includes(c.id) ||
                  c.runStatus === "running" ||
                  c.runStatus === "waiting_input" ||
                  c.runStatus === "waiting_for_user" ? (
                    <LoaderCircle
                      className="size-3.5 shrink-0 animate-spin text-muted-foreground"
                      aria-label="Generating response"
                    />
                  ) : null}
                  {activeChatId !== c.id || !documentVisible ? <ChatActivityIndicator indicator={chatActivityIndicator(c, unreadChatIds.includes(c.id))}/> : null}
                  {c.pinned ? (
                    <Pin
                      className="size-3 shrink-0 text-primary/80"
                      aria-label="Pinned chat"
                    />
                  ) : null}
                  <span className="min-w-0 truncate">{c.title || "Untitled"}</span>
                </span>
              </button>
              <SidebarQueuedCount count={queuedCountForChat(c.id)}/>
              {projectChatAgents[c.id] ? renderProjectAgentActions(projectChatAgents[c.id], Object.values(projectChatAgents).filter(agent => agent.projectId === c.projectId), false) : <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="mr-0.5 size-7 shrink-0 opacity-100 transition-[width,opacity] duration-150 md:w-0 md:overflow-hidden md:px-0 md:opacity-0 md:group-hover:w-7 md:group-hover:opacity-100 md:group-focus-within:w-7 md:group-focus-within:opacity-100 data-[state=open]:w-7 data-[state=open]:opacity-100"
                    aria-label={`Actions for ${c.title || "chat"}`}
                    title="Chat actions"
                  >
                    <MoreHorizontal className="size-3.5" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="z-[1200]">
                  <DropdownMenuItem
                    onClick={() => void updateChatFlags(c.id, { pinned: !c.pinned })}
                  >
                    {c.pinned ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />}
                    {c.pinned ? "Unpin" : "Pin"}
                  </DropdownMenuItem>
                  {authenticatedOwner && c.ownerId === authenticatedOwner && !c.archived && !(c.id === activeChatId && activeChatIncognito) && (
                    <DropdownMenuItem onSelect={() => {
                      persistActiveSnapshot();
                      setActiveChatId(null);
                      activeChatIdRef.current = null;
                      setProjectHomeId(null);
                      setAccountView(null);
                      setFocusedAutomationId(null);
                      setNotesOpen(false);
                      setWorkspaceOpen(false);
                      setMobileNavOpen(false);
                      setAutomationSourceChat({ chatId: c.id, projectId: c.projectId });
                      setAutomationsOpen(true);
                      navigateChat("automations");
                    }}>
                      <CalendarClock className="size-3.5" />
                      Create automation
                    </DropdownMenuItem>
                  )}
                  {c.id === activeChatId && activeChatIncognito ? null : (
                    <DropdownMenuSub>
                      <DropdownMenuSubTrigger>
                        <FolderInput className="size-3.5" />
                        Move to project
                      </DropdownMenuSubTrigger>
                      <DropdownMenuSubContent className="z-[1300]">
                        {c.projectId ? (
                          <DropdownMenuItem onClick={() => void moveChatToProject(c.id, null)}>
                            <FolderX className="size-3.5" />
                            Remove from project
                          </DropdownMenuItem>
                        ) : null}
                        {sidebarProjects.filter((project) => project.id !== c.projectId).map((project) => (
                          <DropdownMenuItem key={project.id} onClick={() => void moveChatToProject(c.id, project.id)}>
                            <ProjectAvatar
                              id={project.id}
                              icon={project.icon || "folder"}
                              color={project.color || "#64748b"}
                              hasLogo={Boolean(project.logoStoredName)}
                              updatedAt={project.updatedAt}
                              label=""
                              className="size-4 rounded"
                            />
                            {project.name}
                          </DropdownMenuItem>
                        ))}
                        {sidebarProjects.filter((project) => project.id !== c.projectId).length === 0 && !c.projectId ? (
                          <DropdownMenuItem disabled>No projects yet</DropdownMenuItem>
                        ) : null}
                      </DropdownMenuSubContent>
                    </DropdownMenuSub>
                  )}
                  <DropdownMenuItem
                    onClick={() => void updateChatFlags(c.id, { archived: true })}
                  >
                    <Archive className="size-3.5" />
                    Archive
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => openRename(c.id, c.title, Boolean(c.agentTitleLocked))}
                  >
                    <Pencil className="size-3.5" />
                    Rename
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => void openChatLogs(c.id)}
                  >
                    <FileClock className="size-3.5" />
                    View logs
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    variant="destructive"
                    onClick={() => setDeleteTarget({ id: c.id, title: c.title })}
                  >
                    <Trash2 className="size-3.5" />
                    Delete
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>}
            </div>
            {activeChatId === c.id && chatBarSubagents.length > 0 ? (
              <div className="relative ml-5 pb-1 pl-3">
                <span className="pointer-events-none absolute bottom-5 left-0 top-0 border-l border-border/40" aria-hidden="true" />
                {chatBarSubagents.map((subagent) => {
                  const title = subagent.subagent?.title || subagent.subagent?.prompt || subagent.name;
                  return (
                    <button
                      key={subagent.id}
                      type="button"
                      className={cn(
                        "relative flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-muted-foreground hover:bg-white/[0.04] hover:text-foreground",
                        selectedSubagent?.id === subagent.id && "bg-white/[0.08] text-foreground",
                        !isToolRunning(subagent.status) && "opacity-70",
                      )}
                      onClick={() => {
                        setActiveSubagent({ ...subagent });
                      }}
                      title={title}
                    >
                      <span className="absolute -left-3 top-1/2 w-3 border-t border-border/40" aria-hidden="true" />
                      <RunStatus status={childRunByChatId[subagent.subagent?.chatId || ""] || subagent.status} iconOnly className="shrink-0 text-xs text-muted-foreground" />
                      <span className="min-w-0 flex-1 truncate">{title}</span>
                    </button>
                  );
                })}
              </div>
            ) : null}
            </Fragment>
                );
              }}
              onOpenAgentChat={(chatId) => void loadChat(chatId)}
              onNewChat={(projectId) => openDraft(projectId ? { projectId } : undefined)}
              onOpenProject={openProjectHome}
              onClearProject={() => {
               setSidebarAllProjects(true);
               const wasOnHub = Boolean(projectHomeId);
               setProjectHomeId(null);
               setDraftProjectId(null);
               draftProjectIdRef.current = null;
               if (wasOnHub) openDraft({ projectId: null });
              }}
              onMoveChat={(chatId, projectId) => void moveChatToProject(chatId, projectId)}
        onCollapseNav={() => setMobileNavOpen(false)}
            />
          )}
          <ChatListLoadMore hasMore={Boolean(chatsNextCursor)} loading={chatsLoadingMore} busy={chatsLoading}
            error={chatsError} onLoadMore={loadMoreChats} onRetry={loadChats} />
        </div>
      </div>

      <div className="shrink-0 p-2" data-onboarding-target="settings">
        <AccountMenu profile={accountProfile} username={username} updateAvailable={settingsUpdateAvailable} unreadCount={unreadNotifications} onNotifications={() => openAccountPage("notifications")}
          sleepMode={sleepMode} sleepModeSaving={sleepModeSaving}
          onSleepModeChange={async enabled => {
            if (!await setSleepMode(enabled)) toast.error("Could not save sleep mode. Try again.");
          }}
          onSettings={() => openAccountPage("settings")}
          mobile={isMobileSettings}
          onReplayOnboarding={replayOnboarding ? () => { setMobileNavOpen(false); replayOnboarding(); } : undefined}
          onAgentHub={() => openAccountPage("agent-hub")}
          onProfile={() => openAccountPage("profile")}
          onUsage={() => openAccountPage("usage")}
          onLogout={() => void logout()} />
      </div>
    </div>
  );

   useEffect(() => {
     let active = true;
     const loadMaintenance = () => {
       void fetch("/api/system/maintenance", { cache: "no-store" })
         .then(async (response) => {
           const body = (await response.json().catch(() => ({}))) as { active?: boolean; reason?: string; logs?: string[] };
           if (!active || !response.ok) return;
           setMaintenanceState(body);
           // Update controls are unmounted while maintenance is shown. Keep
           // checking the saved job here so completion can reload the new UI.
           if (body.active === false) {
             const jobId = window.localStorage.getItem(UPDATE_JOB_STORAGE_KEY);
             if (jobId) {
               const job = await pollInstallerJob(jobId);
               if (active) reloadCompletedInstallerJob(jobId, job);
             }
           }
         })
         .catch(() => undefined);
     };
     const activateMaintenance = (event: Event) => {
       const detail = (event as CustomEvent<InstallerMaintenanceDetail>).detail;
       if (detail?.active) setMaintenanceState(detail);
     };
     loadMaintenance();
     window.addEventListener(INSTALLER_MAINTENANCE_EVENT, activateMaintenance);
     const timer = window.setInterval(loadMaintenance, 2_000);
     return () => {
       active = false;
       window.removeEventListener(INSTALLER_MAINTENANCE_EVENT, activateMaintenance);
       window.clearInterval(timer);
     };
   }, []);

   useEffect(() => {
     void fetch("/api/setup", { cache: "no-store" })
       .then(async (response) => {
         const body = (await response.json().catch(() => ({}))) as { needed?: boolean; hasUsers?: boolean };
         setSetupStatus((current) => current ?? { needed: Boolean(body.needed), hasUsers: Boolean(body.hasUsers) });
       })
       .catch(() => setSetupStatus((current) => current ?? { needed: false, hasUsers: true }));
   }, []);

   useEffect(() => {
     if (!authed) return;
     const loadProjects = () => {
       void fetch("/api/projects", { cache: "no-store" })
         .then(async (response) => {
           const body = (await response.json().catch(() => ({}))) as { projects?: Array<{ id: string; name: string }> };
           if (response.ok) setSidebarProjects(body.projects || []);
         })
         .catch(() => undefined);
     };
     loadProjects();
     window.addEventListener("metis:projects-changed", loadProjects);
     return () => window.removeEventListener("metis:projects-changed", loadProjects);
   }, [authed]);

 if (maintenanceState?.active) {
   return <MaintenanceScreen reason={maintenanceState.reason} logs={maintenanceState.logs} />;
 }

 if (setupStatus?.needed && !setupStatus.hasUsers) {
   return (
     <SetupWizard
       open
       hasUsers={false}
       onFinished={() => {
         setSetupStatus({ needed: false, hasUsers: true });
         window.location.reload();
       }}
     />
   );
 }

 if (authed === null || setupStatus === null) {
    return (
      <main className="flex min-h-dvh items-center justify-center text-sm text-muted-foreground">
        …
      </main>
    );
  }

 if (setupStatus.needed && authed) {
   return (
     <SetupWizard
       open
       hasUsers={setupStatus.hasUsers}
       onFinished={() => {
         setSetupStatus({ needed: false, hasUsers: true });
         window.location.reload();
       }}
     />
   );
 }

  if (!authed) return <SignInScreen initialUsername={username} onSignedIn={refreshStatus}/>;

  const settingsPanel = settingsOpen ? (
      <SettingsPanel
        mobile={isMobileSettings}
        open={settingsOpen}
        onOpenChange={setSettingsOpen}
        settingsTab={settingsTab}
        onSettingsTabChange={setSettingsTab}
        sectionRequest={settingsSectionRequest}
        onSectionRequestHandled={() => setSettingsSectionRequest(null)}
        memories={memories}
        soundCuesEnabled={soundCuesEnabled}
        onSoundCuesEnabledChange={setSoundCuesEnabled}
        voiceInputEnabled={voiceInputEnabled}
        voiceMaxDurationSeconds={voiceMaxDurationSeconds}
        voiceProvider={voiceProvider}
        voiceModelId={voiceModelId}
        voiceRealtime={voiceRealtime}
        voiceEndpoint={voiceEndpoint}
        onVoiceApiKeySave={saveVoiceApiKey}
        onVoiceInputSettingsChange={updateVoiceInputSettings}
        browserEnabled={browserEnabled}
        browserRealtime={browserRealtime}
        browserFps={browserFps}
        browserViewportWidth={browserDefaultViewport.width}
        browserViewportHeight={browserDefaultViewport.height}
        onBrowserSettingsChange={updateBrowserSettings}
        compressionEnabled={compressionEnabled}
        compressionMode={compressionMode}
        compressionToolResults={compressionToolResults}
        compressionChatHistory={compressionChatHistory}
        onCompressionSettingsChange={updateCompressionSettings}
        models={models}
        favoriteModelKeys={favoriteModelKeys}
        onToggleFavoriteModel={toggleFavoriteModel}
        subagentModelEnabled={subagentModelEnabled}
        onSubagentModelEnabledChange={updateSubagentModelEnabled}
        subagentModelId={subagentModelId}
        onSubagentModelIdChange={updateSubagentModelId}
        subagentModelParams={subagentModelParams}
        onSubagentModelParamsChange={updateSubagentModelParams}
        finishSound={finishSound}
        onFinishSoundChange={(sound) => {
          setFinishSound(sound);
          saveFinishSound(sound);
        }}
        onTestFinishSound={playFinishSound}
        onMemoriesChanged={() => void loadMemories()}
        onMemoryDeleted={(id) => setMemories((current) => current.filter((memory) => memory.id !== id))}
        onChatsChanged={() => void loadChats()}
        onTranscriptImported={id => { setSettingsOpen(false); void loadChats(); void loadChat(id); }}
        usageSnapshot={planUsageSnapshot}
        onRefreshUsage={() => refreshPlanUsage(true)}
        onModelsChanged={() => void loadModels()}
        onModesChanged={() => void loadModes()}
        onResetMetis={resetMetis}
        isHostAdmin={Boolean(status?.isHostAdmin)}
      />
  ) : null;

  return (
    <InternalLinkPreviewChat.Provider value={activeChatId}>
    <FieldDictationContext.Provider value={{ chatId: activeChatId, enabled: voiceInputEnabled, provider: voiceProvider, modelId: voiceModelId, realtime: voiceRealtime, endpoint: voiceEndpoint, connectionId: voiceConnectionId, maxDurationSeconds: voiceMaxDurationSeconds, onOpenSettings: () => { setSettingsTab("general"); setSettingsSectionRequest("settings-voice-input"); setSettingsOpen(true); } }}>
    <FileWorkspaceContext.Provider value={incognito ? null : { chatId: activeChatId, open: createWorkspace }}>
    <div
      className="metis-shell flex h-dvh overflow-hidden bg-background"
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchCancel={() => { swipeRef.current = null; }}
      onTouchEnd={handleTouchEnd}
    >
      <DesktopFileDrop />
      {documentConversion?<DocumentConversionDialog key={documentConversion.source.id+":"+documentConversion.target} {...documentConversion}
        onClose={()=>setDocumentConversion(null)}
        prepare={async()=>{
          const source=documentConversion.source;
          if(activeChatIdRef.current!==source.chatId)return source;
          const latest=stateRef.current.workspaces.find(w=>w.id===source.id);
          if(!latest)throw new Error("Source workspace is no longer available.");
          return {...source,version:latest.version||1,title:latest.name,content:latest.content};
        }}
        onConverted={result=>{
          chatCacheRef.current.delete(documentConversion.source.chatId!);
          if(activeChatIdRef.current===documentConversion.source.chatId)openConvertedDocument(result);
          toast.success("Converted copy created");
        }}/> : null}
      {status?.userId ? <ClientOnboarding key={status.userId} userId={status.userId} username={status.username || username}
        hasProvider={Boolean(status.providers?.some(provider=>provider.enabled&&provider.hasSecret))}
        replay={onboardingReplayOwner===authenticatedOwner}
        onReplayClose={()=>setOnboardingReplayOwner(null)}
        onPairDevice={()=>{setSettingsTab("devices");setSettingsSectionRequest("settings-remote-clients");openAccountPage("settings");}}
        /> : null}
      <UploadTray />
      <UpdateStatusProbe
        isHostAdmin={Boolean(status?.isHostAdmin)}
        onUpdateAvailableChange={setSettingsUpdateAvailable}
      />
      <CommandPalette
        open={commandPaletteOpen}
        onOpenChange={setCommandPaletteOpen}
        onOpenDraft={() => openDraft()}
        onOpenChat={(chatId, messageId) => {
          void openSearchResult(chatId, messageId);
        }}
        onOpenNotes={() => {
          setWorkspaceOpen(false);
          setAccountView(null);
      setNotesOpen(true);
          setFocusedNoteId(null);
          setMobileNavOpen(false);
          navigateChat("notes");
        }}
        onOpenProject={(projectId) => {
 openProjectHome(projectId);
 setCommandPaletteOpen(false);
 }}
 onOpenNote={(noteId) => {
          setWorkspaceOpen(false);
          setAccountView(null);
      setNotesOpen(true);
          setFocusedNoteId(null);
          setMobileNavOpen(false);
          window.setTimeout(() => setFocusedNoteId(noteId), 0);
          navigateChat("notes");
        }}
        onOpenMemories={() => {
          void loadMemories();
          setSettingsOpen(true);
        }}
        onOpenSettings={() => {
          void loadMemories();
          void refreshStatus();
          setSettingsOpen(true);
        }}
        onOpenWorkspace={() => {
          toggleWorkspace();
        }}
        onOpenModel={() => {
          setModelMenuOpen(true);
        }}
        onToggleSidebar={toggleDesktopSidebar}
        onExport={exportCurrentChat}
      />
      {findOpen ? (
        <div data-chat-find className="fixed right-4 top-3 z-50 flex items-center gap-1.5 rounded-xl border border-border/60 bg-popover/95 p-1.5 shadow-lg backdrop-blur">
          <Search className="ml-1 size-4 text-muted-foreground" />
          <Input
            ref={findInputRef}
            value={findQuery}
            onChange={(event) => {
              setFindQuery(event.target.value);
              setFindMatchIndex(0);
            }}
            placeholder="Find in chat"
            aria-label="Find in chat"
            className="h-8 w-44 border-0 bg-transparent px-2 text-xs shadow-none focus-visible:ring-0"
          />
          <span className="min-w-12 px-1 text-center text-xs tabular-nums text-muted-foreground">
            {findMatchCount ? `${findMatchIndex + 1}/${findMatchCount}` : "0/0"}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label="Previous match"
            title="Previous match"
            disabled={!findMatchCount}
            onClick={() => setFindMatchIndex((current) => (current - 1 + findMatchCount) % findMatchCount)}
          >
            <ArrowUp className="size-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label="Next match"
            title="Next match"
            disabled={!findMatchCount}
            onClick={() => setFindMatchIndex((current) => (current + 1) % findMatchCount)}
          >
            <ArrowDown className="size-3.5" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label="Close find"
            title="Close find"
            onClick={() => setFindOpen(false)}
          >
            <X className="size-3.5" />
          </Button>
        </div>
      ) : null}
      {desktopSidebarMounted ? (
        <aside
          className={cn(
            "relative hidden shrink-0 overflow-hidden border-r border-border/40 transition-[width] duration-200 md:block",
            desktopSidebarOpen ? "sidebar-panel-enter" : "sidebar-panel-exit",
          )}
          style={{ width: desktopSidebarOpen ? `${sidebarWidth}px` : "0px" }}
        >
          {sidebar()}
          <SidebarResizeHandle
            width={sidebarWidth}
            onWidthChange={setSidebarWidth}
          />
        </aside>
      ) : null}

      <div className="md:hidden">
        <button
          type="button"
          aria-label="Close sidebar"
          tabIndex={mobileNavOpen ? 0 : -1}
          className={cn(
            "fixed inset-0 z-30 bg-black/20 transition-opacity duration-200",
            mobileNavOpen ? "pointer-events-auto opacity-100" : "pointer-events-none opacity-0",
          )}
          onClick={() => setMobileNavOpen(false)}
        />
        <aside
          aria-label="Chats sidebar"
          className={cn(
            "fixed inset-y-0 left-0 z-40 w-[min(20rem,calc(100vw-2.75rem))] border-r border-border/40 bg-popover shadow-2xl transition-transform duration-200 ease-out",
            mobileNavOpen ? "visible translate-x-0" : "invisible -translate-x-full",
          )}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchCancel={() => { swipeRef.current = null; }}
          onTouchEnd={handleTouchEnd}
        >
          {sidebar(true)}
        </aside>
      </div>

      <ChatFileDropZone
        enabled={!accountView && !calendarOpen && !notesOpen && !automationsOpen && !projectHomeId && !settingsOpen && !providerSetupRequired && !loadingChatId}
        onFiles={addPendingFiles}
        className="relative flex min-h-0 min-w-0 flex-1 flex-col">
        {accountView && (!settingsOpen || isMobileSettings) ? <AccountPanel view={accountView} onClose={() => setAccountView(null)} onOpenNav={() => setMobileNavOpen(true)} profile={accountProfile} onProfileChange={setAccountProfile} profileError={accountProfileError} onRetry={retryAccountProfile} onNotificationsChanged={() => void refreshNotificationInbox()} onOpenProject={(id) => {setAccountView(null);openProjectHome(id);}} onOpenChat={(id)=>{setAccountView(null);void loadChat(id);}}>
          {accountView === "agent-hub" ? <AgentHub key={linkedSkillId || "agent-hub"} initialSkillId={linkedSkillId} isHostAdmin={Boolean(status?.isHostAdmin)} onModesChanged={() => void loadModes()} onTrySkill={(skill) => {
        setAccountView(null); setNotesOpen(false); setAutomationsOpen(false); setProjectHomeId(null);
        if (skill.id === DEEP_RESEARCH_MODE_ID) { void selectMode(DEEP_RESEARCH_MODE_ID).catch(() => toast.error("Could not save agent mode")); return; }
        setInput(current => [current.trim(), skill.id === "skill-creator" ? "Use the skill-creator skill to help me create a new skill. " : "Use the " + skill.title + " skill. "].filter(Boolean).join("\n\n"));
        setComposerSyncNonce(current => current + 1);
      }} /> : accountView === "settings" ? settingsPanel : null}
        </AccountPanel> : calendarOpen ? <CalendarWorkspace userId={status?.userId} onOpenSidebar={() => setMobileNavOpen(true)} onToggleSidebar={toggleDesktopSidebar} sidebarOpen={desktopSidebarOpen}/> : <>
        {/* Thin top bar */}
        <header className="relative z-20 flex h-14 shrink-0 items-center gap-2.5 border-b border-border/55 bg-background px-3.5 md:h-12 md:gap-2 md:px-4">
          <Button
            variant="ghost"
            size="icon"
            className="size-11 md:hidden"
            onClick={() => setMobileNavOpen(true)}
            aria-label="Open sidebar"
          >
            <Menu className="size-[19px]" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="hidden size-8 md:inline-flex"
            aria-label={desktopSidebarOpen ? "Hide sidebar" : "Show sidebar"}
            title={desktopSidebarOpen ? "Hide sidebar" : "Show sidebar"}
            onClick={toggleDesktopSidebar}
          >
            <PanelLeft className="size-4" />
          </Button>
          {!notesOpen && !automationsOpen && !projectHomeId && !isAgentChat ? (
            <>
              <div className="min-w-0 flex-1 md:hidden" aria-hidden="true" />
              <div className="absolute inset-y-0 left-14 right-[6.75rem] z-10 flex items-center justify-center md:hidden">
                {modelsLoaded ? (
                  projectModelLock ? <ProjectModelLock message={projectModelLock} className="min-w-0">
                    <Button type="button" variant="ghost" disabled aria-label={`Model: ${selectedModelLabel}`} className="h-11 max-w-[38vw] gap-1.5 px-2">
                      <ProviderLogo providerId={selectedModel.providerId}/><span className="truncate">{selectedModelLabel}</span>
                    </Button>
                  </ProjectModelLock> : (
                  <DropdownMenu
                    open={mobileModelMenuOpen}
                    onOpenChange={(open) => {
                      setMobileModelMenuOpen(open);
                      if (!open) return;
                      setModelSearch("");
                      setModelSearchOpen(false);
                      setModelProviderFilter(modelAccountKey({ id: modelId }));
                    }}
                  >
                    <DropdownMenuTrigger asChild>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="mx-auto flex h-11 w-[min(38vw,18rem)] min-w-0 max-w-full items-center justify-center gap-1.5 rounded-xl px-2 text-[14px] font-semibold tracking-[-0.015em] text-foreground/95 hover:bg-muted/30"
                        title={`Model: ${selectedModelLabel}`}
                        aria-label={`Model: ${selectedModelLabel}`}
                      >
                        {modelId ? <ProviderLogo providerId={selectedModel.providerId} className="size-4" /> : null}
                        <span className="min-w-0 truncate">{selectedModelLabel}</span>
                        <ChevronDown className="size-3.5 shrink-0 opacity-55" />
                      </Button>
                    </DropdownMenuTrigger>
                    {renderModelDropdownContent("center")}
                  </DropdownMenu>
                  )
                ) : (
                  <Skeleton className="mx-auto h-8 w-32 rounded-lg bg-muted/45" />
                )}
              </div>
            </>
          ) : null}
          {projectHomeId && !notesOpen && !automationsOpen ? (
            <p className="min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap text-center text-sm font-medium text-foreground md:text-left">
              {sidebarProjects.find((project) => project.id === projectHomeId)?.name || "Project"}
            </p>
          ) : automationsOpen || notesOpen ? (
            <h1 className="min-w-0 flex-1 truncate text-sm font-medium text-foreground" title={automationsOpen ? "Automations" : "Notebooks"}>
              {automationsOpen ? "Automations" : "Notebooks"}
            </h1>
          ) : isAgentChat && activeChatId && activeProjectId ? (
            <ProjectAgentChatHeader key={activeChatId} projectId={activeProjectId} chatId={activeChatId} fallbackTitle={chatTitle} onOpenTeam={() => { setWorkspaceTab("team"); setWorkspaceMounted(true); setWorkspaceOpen(true); }} />
          ) : !isDraft && !isEmpty ? (
            <p
              className="hidden min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap text-sm text-muted-foreground md:block md:text-left"
              title={chatTitle}
            >
              {chatTitle}
            </p>
          ) : (
            <div className="hidden flex-1 md:block" />
          )}
          {!notesOpen && !isDraft && activeChatIncognito ? (
            <span className="px-2 text-xs text-muted-foreground">Incognito</span>
          ) : !notesOpen && !isDraft && !isEmpty ? (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-11 md:size-8"
              aria-label="Share chat"
              title="Share chat"
              onClick={() => void openShareDialog()}
              disabled={shareBusy}
            >
              <Share2 className="size-4" />
            </Button>
          ) : null}
          {isDraft && !notesOpen && !automationsOpen && !projectHomeId ? (
            <Button
              type="button"
              variant={incognito ? "secondary" : "ghost"}
              size="icon"
              className="size-11 md:size-8"
              aria-label={incognito ? "Turn off Incognito" : "Turn on Incognito"}
              aria-pressed={incognito}
              title={incognito ? "Turn off Incognito" : "Turn on Incognito"}
              onClick={() => void toggleIncognito()}
            >
              {incognito ? <EyeOff className="size-[19px] md:size-4" /> : <Eye className="size-[19px] md:size-4" />}
            </Button>
          ) : null}
          {!notesOpen && !automationsOpen && !projectHomeId ? (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-11 md:size-8"
              aria-label={workspaceOpen ? "Close workspace" : "Open workspace"}
              title={workspaceOpen ? "Close workspace" : "Open workspace"}
              onClick={toggleWorkspace}
            >
              <PanelRight className="size-[19px] md:size-4" />
            </Button>
          ) : null}
        </header>

        {!notesOpen && !automationsOpen && !projectHomeId && !loadingChatId && activeChatId ? (
          <ChatTodoBar key={activeChatId} chatId={activeChatId} messages={messages} reverting={reverting} />
        ) : null}

        {/* Messages / empty */}
        <div
          key={paneKey}
          className={cn(
            "relative flex min-h-0 flex-1 flex-col",
            isEmpty && !notesOpen && !automationsOpen && !projectHomeId && !loadingChatId &&
              (queuedMessages.length ? "justify-end pb-10 sm:pb-8" : "justify-center pb-[10svh] sm:pb-8"),
          )}
        >
        {!notesOpen && !automationsOpen && !projectHomeId && activeChatId ? <NotesVoid chatId={activeChatId} pinnedOnly compact projectId={chats.find((chat) => chat.id === activeChatId)?.projectId ?? null} /> : null}
        {projectHomeId && !notesOpen && !automationsOpen ? (
          <ProjectHome
            key={projectHomeId}
            projectId={projectHomeId}
            onOpenChat={(chatId) => void loadChat(chatId)}
            onNewChat={(projectId) => openDraft({ projectId })}
            onAttachFile={(file) => void attachProjectFileToNextChat(projectHomeId, file)}
            onOpenNotes={(noteId) => {
              suppressNotesRouteRef.current = false;
              setAccountView(null);
              setAutomationsOpen(false);
              setWorkspaceOpen(false);
              setWorkspaceFullscreen(false);
              setMobileNavOpen(false);
              setNotesOpen(true);
              setFocusedNoteId(noteId ?? null);
              navigateChat("notes");
            }}
          onDeleted={() => {
           setProjectHomeId(null);
           setDraftProjectId(null);
           draftProjectIdRef.current = null;
           openDraft({ projectId: null });
          }}
          />
        ) : automationsOpen ? (
          <div className="h-full min-h-0 flex-1 overflow-hidden">
            <AutomationsPanel
              modes={modes}
              models={models}
              favoriteModelKeys={favoriteModelKeys}
              onToggleFavoriteModel={toggleFavoriteModel}
              onOpenChat={(chatId) => void loadChat(chatId)}
              highlightId={focusedAutomationId}
              createFromChat={automationSourceChat}
              onCreateFromChatHandled={clearAutomationSourceChat}
            />
          </div>
        ) : notesOpen ? (
          <div data-onboarding-target="notebooks" className="h-full min-h-0 flex-1 overflow-hidden">
            <NotesWorkspace focusNoteId={focusedNoteId} initialProjectId={projectHomeId ?? (activeChatId ? chats.find((chat) => chat.id === activeChatId)?.projectId ?? null : draftProjectId ?? null)} />
          </div>
        ) : loadingChatId ? (
          <ChatLoadingSkeleton />
        ) : isEmpty ? (
          <div
            className={cn(
              "flex shrink-0 flex-col items-center px-4",
            )}
          >
            <h2 className={cn(
              "text-center text-[28px] font-semibold leading-tight tracking-[-0.035em] text-foreground/95 sm:text-3xl",
              incognito ? "mb-8" : "mb-5",
            )}>
              {greeting}
            </h2>
            {incognito ? (
              <p className="mb-8 max-w-md animate-in fade-in slide-in-from-top-1 text-center text-sm leading-relaxed text-muted-foreground duration-500">
                Incognito mode is active. This chat is temporary and won&apos;t use or save your personal context.
              </p>
            ) : null}
          </div>
        ) : (
          <>
            <div
              ref={messagesScrollRef}
              inert={composerFullscreen || undefined}
              className="min-h-0 flex-1 overflow-y-auto [overflow-anchor:none]"
              onMouseUp={() => {
                const selection = window.getSelection();
                const text = selection?.toString().trim() || "";
                const node = selection?.anchorNode;
                if (!text || !node || !messagesScrollRef.current?.contains(node)) {
                  setSelectionAction(null);
                  return;
                }
                const range = selection?.getRangeAt(0);
                const rect = range?.getBoundingClientRect();
                if (rect) setSelectionAction({ text, x: rect.left, y: Math.max(8, rect.top - 38) });
              }}
            >
              <div
                className="mx-auto w-full max-w-2xl space-y-4 px-3 pt-4 sm:space-y-6 sm:px-6 sm:pt-6"
                style={{ paddingBottom: Math.max(172, composerHeight + 40) }}
              >
                {recoveryStatus === "needs_attention" ? (
                  <div className={cn(
                    "flex items-center justify-between gap-3 rounded-lg border px-3 py-2 text-xs",
                    "border-amber-400/30 bg-amber-400/10 text-amber-200",
                  )}>
                    <span>
                      The last run was interrupted by a restart. Resume it, or dismiss and continue.
                    </span>
                    <div className="flex shrink-0 items-center gap-1">
                      {recoveryJobId && recoveryCanResume && !busy ? (
                        <Button type="button" size="xs" variant="outline" onClick={() => void resumeInterruptedRun()}>
                          Resume
                        </Button>
                      ) : null}
                      <Button type="button" size="xs" variant="ghost" onClick={() => void dismissInterruptedRun()}>
                        Dismiss
                      </Button>
                    </div>
                  </div>
                ) : null}
                <div ref={earlierMessagesSentinelRef} className="h-px" aria-hidden="true" />
                {hasEarlierMessages || loadingEarlierMessages || hiddenTranscriptCount > 0 ? (
                  <div className="flex min-h-8 items-center justify-center gap-2 text-xs text-muted-foreground" role="status" aria-live="polite">
                    {loadingEarlierMessages ? (
                      <><LoaderCircle className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" /><span>Loading older messages…</span></>
                    ) : hasEarlierMessages ? (
                      <button type="button" className="min-h-8 px-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => {
                        userDetachedFromBottomRef.current = true;
                        stickToBottomRef.current = false;
                        expandFromBottomRef.current = messagesScrollRef.current ? messagesScrollRef.current.scrollHeight - messagesScrollRef.current.scrollTop - messagesScrollRef.current.clientHeight : 0;
                        setShowScrollDown(true);
                        void loadEarlierMessagesRef.current();
                      }}>{earlierMessagesError ? "Could not load older messages · Retry" : "Scroll up or load older messages"}</button>
                    ) : <span>Scroll up for older messages</span>}
                  </div>
                ) : null}
                {transcriptMessages.map((item) => {
                  if (item.kind === "team-activity") return <article key={item.id} data-message-id={item.id} className="chat-transcript-message w-full"><ChatTeamActivity activities={item.activities} agents={Object.values(projectChatAgents).filter(agent => agent.projectId === chats.find(chat => chat.id === activeChatId)?.projectId)} onOpenChat={chatId => void loadChat(chatId)}/></article>;
                  if (item.kind === "team-review") return <article key={item.id} data-message-id={item.id} className="chat-transcript-message w-full"><ChatTeamReview status={item.status}/></article>;
                  const m = item.message;
                  const canRevert = m.role === "user";
                  const sourceLinks = m.role === "assistant" && !m.streaming
                    ? deriveMessageSources(m, [m.content], () => extractMessageSources(m))
                    : [];
                  return (
                  <article
                    key={m.id}
                    data-message-id={m.id}
                    className={cn(
                      "chat-transcript-message w-full transition-colors",
                      highlightedMessageId === m.id && [
                        "-mx-2 -my-1 px-2 py-1",
                        "bg-primary/10 ring-1 ring-primary/30",
                        "animate-[pulse_1.4s_ease-in-out_2]",
                      ],
                    )}
                  >
                    <MessageHistoryControl<Msg> url={m.eventsUrl} label={`Load earlier activity (${m.eventOffset || 0})`} onLoad={older => {if(activeChatIdRef.current!==activeChatId)return;setMessages(current=>current.map(message=>message.id!==(m.transcriptSourceId || m.id)?message:{...message,eventsUrl:older.eventsUrl,eventOffset:older.eventOffset,tools:[...(older.tools || []),...(message.tools || [])],parts:[...(older.parts || []),...(message.parts || [])]}));}}/>
                    <MessageHistoryControl<Partial<Msg>> url={m.contentUrl} label="Read full message" onLoad={full => {if(activeChatIdRef.current!==activeChatId)return;setMessages(current=>current.map(message=>message.id!==(m.transcriptSourceId || m.id)?message:{...message,content:full.content ?? message.content,thinking:full.thinking ?? message.thinking,parts:full.parts,tools:full.tools ?? message.tools,eventsUrl:undefined,eventOffset:0,contentUrl:undefined}));}}/>
                    {m.importedTextEncoding === IMPORTED_CHAT_TEXT_ENCODING ? (
                      <div data-imported-text className="my-2 min-w-0 rounded-lg border border-border/50 p-3">
                        <p className="mb-1 text-xs font-medium text-muted-foreground">{m.role === "user" ? "Imported user message" : "Imported assistant message"}</p>
                        <pre className="whitespace-pre-wrap break-words font-sans text-sm leading-relaxed">{decodeImportedChatText(m.content)}</pre>
                      </div>
                    ) : m.role === "user" ? (
                      <div className="flex flex-col items-end gap-1">
                        {m.references?.length ? (
                          <div className="flex max-w-[85%] flex-wrap justify-end gap-1">
                            {m.references.map((reference) => {
                              return (
                                <ReferenceLink reference={reference}
                                  key={`${reference.kind}-${reference.id}`}
                                  className="inline-flex max-w-48 items-center gap-1 rounded-full border border-primary/20 bg-primary/[0.06] px-2 py-0.5 text-[11px] text-primary/80"
                                >
                                  <span className="truncate">
                                    {reference.source === "pinned" ? "Pinned · " : ""}@{reference.label}
                                  </span>
                                </ReferenceLink>
                              );
                            })}
                          </div>
                        ) : null}
                        {m.referenceText ? (
                          <button type="button" title="Jump to quoted text"
                            className="group flex max-w-[85%] items-start gap-2 rounded-xl border border-primary/20 bg-primary/[0.06] px-3 py-2 text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                            onClick={(event) => jumpToChatQuote(event.currentTarget, m.referenceText!)}>
                            <Reply className="mt-0.5 size-3.5 shrink-0 text-primary" aria-hidden="true" />
                            <span className="line-clamp-3 whitespace-pre-wrap break-words text-left underline decoration-transparent underline-offset-2 transition-[text-decoration-color] group-hover:decoration-current group-focus-visible:decoration-current">{m.referenceText}</span>
                          </button>
                        ) : null}
                        {editingMessageId === m.id ? (
                          <div className="w-full min-w-0 max-w-[92%] space-y-2 rounded-xl border border-border/60 bg-secondary/45 p-3 sm:max-w-[85%]">
                            <ChatAttachmentPreviews attachments={m.attachments} chatId={activeChatId} />
                            <Textarea
                              value={editValue}
                              onChange={(event) => setEditValue(event.target.value)}
                              onKeyDown={(event) => {
                                if (event.key === "Enter" && !event.shiftKey) {
                                  event.preventDefault();
                                  void submitEdit(m);
                                }
                              }}
                              aria-label="Edit message"
                              ref={editTextareaRef}
                              disabled={busy || reverting}
                              className="min-h-20 resize-y border-0 bg-transparent p-1 text-[15px] shadow-none focus-visible:ring-0"
                            />
                            <p className="px-1 text-xs text-muted-foreground">
                              Enter to save and resend · Shift+Enter for a new line
                            </p>
                            <div className="flex justify-end gap-2">
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                disabled={busy || reverting}
                                onClick={cancelEditing}
                              >
                                Cancel
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                disabled={busy || reverting || !editValue.trim()}
                                onClick={() => void submitEdit(m)}
                              >
                                {reverting ? "Saving…" : "Save & resend"}
                              </Button>
                            </div>
                          </div>
                        ) : (
                        <div className="min-w-0 max-w-[92%] space-y-2 rounded-lg bg-secondary/70 px-3.5 py-2.5 text-[15px] leading-[1.55] [overflow-wrap:anywhere] sm:max-w-[85%] sm:px-4">
                          <ProjectMessageAuthor members={messageProjectMembers} authorId={m.authorId} authorName={m.authorName} />
                          <ChatAttachmentPreviews attachments={m.attachments} chatId={activeChatId} />
                          {m.content ? (
                            (() => {
                              const userMessageLineCount = m.content.split(/\r?\n/).length;
                              const longUserMessage = userMessageLineCount > 12 || m.content.length > 1_500;
                              const expanded = expandedUserMessages.has(m.id);
                              const fullyExpanded = fullyExpandedUserMessages.has(m.id);
                              return (
                                <div className={cn("relative", longUserMessage && !fullyExpanded && "group")}>
                                  <div
                                    className={cn(
                                      "overflow-hidden transition-[max-height] duration-300 ease-out",
                                      longUserMessage && !fullyExpanded && (expanded ? "max-h-[28rem]" : "max-h-56"),
                                      longUserMessage && !fullyExpanded && "user-message-collapse-mask",
                                    )}
                                  >
                                    <div className="whitespace-pre-wrap">
                                      <QuestionAnswerText content={m.content} references={m.references} reference={m.questionAnswer || (m.id.startsWith("question-answer-") ? { questionId: m.id.slice("question-answer-".length) } : undefined)} />
                                    </div>
                                  </div>
                                  {longUserMessage && !fullyExpanded ? (
                                    <div className="pointer-events-none absolute inset-x-0 bottom-1 flex justify-center">
                                      <Button
                                        type="button"
                                        size="xs"
                                        variant="secondary"
                                        className="pointer-events-auto border border-border/50 bg-background/90 px-2.5 text-[11px] opacity-0 shadow-sm transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
                                        onClick={() => {
                                          if (expanded) {
                                            setFullyExpandedUserMessages((current) => {
                                              const next = new Set(current);
                                              next.add(m.id);
                                              return next;
                                            });
                                          } else {
                                            setExpandedUserMessages((current) => {
                                              const next = new Set(current);
                                              next.add(m.id);
                                              return next;
                                            });
                                          }
                                        }}
                                      >
                                        {expanded ? "Show full message" : "Expand"}
                                      </Button>
                                    </div>
                                  ) : null}
                                </div>
                              );
                            })()
                          ) : null}
                        </div>
                        )}
                      </div>
                    ) : m.role === "system" ? (
                      <ErrorMessageCard message={m.errorMessage || m.content} />
                    ) : (
                      <div className="assistant-message-text min-w-0 max-w-full text-[15px] leading-[1.55] text-foreground/95">
                        {(() => {
                          const { viewBlocks, imageBlocks, responseImages, lastBlockIndex, fileLinks, editedFiles } = deriveAssistantView(
                            m, [m.content, m.parts, m.tools, m.attachments, m.thinking, m.thinkingDone, m.thinkingDurationMs, activeChatId], () => {
                          const messageParts = m.parts && m.parts.length > 0
                          ? m.parts
                          : partsFromFlat(m);
                          const viewBlocks = layoutAssistantParts(messageParts);
                          const hasNativeThinking = messageParts.some((part) => part.type === "thinking");
                          const imageBlocks = viewBlocks.map((block) => block.type === "text"
                            ? prepareAssistantMarkdown(stripAssistantControlBlocks(
                                hasNativeThinking ? stripInlineThinkingBlocks(block.content) : block.content,
                              ))
                            : null);
                          const attachmentImages = (m.attachments || []).filter((att) => att.kind === "image").flatMap((att) => {
                            const src = att.storedName && activeChatId
                              ? `/api/uploads/${activeChatId}/${encodeURIComponent(att.storedName)}`
                              : att.previewUrl;
                            return src ? [{ src, alt: att.name }] : [];
                          });
                          const sharedImageLinks = detectedFileLinks(m.content).filter((href) => {
                            const name = href.includes("?")
                              ? new URL(href, window.location.origin).searchParams.get("name") || ""
                              : href.split("/").pop() || "";
                            return mimeTypeFromFileName(name).startsWith("image/");
                          }).map((src) => ({ src, alt: "Image" }));
                          const inlineImageSources = new Set(imageBlocks.flatMap((block) => block?.images.map(({ src }) => src) || []));
                          const responseImages = assistantGalleryImages([...attachmentImages, ...sharedImageLinks], inlineImageSources);
                          const lastBlockIndex = viewBlocks.length - 1;
                          const fileLinks = detectedFileLinks(m.content).filter(
                            (href) => !inlineImageSources.has(href) && !responseImages.some((image) => image.src === href) && !m.attachments?.some(
                              (attachment) =>
                                attachment.storedName &&
                                href.includes(encodeURIComponent(attachment.storedName)),
                            ),
                          );
                          return { viewBlocks, imageBlocks, responseImages, lastBlockIndex, fileLinks, editedFiles: editedFilesForMessage(m) };
                          });
                          return (
                            <>
                        {viewBlocks.map((block, bi, blocks) => {
                          if (block.type === "provider-retry" || block.type === "model-switch" || block.type === "provider-wait") {
                            return <RunEventDivider key={block.id} event={block}
                              modelLabel={id => modelForSelection(models, id)?.displayName || parseModelKey(id).modelId || id} />;
                          }
                          if (block.type === "compaction") {
                            const running = block.status !== "completed" && block.status !== "error";
                            const detail = [
                              typeof block.beforeTokens === "number" ? `${formatMetricNumber(block.beforeTokens)} before` : null,
                              typeof block.afterTokens === "number" ? `${formatMetricNumber(block.afterTokens)} after` : null,
                              typeof block.targetTokens === "number" ? `${formatMetricNumber(block.targetTokens)} target` : null,
                              typeof block.removedMessages === "number" ? `${block.removedMessages} messages` : null,
                            ].filter(Boolean).join(" · ");
                            return (
                              <ToolCallGroup
                                key={`compaction-${bi}`}
                                tools={[{
                                  id: `compaction-${bi}`,
                                  name: "context_compaction",
                                  kind: "compaction",
                                  status: running ? "running" : block.status === "error" ? "error" : "completed",
                                  detail: detail || (running ? "Compacting context" : "Context compacted"),
                                }]}
                              />
                            );
                          }
                          if (block.type === "thinking") {
                            return (
                              <ThinkingBlock
                                key={`thinking-${bi}`}
                                text={block.content}
                                done={
                                  Boolean(block.done) ||
                                  Boolean(m.thinkingDone) ||
                                  !m.streaming
                                }
                                durationMs={
                                  block.durationMs ?? m.thinkingDurationMs
                                }
                              />
                            );
                          }
                          if (block.type === "tools") {
                            const trackers = block.tools.flatMap(tool => {
                              const progress = researchTrackByTool.get(researchTrackKey(m.transcriptSourceId || m.id, tool.id));
                              return progress ? [{ toolId: tool.id, progress }] : [];
                            });
                            const remainingTools = block.tools.filter(tool => !researchTrackByTool.has(researchTrackKey(m.transcriptSourceId || m.id, tool.id)));
                            return (
                              <div key={`tools-${block.tools[0]?.id ?? bi}`}>
                              {trackers.map(({toolId, progress}) => <ResearchProgressCard key={toolId} progress={progress} running={activeChatIsRunning && Boolean(latestAssistantMessage?.tools?.some(tool => researchProgressFromTool(tool)?.runId === progress.runId))} />)}
                              {remainingTools.length ? <ToolCallGroup
                                tools={remainingTools}
                                messageId={m.id}
                                toolBirths={liveMessageMotion.toolBirths}
 thinking={block.thinking ? [{ text: block.thinking.content, done: block.thinking.done, durationMs: block.thinking.durationMs }] : undefined}
                                live={Boolean(m.streaming) && bi === lastBlockIndex}
                                autoExpand={bi === lastBlockIndex}
                                onOpenDiff={(tool) => {
                                  const baseDiff: ActiveDiff = {
                                    name: tool.name,
                                    path: tool.path,
                                    detail: tool.detail,
                                    input: tool.input,
                                    diff: tool.diff,
                                  };
                                  setActiveDiff(baseDiff);
                                  if (
                                    !activeChatId ||
                                    tool.diff?.before !== undefined ||
                                    tool.diff?.after !== undefined
                                  ) return;
                                  void (async () => {
                                    try {
                                      const response = await fetch(
                                        `/api/chats/${encodeURIComponent(activeChatId)}/tool-diff?messageId=${encodeURIComponent(m.transcriptSourceId || m.id)}&toolId=${encodeURIComponent(tool.id)}`,
                                        { cache: "no-store" },
                                      );
                                      if (!response.ok) return;
                                      const payload = await response.json() as {
                                        diff?: ToolPart["diff"] & { path?: string };
                                      };
                                      if (!payload.diff) return;
                                      setActiveDiff((current) =>
                                        current?.name === tool.name && current.path === tool.path
                                          ? {
                                              ...current,
                                              path: current.path || payload.diff?.path,
                                              diff: { ...(current.diff ?? {}), ...payload.diff },
                                            }
                                          : current,
                                      );
                                    } catch {
                                      // The compact transcript is still usable if a legacy diff has no snapshot.
                                    }
                                  })();
                                }}
                                onOpenSubagent={(tool) => setActiveSubagent({ ...tool })}
                                onOpenRaw={(tool) => setActiveRawTool({ ...tool })}
                                onOpenWorkspace={(tool, savedWorkspaceId) => {
                                  if (activeChatId !== activeChatIdRef.current) return;
                                  if (tool.kind === "browser") {
                                    if (!browserEnabled) return;
                                    setWorkspaceTab("browser");
                                    navigateBrowser(tool.result?.match(/https?:\/\/[^\s"'`]+/)?.[0] || "");
                                    setWorkspaceOpen(true);
                                    return;
                                  }
                                  if (tool.kind !== "plan" && tool.kind !== "canvas") return;
                                  const previewId = savedWorkspaceId ?? workspaceIdFromLink(
                                    (tool.kind === "canvas"
                                      ? canvasFromToolPayload(tool.input, tool.result, tool.detail)
                                      : planFromToolPayload(tool.input, tool.result, tool.detail))?.workspaceLink,
                                    tool.kind,
                                  );
                                  if (!previewId) {
                                    toast.error("This workspace has no saved link.");
                                    return;
                                  }
                                  window.dispatchEvent(new CustomEvent("ai-chat:open-workspace", {
                                    detail: { type: tool.kind, id: previewId },
                                  }));
                                }}
                                onBuildPlan={(tool, plan, options) => {
                                  void tool;
                                  void buildPlan(plan, options);
                                }}
                                buildDisabled={busy || reverting}
                                hostnames={remoteHostnames}
                                workspaces={workspaces}
                              /> : null}
                              </div>
                            );
                          }
                          const displayContent = imageBlocks[bi]?.content || "";
                          const hasLaterActivity = blocks.slice(bi + 1).some((candidate) => candidate.type !== "text");
                          return (
                            <div
                              key={`text-${blocks.slice(0, bi).filter((item) => item.type === "text").length}`}
                              data-agent-quote-text
                              className={cn(
                                "block w-full",
                                hasLaterActivity && "text-[14px] leading-6 text-foreground/75",
                                bi > 0 && blocks[bi - 1]?.type === "text" && "mt-3",
                              )}
                            >
                              <StreamingMarkdown content={displayContent} streaming={Boolean(m.streaming)} initialBornAt={liveMessageMotion.messageBirths.get(m.id)} thinkingDurationMs={m.thinkingDurationMs} inlineAssistantImages />
                            </div>
                          );
                        })}
                        <EditedFiles files={editedFiles} streaming={m.id === composerEditedMessage?.id} chatId={activeChatId || undefined} messageId={m.id} tools={[...(m.parts?.filter(part => part.type === "tool") || []) as ToolPart[], ...(m.tools || [])]} />
                        {m.attachments?.some((att) => att.kind !== "image") ? (
                          <div className="my-3 flex w-full min-w-0 flex-col gap-2">
                            {m.attachments.filter((att) => att.kind !== "image").map((att) => {
                              const href = att.storedName && activeChatId
                                ? `/api/uploads/${activeChatId}/${encodeURIComponent(att.storedName)}`
                                : att.previewUrl;
                                return href ? <FileEmbed key={att.id} file={{...att,url:href}} className="w-full max-w-full shrink-0 rounded-lg border border-border/40 bg-background/40 max-h-96"/> : null;
                            })}
                          </div>
                        ) : null}
                        {fileLinks.map((href) => (
                          <FileShareEmbed
                            key={`file-share-${href}`}
                            href={href}
                            onOpen={(attachment) => setActiveAttachment({ attachment, chatId: activeChatId ?? undefined })}
                          />
                        ))}
                        <AssistantImageGallery images={responseImages} />
                            </>
                          );
                        })()}
                        {m.errorMessage ? <ErrorMessageCard message={m.errorMessage} /> : null}
                      </div>
                    )}
                    {sourceLinks.length ? <MessageSources sources={sourceLinks} /> : null}
                    {m.role === "assistant" && !m.streaming && m.runMetadata ? (
                      <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[11px] tabular-nums text-muted-foreground/75">
                        <span
                          title={[
                            typeof m.runMetadata.outputTokens === "number" ? `${formatMetricNumber(m.runMetadata.outputTokens)} output tokens` : null,
                            m.runMetadata.modelId ? `Model ${m.runMetadata.modelId}` : null,
                            `Completed ${formatCompletedAt(m.runMetadata.completedAt)}`,
                          ].filter(Boolean).join(" · ")}
                        >
                          {[
                            typeof m.runMetadata.outputTokens === "number" ? formatMetricNumber(m.runMetadata.outputTokens) : null,
                            m.runMetadata.modelId || null,
                            formatCompletedAt(m.runMetadata.completedAt),
                          ].filter(Boolean).join(" · ")}
                        </span>
                        <div className="inline-flex items-center gap-1">
                          <Button
                            type="button"
                            variant="ghost"
                            size="xs"
                            className={messageActionButtonClassName}
                            onClick={() => void copyRawMessage(m.content || "")}
                            title="Copy raw Markdown response"
                            aria-label="Copy raw Markdown response"
                          >
                            <Copy className="size-3" />
                            Copy
                          </Button>
                          {canForkCurrentChat ? (
                            <Button type="button" size="xs" variant="ghost" className={messageActionButtonClassName}
                              title="Fork chat from here" onClick={(event) => requestFork(m, event.currentTarget)}>
                              <GitFork className="size-3" /> Fork
                            </Button>
                          ) : null}
                        </div>
                      </div>
                    ) : null}
                    {m.role === "assistant" && m.suggestions?.length ? (
                      <div className="mt-3 flex flex-col items-start gap-1" aria-label="Suggested next steps">
                        {m.suggestions.map((suggestion) => (
                          <Button
                            key={`${suggestion.label}-${suggestion.prompt}`}
                            type="button"
                            size="xs"
                            variant="link"
                            className="h-auto min-w-0 justify-start gap-1.5 whitespace-normal text-left text-xs text-muted-foreground hover:text-foreground"
                            aria-label={`Use suggestion: ${suggestion.label}`}
                            title="Use suggestion"
                            disabled={busy}
                            onClick={(event) => {
                              const nextInput = event.ctrlKey || event.metaKey
                                ? input.trim()
                                  ? `${input.trim()}\n${suggestion.prompt}`
                                  : suggestion.prompt
                                : suggestion.prompt;
                              setInput(nextInput);
                              setComposerSyncNonce((current) => current + 1);
                              window.setTimeout(() => {
                                const editor = textareaRef.current;
                                if (!editor) return;
                                editor.focus();
                                const end = editor.value.length;
                                if (event.ctrlKey || event.metaKey) {
                                  editor.setSelectionRange(end, end);
                                  return;
                                }
                                editor.setSelectionRange(0, end);
                              }, 0);
                            }}
                          >
                            {replyModifierHeld ? <Plus className="size-3.5 shrink-0" /> : <Reply className="size-3.5 shrink-0" />}
                            <span>{suggestion.label}</span>
                          </Button>
                        ))}
                      </div>
                    ) : null}
                    {canRevert ? (
                    <div className={cn("mt-1.5 flex flex-wrap justify-end gap-1")}>
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        className={messageActionButtonClassName}
                        disabled={
                          reverting ||
                          Boolean(editingMessageId)
                        }
                        onClick={() => void retryMessage(m)}
                        title="Revert and resend this message"
                        aria-label="Revert and resend this message"
                      >
                        <RotateCcw className="size-3" />
                        Retry
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        className={messageActionButtonClassName}
                        disabled={reverting || Boolean(editingMessageId) || busy}
                        onClick={() => startEditing(m)}
                        title="Edit this message and resend"
                        aria-label="Edit this message and resend"
                      >
                        <Pencil className="size-3" />
                        Edit
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        className={messageActionButtonClassName}
                        onClick={() => void copyRawMessage(m.content || "")}
                        title="Copy raw message"
                        aria-label="Copy raw message"
                      >
                        <Copy className="size-3" />
                        Copy
                      </Button>
                      {canForkCurrentChat ? <Button type="button" size="xs" variant="ghost"
                        className={messageActionButtonClassName}
                        title="Fork chat from here" onClick={(event) => requestFork(m, event.currentTarget)}>
                        <GitFork className="size-3" /> Fork
                      </Button> : null}
                      {canRevert ? <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        className={messageActionButtonClassName}
                        disabled={
                          reverting ||
                          Boolean(editingMessageId) ||
                          !canRevert
                        }
                        onClick={() => setRevertTarget(m)}
                        title="Revert this message and everything after it"
                        aria-label="Revert this message and everything after it"
                      >
                        <CornerUpLeft className="size-3.5 shrink-0" />
                        Revert
                      </Button> : null}
                    </div>
                    ) : null}
                  </article>
                  );
                })}
                {activeChatIsRunning && providerWaitingChatId !== activeChatId && (!latestAssistantHasRunningTool || Boolean(latestAssistantPreparingTool)) ? (
                  <div
                    className="flex min-w-0 items-center gap-2 px-1 text-xs text-muted-foreground md:hidden"
                    role="status"
                    aria-label="Agent running"
                  >
                    <AgentActivity chatId={activeChatId} activityKey={`${activeChatId}:${latestAssistantMessage?.content.length}:${latestAssistantMessage?.thinking?.length}:${latestAssistantMessage?.parts?.length}`} label={liveStatus || undefined} tool={latestAssistantPreparingTool}/>
                  </div>
                ) : null}
                {pendingApproval ? (
                  <div className="mb-4">
                    <ApprovalPanel
                      approval={pendingApproval}
                      disabled={resolvingApproval}
                      onDecision={(decision) => void submitApprovalDecision(decision)}
                    />
                  </div>
                ) : null}
                {pendingQuestion ? (
                  <QuestionForm
                    key={pendingQuestion.questionId}
                    form={pendingQuestion} chatId={activeChatId ?? undefined} answers={questionAnswers}
                    custom={questionCustom} customActive={questionCustomActive}
                    disabled={answeringQuestion} error={questionError} fieldErrors={questionFieldErrors}
                    onAnswersChange={(next) => { setQuestionAnswers(next); setQuestionError(null); setQuestionFieldErrors({}); }}
                    onCustomChange={(next) => { setQuestionCustom(next); setQuestionError(null); setQuestionFieldErrors({}); }}
                    onCustomActiveChange={setQuestionCustomActive}
                    onSubmit={(result) => void submitQuestionAnswers(result)}
                    onCancel={() => void cancelPendingQuestion()}
                  />
                ) : null}
                <div ref={bottomRef} />
              </div>
            </div>

            {selectionAction && !composerFullscreen ? (
              <Button
                type="button"
                size="icon-sm"
                variant="secondary"
                aria-label="Reference selected text"
                title="Reference selected text"
                onClick={() => {
                  setReferenceText(selectionAction.text);
                  setSelectionAction(null);
                  window.getSelection()?.removeAllRanges();
                  textareaRef.current?.focus();
                }}
                style={{ position: "fixed", left: selectionAction.x, top: selectionAction.y, zIndex: 60 }}
                className="size-8 rounded-full border border-primary/30 bg-background shadow-lg"
              >
                <Reply className="size-3.5" />
              </Button>
            ) : null}
          </>
        )}
        {/* One composer instance: incoming messages must not remount the editor. */}
        {!notesOpen && !automationsOpen && !projectHomeId && !loadingChatId ? (
            <div
              key="chat-composer"
              ref={composerContainerRef}
              data-composer-fullscreen={composerFullscreen || undefined}
              className={cn(
                composerFullscreen
                  ? "absolute inset-0 z-30 flex min-h-0 flex-col bg-background px-2 pt-2 max-md:fixed max-md:z-40 sm:px-4"
                  : "pointer-events-none z-20 w-full",
                !composerFullscreen && (isEmpty ? "relative mx-auto max-w-2xl px-4" : "absolute inset-x-0 bottom-0 bg-gradient-to-t from-background via-background/95 to-transparent pt-5"),
                !composerFullscreen && composerFocused && "max-md:fixed max-md:inset-x-0 max-md:z-30",
              )}
              style={composerFocused ? { bottom: mobileKeyboardInset } : undefined}
            >
              <div className={cn("pointer-events-none", composerFullscreen ? "flex min-h-0 flex-1 flex-col" : !isEmpty && "pt-2 sm:pt-3")} style={{ paddingBottom: "max(0.25rem, env(safe-area-inset-bottom))" }}>
                <div className={cn("pointer-events-auto relative mx-auto w-full", composerFullscreen ? "flex min-h-0 flex-1 flex-col" : "max-w-2xl", !composerFullscreen && !isEmpty && "px-3 sm:px-6")}>
                  {!composerFullscreen && !isEmpty && (showScrollDown || hasCurrentAttention) ? (
                    <Button
                      type="button"
                      size="icon"
                      variant="secondary"
                      aria-label="Scroll to latest message"
                      title="Scroll to latest message"
                      onClick={scrollMessagesToBottom}
                      className="absolute bottom-full left-1/2 z-30 mb-2 size-9 -translate-x-1/2 rounded-full border border-border/60 bg-background/90 shadow-lg backdrop-blur"
                    >
                      <ArrowDown className="size-4" />
                      {hasCurrentAttention ? (
                        <span
                          aria-label="Attention required"
                          className="absolute -right-0.5 -top-0.5 size-2.5 rounded-full border-2 border-background bg-red-500"
                        />
                      ) : null}
                    </Button>
                  ) : null}
                  {activeChatIsRunning && providerWaitingChatId !== activeChatId && (!latestAssistantHasRunningTool || Boolean(latestAssistantPreparingTool)) ? (
                    <div
                      className="mb-2 hidden items-center justify-center gap-2 text-xs text-muted-foreground md:flex"
                      role="status"
                      aria-label="Agent running"
                    >
                      <AgentActivity chatId={activeChatId} activityKey={`${activeChatId}:${latestAssistantMessage?.content.length}:${latestAssistantMessage?.thinking?.length}:${latestAssistantMessage?.parts?.length}`} label={liveStatus || undefined} tool={latestAssistantPreparingTool}/>
                    </div>
                  ) : null}
                  {runningSubagents.length > 0 ? (
                    <div className="mb-2 overflow-hidden rounded-lg border border-border/60 bg-muted/20">
                      <button
                        type="button"
                        className="flex w-full items-center gap-2 px-3 py-2 text-left text-xs text-muted-foreground hover:bg-muted/45"
                        onClick={() => setSubagentsExpanded((value) => !value)}
                        aria-expanded={subagentsExpanded}
                      >
                        <Bot className="size-3.5 text-muted-foreground" />
                        <span className="font-medium text-foreground/80">
                          {runningSubagents.length} subagent{runningSubagents.length === 1 ? "" : "s"} running
                        </span>
                        <ChevronRight className={cn("ml-auto size-3.5 transition-transform", subagentsExpanded && "rotate-90")} />
                      </button>
                      {subagentsExpanded ? (
                        <div className="border-t border-border/50 px-2 py-1">
                          {runningSubagents.map((tool) => (
                            <div
                              key={tool.id}
                              className={cn(
                                "flex w-full min-w-0 items-center gap-1 rounded-lg px-2 py-1.5 text-left text-xs hover:bg-muted/40",
                                selectedSubagent?.id === tool.id && "bg-muted/60",
                              )}
                            >
                              <button
                                type="button"
                                className="flex min-w-0 flex-1 items-center gap-2 text-left"
                                onClick={() => setActiveSubagent(tool)}
                              >
                                <RunStatus status={childRunByChatId[tool.subagent?.chatId || ""] || tool.status} iconOnly className="text-xs text-muted-foreground" />
                                <span className="min-w-0 flex-1 truncate">{tool.subagent?.title || tool.subagent?.prompt || tool.name}</span>
                                {tool.subagent?.model ? <span className="max-w-28 shrink-0 truncate text-[10px] text-muted-foreground/70">{tool.subagent.model}</span> : null}
                              </button>
                              {tool.subagent?.chatId ? (
                                <Button
                                  type="button"
                                  size="icon-sm"
                                  variant="ghost"
                                  className="size-7 shrink-0 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                                  aria-label={`Stop subagent ${tool.subagent.title || tool.name}`}
                                  title="Stop subagent"
                                  disabled={cancellingSubagent}
                                  onClick={() => void cancelSubagent(tool)}
                                >
                                  <Square className="size-3.5" />
                                </Button>
                              ) : null}
                            </div>
                          ))}
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                  {composerEditedMessage ? <ComposerEditedFiles key={`${activeChatId}:${composerEditedMessage.id}`} files={composerEditedFiles} chatId={activeChatId || undefined} messageId={composerEditedMessage.id} tools={[...(composerEditedMessage.parts?.filter(part => part.type === "tool") || []) as ToolPart[], ...(composerEditedMessage.tools || [])]} /> : null}
                  {activeChatId ? <ProviderResetWaitBanner key={activeChatId} chatId={activeChatId}
                    refreshKey={`${providerWaitRevision}:${chats.find(chat => chat.id === activeChatId)?.runStatus || ""}`}
                    onWaitingChange={handleProviderWaitingChange}
                    onAction={() => { void refreshActiveChatFromServer(activeChatId); void loadChats(); }} /> : null}
                  {composer}
                </div>
              </div>
            </div>
        ) : null}
        </div>
        </>}
      </ChatFileDropZone>
      {settingsOpen && !isMobileSettings ? <SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen}>{settingsPanel}</SettingsDialog> : null}
      {goalCommandEditor ? <ChatGoalCommandDialog initialGoal={goalCommandEditor.initialGoal}
        onDismiss={() => dismissComposerGoal()}
        onApply={async goal => {
          const chatId = await saveComposerGoal(goal, goalCommandEditor.chatId, [...chatGoalReferences, ...referencesRef.current]);
          dismissComposerGoal(chatId);
          toast.success(goal ? "Chat goal saved" : "Chat goal cleared");
        }} /> : null}

      {!accountView && !notesOpen && !automationsOpen && workspaceMounted && workspaceFullscreen ? (
        <div className="fixed inset-0 z-40 bg-background/55" aria-hidden="true" />
      ) : null}
      {!accountView && !notesOpen && !automationsOpen && workspaceMounted ? (
        <aside data-onboarding-target="tools" data-workspace-document-find
          className={cn(
            "workspace-surface relative flex min-h-0 w-full shrink-0 flex-col overflow-hidden border-l border-border/55 bg-background",
            !workspaceFullscreen && "max-md:absolute max-md:inset-0 max-md:z-30 max-md:!w-full",
            !workspaceFullscreen && (workspaceTab === "browser" || workspaceTab === "desktops" || workspaceTab === "team" || workspaceTab === "memory" || workspaceTab === "notes") && "max-xl:absolute max-xl:inset-0 max-xl:z-40 max-xl:!w-full max-xl:border-l-0",
            workspaceFullscreen && "fixed inset-[1%] z-50 !w-auto rounded-lg border border-border/70 shadow-xl",
            workspaceOpen ? "workspace-panel-enter" : "workspace-panel-exit",
          )}
          style={workspaceFullscreen ? undefined : {
            width: `min(100%, ${displayedWorkspaceWidth}px)`,
          }}
        >
          {workspaceFullscreen ? null : (
            <WorkspaceResizeHandle
              width={workspaceWidth}
              onWidthChange={(width) => {
                const expandingPastFit = typeof window !== "undefined"
                  && desktopSidebarOpen
                  && workspaceOpen
                  && !workspaceFullscreen
                  && workspaceCrowdsSidebar(window.innerWidth, sidebarWidth, width);
                applyWorkspaceWidth(width, { unpinSidebar: expandingPastFit });
              }}
            />
          )}
          <div className="flex shrink-0 items-center gap-1 border-b border-border/30 px-2 py-1.5">
            <div className="flex min-w-0 flex-1 gap-1 overflow-x-auto">
              {workspaceCommandTabs.map(({ id: tab, label, icon: TabIcon }) => (
                <Button
                  key={tab}
                  type="button"
                  size="sm"
                  variant={workspaceTab === tab ? "secondary" : "ghost"}
                  onClick={() => openWorkspaceTab(tab, true)}
                  className={cn(
                    "h-8 min-w-8 shrink-0 rounded-md transition-[max-width,background-color,padding] duration-200 ease-out",
                    workspaceTab === tab ? "max-w-40 gap-1.5 px-2" : "w-8 max-w-8 gap-0 overflow-visible px-0",
                  )}
                  aria-label={label}
                >
                  <TabIcon className="size-4 shrink-0" aria-hidden="true" />
                  <span className={cn(
                    "overflow-hidden whitespace-nowrap text-xs transition-[max-width,opacity,transform] duration-300",
                    workspaceTab === tab
                      ? "max-w-[10rem] translate-x-0 opacity-100"
                      : "max-w-0 -translate-x-1 opacity-0",
                  )}>
                    {tab === "team" ? "Overview" : tab === "canvas" ? (activeWorkspace?.type === "canvas" ? activeWorkspace.name : "Canvas") : tab === "plan" ? (activeWorkspace?.type === "plan" ? activeWorkspace.name : "Plans") : label}
                  </span>
                </Button>
              ))}
            </div>
            {(workspaceTab === "canvas" || workspaceTab === "plan") && <Button
              type="button" size="icon-sm" variant="ghost" className="size-9 shrink-0"
              disabled={creatingWorkspace || incognito || loadingChatId !== null}
              aria-label={workspaceTab === "canvas" ? "Create canvas" : "Create plan"}
              title={workspaceTab === "canvas" ? "Create canvas" : "Create plan"}
              onClick={() => void createWorkspaceFromComposer(workspaceTab as "canvas" | "plan")}
            >{creatingWorkspace ? <LoaderCircle className="size-4 animate-spin" /> : <Plus className="size-4" />}</Button>}
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              className="hidden size-8 shrink-0 md:inline-flex"
              aria-label={workspaceFullscreen ? "Exit workspace fullscreen" : "Open workspace fullscreen"}
              title={workspaceFullscreen ? "Exit workspace fullscreen" : "Open workspace fullscreen"}
              onClick={() => setWorkspaceFullscreen((current) => !current)}
            >
              {workspaceFullscreen ? <Minimize2 className="size-4" /> : <Fullscreen className="size-4" />}
            </Button>
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              className="size-8 shrink-0"
              aria-label="Close workspace"
              title="Close workspace"
              onClick={() => {
                setWorkspaceFullscreen(false);
                setWorkspaceOpen(false);
              }}
            >
              <X className="size-4" />
            </Button>
          </div>
          <div className={cn("flex min-h-0 flex-1 flex-col gap-2 overflow-hidden", (workspaceTab === "team" || workspaceTab === "notes") ? "p-0" : "p-2.5", (workspaceTab === "browser" || workspaceTab === "desktops") && "max-sm:p-1.5")}>
            <WorkspaceNotesPanel key={activeChatId || "draft"} active={workspaceOpen && workspaceTab === "notes" && loadingChatId === null} projectId={activeChatId ? chats.find(chat => chat.id === activeChatId)?.projectId ?? null : draftProjectId ?? null} />
            {loadingChatId !== null && loadingChatId === activeChatId ? (
              <WorkspaceLoadingSkeleton />
            ) : workspaceTab === "notes" ? null : workspaceTab === "memory" ? (
              activeChatId ? <WorkspaceMemoryPanel key={activeChatId} chatId={activeChatId} label={isAgentChat ? "Agent Memory" : "Chat Memory"}/> : <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">Open a chat to view its memories.</div>
            ) : workspaceTab === "team" ? (
              isAgentChat && activeProjectId && activeChatId ? <ProjectTeamWorkspace key={activeProjectId} projectId={activeProjectId} chatId={activeChatId} onOpenChat={(chatId) => { void loadChat(chatId).then(() => { if (activeChatIdRef.current === chatId) { setWorkspaceTab("team"); setWorkspaceMounted(true); setWorkspaceOpen(true); } }); }} /> : <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">Open an agent chat to view its team.</div>
            ) : workspaceTab === "desktops" ? (
              <WorkspaceDesktopsPanel active={workspaceOpen && !accountView} agentClientId={desktopAgentClientId} agentActive={desktopAgentActive} activityTimestamp={desktopActivityTimestamp}
                onOpenDevices={() => { setSettingsTab("devices"); openAccountPage("settings"); }} />
            ) : workspaceTab === "browser" ? (
              <FileDropZone className="relative flex min-h-0 flex-1 flex-col gap-1.5" enabled={workspaceOpen && browserEnabled && Boolean(activeChatId) && !browserFileUploading}
                title="Drop files into the browser" detail="Files go to the upload area under your pointer."
                onFiles={(files, event) => void uploadFilesToBrowser(files, event)}>
                <input ref={browserFileInputRef} type="file" multiple className="hidden" aria-label="Upload files to browser" onChange={event => {
                  if (event.target.files?.length) void uploadFilesToBrowser(event.target.files);
                  event.target.value = "";
                }} />
                <div className="flex h-8 shrink-0 items-end gap-1 overflow-x-auto rounded-lg border border-border/50 bg-muted/15 px-1 pt-1 max-sm:h-7">
                  {browserTabs.map((tab) => (
                    <div key={tab.id} className={cn(
                      "group flex h-7 max-w-52 shrink-0 items-center rounded-t-lg border border-transparent text-xs transition-colors",
                      tab.id === activeBrowserTabId
                        ? "border-border/40 bg-background/95 text-foreground shadow-[0_-1px_10px_rgba(0,0,0,0.08)]"
                        : "text-muted-foreground hover:bg-background/45 hover:text-foreground",
                    )}>
                      <Button
                        type="button"
                        size="xs"
                        variant="ghost"
                        className="h-7 min-w-0 flex-1 justify-start gap-1.5 rounded-t-lg px-2 text-xs hover:bg-transparent"
                        title={tab.title}
                        onClick={() => {
                          browserInputDirtyRef.current = false;
                          setActiveBrowserTabId(tab.id);
                          setBrowserUrl(tab.url);
                          setBrowserInput(tab.url);
                          if (tab.url.trim()) beginBrowserLoading();
                          else {
                            browserLoadingRef.current = false;
                            setBrowserLoading(false);
                            clearBrowserFrame();
                          }
                          if (!sendBrowserStreamAction("select_tab", { tabId: tab.id })) {
                            void performBrowserAction("select_tab", { tabId: tab.id });
                          }
                        }}
                      >
                        <BrowserTabIcon tab={tab} />
                        <span className="min-w-0 truncate text-left">{tab.title || "New tab"}</span>
                      </Button>
                      <Button
                        type="button"
                        size="icon-xs"
                        variant="ghost"
                        className="mr-0.5 size-5 shrink-0 rounded-md opacity-55 hover:opacity-100"
                        aria-label={`Close ${tab.title || "browser tab"}`}
                        title="Close tab"
                        disabled={browserTabs.length <= 1}
                        onClick={() => closeBrowserTab(tab.id)}
                      >
                        <X className="size-3" />
                      </Button>
                    </div>
                  ))}
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost"
                    className="mb-0.5 size-6 shrink-0 rounded-md"
                    aria-label="New browser tab"
                    title="New tab"
                    onClick={() => openBrowserTab()}
                  >
                    <Plus className="size-3.5" />
                  </Button>
                </div>

                <form
                  className="flex h-10 shrink-0 items-center gap-1 rounded-lg border border-border/55 bg-background p-1 max-sm:h-9"
                  onSubmit={(event) => {
                    event.preventDefault();
                    navigateBrowser(browserInput);
                  }}
                >
                  <Button type="button" size="icon-xs" variant="ghost" className="size-7 shrink-0 rounded-lg" aria-label="Back" title="Back" onClick={() => void performBrowserAction("back")}>
                    <ArrowLeft className="size-3.5" />
                  </Button>
                  <Button type="button" size="icon-xs" variant="ghost" className="size-7 shrink-0 rounded-lg max-sm:hidden" aria-label="Forward" title="Forward" onClick={() => void performBrowserAction("forward")}>
                    <ArrowRight className="size-3.5" />
                  </Button>
                  <Button type="button" size="icon-xs" variant="ghost" className="size-7 shrink-0 rounded-lg" aria-label="Reload" title="Reload" onClick={() => void performBrowserAction("reload")}>
                    <RotateCcw className="size-3.5" />
                  </Button>
                  <Button
                    type="button"
                    size="icon-xs"
                    variant={browserKeyboardOpen ? "secondary" : "ghost"}
                    className="hidden size-7 shrink-0 rounded-lg max-sm:inline-flex"
                    aria-label={browserKeyboardOpen ? "Hide keyboard" : "Show keyboard"}
                    aria-pressed={browserKeyboardOpen}
                    title={browserKeyboardOpen ? "Hide keyboard" : "Show keyboard"}
                    onPointerDown={(event) => event.preventDefault()}
                    onClick={toggleBrowserKeyboard}
                  >
                    <Keyboard className="size-3.5" />
                  </Button>
                  <textarea
                    ref={browserKeyboardInputRef}
                    aria-label="Type into browser page"
                    autoCapitalize="off"
                    autoCorrect="off"
                    enterKeyHint="done"
                    rows={1}
                    tabIndex={-1}
                    className="pointer-events-none fixed left-1/2 top-1/2 h-px w-px resize-none overflow-hidden border-0 p-0 opacity-0"
                    onFocus={() => setBrowserKeyboardOpen(true)}
                    onBlur={() => setBrowserKeyboardOpen(false)}
                    onChange={typeBrowserText}
                    onKeyDown={pressBrowserKey}
                  />
                  <Popover>
                    <PopoverTrigger asChild>
                      <Button type="button" size="icon-xs" variant="ghost" className="size-7 shrink-0 rounded-lg" aria-label="Browser settings" title="Browser settings">
                        <Settings2 className="size-3.5" />
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent align="start" className="w-80">
                      <PopoverHeader>
                        <PopoverTitle>Browser settings</PopoverTitle>
                      </PopoverHeader>
                      <BrowserSettingsControls
                        compact
                        browserEnabled={browserEnabled}
                        browserRealtime={browserRealtime}
                        browserFps={browserFps}
                        browserViewportWidth={browserDefaultViewport.width}
                        browserViewportHeight={browserDefaultViewport.height}
                        onChange={updateBrowserSettings}
                      />
                    </PopoverContent>
                  </Popover>
                  <div className="flex min-w-0 flex-1 items-center gap-1.5 rounded-lg border border-border/30 bg-muted/35 px-2 focus-within:border-border/60 focus-within:bg-muted/45">
                    {browserUrl.startsWith("https://") ? <LockKeyhole className="size-3 shrink-0 text-muted-foreground/75" /> : <Globe2 className="size-3 shrink-0 text-muted-foreground/75" />}
                    <Input
                      value={browserInput}
                      onChange={(event) => { browserInputDirtyRef.current = true; setBrowserInput(event.target.value); }}
                      placeholder="Search or enter address"
                      className="h-7 min-w-0 flex-1 border-0 bg-transparent px-0 text-xs shadow-none focus-visible:ring-0"
                    />
                    {browserLoading ? <LoaderCircle className="size-3.5 shrink-0 animate-spin text-muted-foreground" /> : null}
                  </div>
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost"
                    className="size-7 shrink-0 rounded-lg max-sm:hidden"
                    disabled={!browserUrl.trim() && !browserInput.trim()}
                    aria-label="Open in system browser"
                    title="Open in system browser"
                    onClick={openBrowserUrlInNewTab}
                  >
                    <ExternalLink className="size-3.5" />
                  </Button>
                  <Button type="button" size="icon-xs" variant="ghost" className="size-7 shrink-0 rounded-lg" aria-label="Upload files to browser page" title="Upload files to browser page"
                    disabled={!activeChatId || !browserEnabled || browserFileUploading} onClick={() => browserFileInputRef.current?.click()}>
                    {browserFileUploading ? <LoaderCircle className="size-3.5 animate-spin" /> : <Upload className="size-3.5" />}
                  </Button>
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button type="button" size="icon-xs" variant="ghost" className="size-7 shrink-0 rounded-lg" aria-label="Browser options" title="Browser options">
                        <MoreHorizontal className="size-3.5" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-72">
                                            <DropdownMenuLabel>Panel width</DropdownMenuLabel>
                      <div className="flex items-center gap-1 px-1.5 pb-2">
                      <Input value={workspaceWidthInput} onChange={(event) => setWorkspaceWidthInput(event.target.value)} onBlur={() => applyWorkspaceWidth(Number(workspaceWidthInput) || workspaceWidth)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); applyWorkspaceWidth(Number(workspaceWidthInput) || workspaceWidth); } }} aria-label="Workspace panel width" className="h-7 w-full px-2 text-[11px]" inputMode="numeric" />
                      <span className="text-xs text-muted-foreground">px</span>
                      <Button type="button" size="xs" variant="secondary" className="h-7" onClick={() => applyWorkspaceWidth(Number(workspaceWidthInput) || workspaceWidth)}>Set</Button>
                      </div>
<DropdownMenuLabel>Viewport</DropdownMenuLabel>
                      <div className="flex items-center gap-1 px-1.5 pb-2">
                        <Input value={browserWidthInput} onChange={(event) => setBrowserWidthInput(event.target.value)} aria-label="Browser width" className="h-7 w-full px-2 text-[11px]" inputMode="numeric" />
                        <span className="text-xs text-muted-foreground">×</span>
                        <Input value={browserHeightInput} onChange={(event) => setBrowserHeightInput(event.target.value)} aria-label="Browser height" className="h-7 w-full px-2 text-[11px]" inputMode="numeric" />
                        <Button type="button" size="xs" variant="secondary" className="h-7" onClick={resizeBrowser}>Set</Button>
                      </div>
                      {browserHistory.length ? (
                        <>
                          <DropdownMenuLabel className="pt-1">Recent</DropdownMenuLabel>
                          {browserHistory.slice(0, 6).map((entry) => (
                            <DropdownMenuItem
                              key={entry.id}
                              className="min-w-0 gap-2"
                              title={entry.url}
                              onSelect={() => {
                                browserInputDirtyRef.current = false;
                                setBrowserInput(entry.url);
                                navigateBrowser(entry.url);
                              }}
                            >
                              <span className="w-9 shrink-0 text-[10px] tabular-nums text-muted-foreground">
                                {new Date(entry.ts).toLocaleTimeString("en", { hour: "2-digit", minute: "2-digit" })}
                              </span>
                              <span className="min-w-0 flex-1 truncate text-xs">{entry.title || entry.url}</span>
                            </DropdownMenuItem>
                          ))}
                        </>
                      ) : null}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </form>

                <div
                  ref={browserViewportRef}
                  tabIndex={0}
                  role="application"
                  aria-label="Embedded browser viewport. Click the page, then type or use keyboard shortcuts."
                  data-browser-viewport
                  data-browser-phase={browserPhase}
                  className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-xl border border-border/45 bg-[#090a0b] p-1.5 outline-none shadow-inner focus-visible:ring-2 focus-visible:ring-primary/45"
                  onKeyDown={pressBrowserKey}
                  onWheel={(event) => {
                    event.preventDefault();
                    if (!sendBrowserStreamAction("scroll", { deltaY: event.deltaY })) void performBrowserAction("scroll", { deltaY: event.deltaY });
                  }}
                >
                  <div
                    className="relative shrink-0 overflow-hidden rounded-[10px] bg-white shadow-[0_16px_48px_rgba(0,0,0,0.34)] ring-1 ring-white/10"
                    style={browserFrameSize.width > 0 && browserFrameSize.height > 0
                      ? { width: `${browserFrameSize.width}px`, height: `${browserFrameSize.height}px` }
                      : { width: "100%", aspectRatio: `${browserViewport.width} / ${browserViewport.height}` }}
                  >
                    {/* The browser stream mutates src with short-lived blob URLs frame by frame. */}
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      ref={browserScreenshotRef}
                      onLoad={(event) => {
                        if (event.currentTarget.getAttribute("src") && event.currentTarget.naturalWidth > 0) {
                          browserFrameUpdatedAtRef.current = Date.now();
                        }
                      }}
                      alt="Server browser page"
                      draggable={false}
                      className={cn(
                        "metis-browser-page-surface absolute inset-0 h-full w-full object-fill cursor-default",
                        showBrowserFrame ? "block" : "hidden",
                      )}
                      onPointerDown={beginBrowserPointer}
                      onPointerMove={moveBrowserPointer}
                      onPointerUp={endBrowserPointer}
                      onPointerCancel={() => { browserPointerGestureRef.current = null; }}
                    />
                    <BrowserAgentPointer ref={browserAgentPointerRef} />
                    {browserPhase === "loading" ? <BrowserPageSkeleton /> : null}
                    {browserPhase === "empty" ? <BrowserPageEmpty
                      protectedEnded={browserSessionStatus === "protected-ended"}
                      reopen={browserSessionStatus === "inactive" && /^https?:\/\//i.test(browserUrl) ? () => navigateBrowser(browserUrl) : undefined}
                    /> : null}
                  </div>
                  <BrowserFrameIndicator updatedAtRef={browserFrameUpdatedAtRef} />
                </div>
                {browserError ? (
                  browserNeedsInstall ? (
                    <div className="shrink-0 rounded-lg border border-amber-500/25 bg-amber-500/[0.07] px-3 py-2.5 text-xs text-foreground">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="font-medium">Browser engine isn’t installed</p>
                          <p className="mt-0.5 text-muted-foreground">Metis needs Chromium for the embedded browser.</p>
                        </div>
                        <Button type="button" size="sm" variant="secondary" className="h-7 shrink-0 gap-1.5" onClick={() => void installBrowser()} disabled={browserInstalling}>
                          {browserInstalling ? <LoaderCircle className="size-3.5 animate-spin" /> : <Download className="size-3.5" />}
                          {browserInstalling ? "Installing…" : "Install browser"}
                        </Button>
                      </div>
                      <p className="mt-2 border-t border-amber-500/15 pt-2 font-mono text-[10px] text-muted-foreground">pnpm exec playwright install chromium</p>
                    </div>
                  ) : (
                    <div className="shrink-0 rounded-lg border border-destructive/30 bg-destructive/10 px-2.5 py-1.5 text-xs text-destructive">{browserError}</div>
                  )
                ) : null}
              </FileDropZone>
            ) : workspaceTab === "monitor" ? (
              <div className="min-h-0 flex-1 overflow-y-auto pr-1"><ServerMonitor /></div>
            ) : workspaceTab === "terminal" ? (
              <>
                <div className="flex shrink-0 items-center gap-1 overflow-x-auto">
                  {terminalTabs.map((tab) => (
                    <div key={tab.id} className="flex shrink-0 items-center">
                      <Button
                        type="button"
                        size="xs"
                        variant={tab.id === activeTerminalTabId ? "secondary" : "ghost"}
                        className="h-7 max-w-36 truncate rounded-r-none text-xs"
                        onClick={() => selectTerminalTab(tab)}
                      >
                        {tab.title}
                      </Button>
                      <Button
                        type="button"
                        size="icon-xs"
                        variant={tab.id === activeTerminalTabId ? "secondary" : "ghost"}
                        className="size-7 rounded-l-none"
                        disabled={terminalTabs.length <= 1}
                        aria-label={`Close ${tab.title}`}
                        onClick={() => closeTerminalTab(tab.id)}
                      >
                        <X className="size-3" />
                      </Button>
                    </div>
                  ))}
                  <Button type="button" size="icon-xs" variant="ghost" className="size-7 shrink-0" aria-label="New terminal tab" onClick={openTerminalTab}>
                    <Plus className="size-3.5" />
                  </Button>
                </div>
                {(() => {
                  const activeTab = terminalTabs.find((tab) => tab.id === activeTerminalTabId) || terminalTabs[0];
                  if (!activeTab) return null;
                  return (
                    <RemoteTerminal
                      key={activeTab.id}
                      cwd={activeTab.cwd}
                      sessionId={activeTab.sessionId}
                      onSessionIdChange={(sessionId) => {
                        setTerminalTabs((current) => current.map((tab) => tab.id === activeTab.id ? { ...tab, sessionId } : tab));
                      }}
                    />
                  );
                })()}
              </>
            ) : workspaceTab === "files" ? (
              <RemoteFileEditor cwd={remoteFileCwd} onCwdChange={setRemoteFileCwd} fileRequest={workspaceFileRequest} onOpenPathChange={setWorkspaceOpenFile} />
            ) : !activeWorkspace ? (
              <div className="flex min-h-0 flex-1 items-center justify-center px-6 text-center">
                <div className="max-w-64 space-y-1.5">
                  <p className="text-sm font-medium text-foreground/80">
                    {workspaceTab === "plan" ? "No plans yet" : workspaceTab === "canvas" ? "No canvas yet" : "Nothing selected"}
                  </p>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {workspaceTab === "plan"
                      ? "Create a plan with + or open a text file here."
                      : workspaceTab === "canvas"
                        ? "Create a canvas with + or open a text file here."
                        : "Choose another workspace tab."}
                  </p>
                </div>
              </div>
            ) : activeWorkspace.type === "plan" ? (
              <>
                <div className="flex flex-wrap items-center justify-end gap-1">
                  <Button
                    type="button"
                    size="xs"
                    className="ml-auto"
                    disabled={busy || reverting}
                    onClick={() => buildPlan({
                      title: activeWorkspace.name,
                      content: activeWorkspace.content,
                      workspaceLink: `workspace://plan/${activeWorkspace.id}`,
                    })}
                  >
                    {busy || reverting ? "Agent running…" : "Build"}
                  </Button>
                  {planLooksParallelizable(activeWorkspace.content) ? (
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      disabled={busy || reverting}
                      title="Split independent work across parallel subagents"
                      onClick={() => buildPlan({
                        title: activeWorkspace.name,
                        content: activeWorkspace.content,
                        workspaceLink: `workspace://plan/${activeWorkspace.id}`,
                      }, { multiAgent: true })}
                    >
                      {busy || reverting ? "Agent running…" : "Build in parallel"}
                    </Button>
                  ) : null}
                </div>
                {runningSubagents.length > 0 ? (
                  <section className="shrink-0 rounded-lg border border-border/60 bg-muted/20">
                    <div className="flex items-center gap-2 px-2.5 py-2 text-xs">
                      <Bot className="size-3.5 text-muted-foreground" />
                      <span className="font-medium text-foreground/80">Subagents</span>
                      <span className="text-muted-foreground/70">
                        {runningSubagents.length} running
                      </span>
                    </div>
                    <div className="border-t border-border/50 px-2 py-1">
                      {runningSubagents.map((tool) => (
                        <div
                          key={tool.id}
                          className={cn(
                            "flex w-full min-w-0 items-center gap-1 rounded-lg px-2 py-1.5 text-left text-xs hover:bg-muted/40",
                            selectedSubagent?.id === tool.id && "bg-muted/60",
                          )}
                        >
                          <button
                            type="button"
                            className="flex min-w-0 flex-1 items-center gap-2 text-left"
                            onClick={() => setActiveSubagent(tool)}
                          >
                            <RunStatus status={childRunByChatId[tool.subagent?.chatId || ""] || tool.status} iconOnly className="text-xs text-muted-foreground" />
                            <span className="min-w-0 flex-1 truncate">
                              {tool.subagent?.title || tool.subagent?.prompt || tool.name}
                            </span>
                            {tool.subagent?.model ? (
                              <span className="max-w-28 shrink-0 truncate text-[10px] text-muted-foreground/70">
                                {tool.subagent.model}
                              </span>
                            ) : null}
                          </button>
                          {tool.subagent?.chatId ? (
                            <Button
                              type="button"
                              size="icon-sm"
                              variant="ghost"
                              className="size-7 shrink-0 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                              aria-label={`Stop subagent ${tool.subagent.title || tool.name}`}
                              title="Stop subagent"
                              disabled={cancellingSubagent}
                              onClick={() => void cancelSubagent(tool)}
                            >
                              <Square className="size-3.5" />
                            </Button>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  </section>
                ) : null}
                <div className="flex min-h-0 flex-1 flex-col gap-2">
                  <div className="flex items-center gap-1">
                    <Input
                      value={activeWorkspace.name}
                      onChange={(event) => {
                        const name = event.target.value.slice(0, 200);
                        updateWorkspaceDraft(activeWorkspace.id, { name });
                      }}
                      spellCheck={workspaceSpellcheck!=="off"} lang={workspaceSpellcheck!=="auto"&&workspaceSpellcheck!=="off"?workspaceSpellcheck:undefined}
                      aria-label="Plan title"
                      placeholder="Plan title"
                      className="h-9 min-w-0 flex-1 border-transparent bg-transparent px-1 text-base font-semibold tracking-tight shadow-none hover:bg-muted/25 focus-visible:border-border/40 focus-visible:bg-muted/20"
                    />
                    <WorkspaceExportMenu chatId={activeChatId!} workspace={activeWorkspace} />
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      className="size-8 shrink-0"
                      aria-label="Copy raw plan content"
                      title="Copy raw plan content"
                      onClick={() => void copyWorkspaceRaw(activeWorkspace)}
                    >
                      <Copy className="size-3.5" />
                    </Button>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          type="button"
                          size="icon-sm"
                          variant="ghost"
                          className="size-8 shrink-0"
                          aria-label="Choose plan"
                          title="Choose plan"
                        >
                          <ChevronDown className="size-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-64">
                        {workspaces
                          .filter((item) => item.type === "plan")
                          .map((plan) => (
                            <DropdownMenuItem
                              key={plan.id}
                              onClick={() => {
                                setActiveWorkspaceId(plan.id);
                                setWorkspaceTab("plan");
                              }}
                            >
                              <span className="min-w-0 truncate">{plan.name}</span>
                            </DropdownMenuItem>
                          ))}
                      </DropdownMenuContent>
                    </DropdownMenu>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button type="button" size="icon-sm" variant="ghost" className="size-8 shrink-0" aria-label="Plan actions">
                          <MoreHorizontal className="size-3.5" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <NotesSpellcheckMenu value={workspaceSpellcheck} onChange={setWorkspaceSpellcheck}/>
                        <DocumentConvertItems kind={activeWorkspace.type} onChoose={target=>chooseWorkspaceConversion(activeWorkspace,target)}/>
                        <DropdownMenuSeparator/>
                        <DropdownMenuItem onClick={() => focusWorkspaceTitle(activeWorkspace)}>Rename</DropdownMenuItem>
                        <DropdownMenuItem onClick={() => duplicateWorkspace(activeWorkspace)}>Duplicate</DropdownMenuItem>
                        <DropdownMenuItem variant="destructive" onClick={() => deleteWorkspace(activeWorkspace)}>Delete</DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                  <EditableMarkdown
                    key={activeWorkspace.id}
                    spellcheckChoice={workspaceSpellcheck}
                    workspace={{ id: activeWorkspace.id, chatId: activeChatId!, type: activeWorkspace.type, idempotencyKey: activeWorkspace.idempotencyKey }}
                    value={activeWorkspace.content}
                    interactiveTasks
                    maxLength={workspaceContentMaxLength(activeWorkspace)}
                    onChange={(content) => updateWorkspaceDraft(activeWorkspace.id, { content })}
                    aria-label="Plan content"
                    placeholder="Write the plan…"
                    className="rounded-xl border border-border/40 bg-card/35 px-4 py-4 text-sm leading-6 shadow-inner shadow-black/[0.025] focus-visible:bg-card/50"
                  />
                </div>
              </>
            ) : (
              <>
                <div className="flex min-h-0 flex-1 flex-col gap-2">
                  <div className="flex items-center gap-1">
                    <Input
                      value={activeWorkspace.name}
                      onChange={(event) => {
                        const name = event.target.value.slice(0, 200);
                        updateWorkspaceDraft(activeWorkspace.id, { name });
                      }}
                      spellCheck={workspaceSpellcheck!=="off"} lang={workspaceSpellcheck!=="auto"&&workspaceSpellcheck!=="off"?workspaceSpellcheck:undefined}
                      aria-label="Canvas title"
                      placeholder="Canvas title"
                      className="h-9 min-w-0 flex-1 border-transparent bg-transparent px-1 text-base font-semibold tracking-tight shadow-none hover:bg-muted/25 focus-visible:border-border/40 focus-visible:bg-muted/20"
                    />
                    <WorkspaceExportMenu chatId={activeChatId!} workspace={activeWorkspace} />
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="ghost"
                      className="size-8 shrink-0"
                      aria-label="Copy raw canvas content"
                      title="Copy raw canvas content"
                      onClick={() => void copyWorkspaceRaw(activeWorkspace)}
                    >
                      <Copy className="size-3.5" />
                    </Button>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          type="button"
                          size="icon-sm"
                          variant="ghost"
                          className="size-8 shrink-0"
                          aria-label="Choose canvas"
                          title="Choose canvas"
                        >
                          <ChevronDown className="size-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-64">
                        {workspaces
                          .filter((item) => item.type === "canvas")
                          .map((canvas) => (
                            <DropdownMenuItem
                              key={canvas.id}
                              onClick={() => {
                                setActiveWorkspaceId(canvas.id);
                                setWorkspaceTab("canvas");
                              }}
                            >
                              <span className="min-w-0 truncate">{canvas.name}</span>
                            </DropdownMenuItem>
                          ))}
                      </DropdownMenuContent>
                    </DropdownMenu>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button type="button" size="icon-sm" variant="ghost" className="size-8 shrink-0" aria-label="Canvas actions">
                          <MoreHorizontal className="size-3.5" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <NotesSpellcheckMenu value={workspaceSpellcheck} onChange={setWorkspaceSpellcheck}/>
                        <DocumentConvertItems kind={activeWorkspace.type} onChoose={target=>chooseWorkspaceConversion(activeWorkspace,target)}/>
                        <DropdownMenuSeparator/>
                        <DropdownMenuItem onClick={() => focusWorkspaceTitle(activeWorkspace)}>Rename</DropdownMenuItem>
                        <DropdownMenuItem onClick={() => duplicateWorkspace(activeWorkspace)}>Duplicate</DropdownMenuItem>
                        <DropdownMenuItem variant="destructive" onClick={() => deleteWorkspace(activeWorkspace)}>Delete</DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                  <EditableMarkdown
                    key={activeWorkspace.id}
                    spellcheckChoice={workspaceSpellcheck}
                    workspace={{ id: activeWorkspace.id, chatId: activeChatId!, type: activeWorkspace.type, idempotencyKey: activeWorkspace.idempotencyKey }}
                    value={activeWorkspace.content}
                    interactiveTasks
                    maxLength={workspaceContentMaxLength(activeWorkspace)}
                    onChange={(content) => updateWorkspaceDraft(activeWorkspace.id, { content })}
                    aria-label="Canvas content"
                    placeholder="Write notes, requirements, or a working draft…"
                    className="rounded-xl border border-border/40 bg-card/35 px-4 py-4 text-sm leading-6 shadow-inner shadow-black/[0.025] focus-visible:bg-card/50"
                  />
                </div>
              </>
            )}
          </div>
        </aside>
      ) : null}

      <Dialog
        open={chatLogsOpen}
        onOpenChange={(open) => {
          setChatLogsOpen(open);
          if (!open) setChatLogsChatId(null);
        }}
      >
        <DialogContent className="flex h-[min(52rem,calc(100dvh-1rem))] max-w-6xl flex-col gap-0 overflow-hidden p-0">
          <DialogHeader className="shrink-0 border-b border-border px-6 py-5 pr-14">
            <DialogTitle>Chat logs</DialogTitle>
            <p className="text-xs text-muted-foreground">
              Prompts, responses, tool calls, workspaces, statuses, and errors
              {chatLogsChatId ? ` · ${chatLogsChatId}` : ""}
            </p>
          </DialogHeader>
          <div className="flex shrink-0 gap-1 overflow-x-auto border-b border-border bg-muted/20 px-4 py-3">
            {(["all", "prompt", "response", "stream", "tool", "workspace", "status", "error", "system"] as const).map((category) => (
              <Button
                key={category}
                type="button"
                size="sm"
                variant={chatLogsCategory === category ? "default" : "ghost"}
                className="h-8 shrink-0 rounded-full px-3 text-xs capitalize"
                onClick={() => setChatLogsCategory(category)}
              >
                {category === "all" ? "All" : `${category}s`}
              </Button>
            ))}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-4">
            {chatLogsLoading ? (
              <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                Loading logs…
              </div>
            ) : chatLogs.length === 0 ? (
              <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                No logs recorded for this chat.
              </div>
            ) : (
              <div className="space-y-2">
                {[...chatLogs]
                  .reverse()
                  .filter((entry) => chatLogsCategory === "all" || entry.category === chatLogsCategory)
                  .map((entry) => (
                    <article key={entry.id} className="rounded-lg border border-border/60 bg-card/40 p-3">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] uppercase tracking-wide text-muted-foreground">
                        <span className="font-semibold text-foreground">{entry.category}</span>
                        <span>{entry.title}</span>
                        <span>{formatCompletedAt(entry.timestamp)}</span>
                        {entry.jobId ? <span className="font-mono">{entry.jobId}</span> : null}
                      </div>
                      <pre className="mt-2 whitespace-pre-wrap break-words font-mono text-xs leading-5 text-foreground/90">
                        {entry.content || "—"}
                      </pre>
                      {entry.metadata !== undefined ? (
                        <details className="mt-2">
                          <summary className="cursor-pointer text-[10px] text-muted-foreground">
                            Raw metadata
                          </summary>
                          <pre className="mt-2 max-h-64 overflow-auto rounded bg-muted/30 p-2 font-mono text-[10px] leading-4 text-muted-foreground">
                            {JSON.stringify(entry.metadata, null, 2)}
                          </pre>
                        </details>
                      ) : null}
                    </article>
                  ))}
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>

      <ProviderSetupDialog
        open={providerSetupOpen}
        onOpenChange={setProviderSetupOpen}
        onConnected={() => {
          setProviderSetupOpen(false);
          void refreshStatus();
          void loadModels();
        }}
        onSkip={() => {
          setProviderSetupOpen(false);
        }}
        onStartChat={() => {
          setProviderSetupOpen(false);
          openDraft();
          window.requestAnimationFrame(() => textareaRef.current?.focus());
        }}
      />

      <Dialog open={shareOpen} onOpenChange={setShareOpen}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Share2 className="size-4 text-primary" />
              Share chat
            </DialogTitle>
          </DialogHeader>
          {shareData ? <div className="grid grid-cols-2 rounded-lg bg-muted/60 p-1">
            {([
              ["link", "Link"],
              ["content", "Shared content"],
            ] as const).map(([value, label]) => (
              <button
                key={value}
                type="button"
                className={cn(
                  "rounded-md px-3 py-1.5 text-sm transition-colors",
                  sharePanelTab === value ? "bg-background font-medium shadow-sm" : "text-muted-foreground hover:text-foreground",
                )}
                onClick={() => setSharePanelTab(value)}
              >
                {label}
              </button>
            ))}
          </div> : null}
          {shareData ? (
            <div className="space-y-4">
              {sharePanelTab === "content" ? (
                <div className="space-y-2">
                  <p className="text-xs text-muted-foreground">User and agent messages are always shared. Choose which additional features visitors can see.</p>
                  {SHARE_CONTENT_OPTIONS.map(([key, title, description]) => {
                    const enabled = shareData.content?.[key] ?? (key === "attachments");
                    return (
                      <button
                        key={key}
                        type="button"
                        disabled={shareBusy}
                        onClick={() => toggleShareContent(key)}
                        className="flex w-full items-center justify-between gap-3 rounded-lg border border-border/60 p-3 text-left transition-colors hover:bg-muted/50 disabled:opacity-60"
                      >
                        <span>
                          <span className="block text-sm font-medium">{title}</span>
                          <span className="mt-0.5 block text-xs text-muted-foreground">{description}</span>
                        </span>
                        <span className={cn("relative h-5 w-9 shrink-0 rounded-full transition-colors", enabled ? "bg-primary" : "bg-muted-foreground/30")}>
                          <span className={cn("absolute top-0.5 size-4 rounded-full bg-background transition-transform", enabled ? "translate-x-4" : "translate-x-0.5")} />
                        </span>
                      </button>
                    );
                  })}
                  {shareData.noteArtifacts ? (
                    <section aria-label="Notes in this share" className="space-y-2 border-t border-border/60 pt-3">
                      <h3 className="text-sm font-medium">Shared notes</h3>
                      <p className="text-xs text-muted-foreground">Choose pinned personal notes to share as text. Edits stay private until you share the new version. Use Remove to stop sharing a note. Files and subpages are never included.</p>
                      {shareData.noteArtifacts.length === 0
                        ? <p className="text-xs text-muted-foreground">Pin a personal text note to this chat to choose it here.</p>
                        : shareData.noteArtifacts.map(note => (
                          <div key={note.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/60 p-3">
                            <div className="min-w-0">
                              <p className="break-words text-sm font-medium">{note.title}</p>
                              <p className="text-xs text-muted-foreground">{note.state === "shared" ? "Included when the link is active" : note.state === "changed" ? "Hidden after a change" : note.state === "unavailable" ? "Unavailable and not visible to visitors" : "Not shared"}</p>
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                              {(note.state === "not-shared" || note.state === "changed") && (
                                <Button type="button" variant="outline" size="sm" disabled={shareBusy}
                                  aria-label={note.state === "changed" ? "Share current version of " + note.title : "Share " + note.title}
                                  onClick={() => void updateShare({ noteArtifact: { shareId: shareData.id, id: note.id, publish: true, expectedRevision: note.revision } })}>
                                  {note.state === "changed" ? "Share current version" : "Share note"}
                                </Button>
                              )}
                              {note.state !== "not-shared" && (
                                <Button type="button" variant="outline" size="sm" disabled={shareBusy} aria-label={"Remove " + note.title + " from share"}
                                  onClick={() => void updateShare({ noteArtifact: { shareId: shareData.id, id: note.id, publish: false } })}>Remove</Button>
                              )}
                            </div>
                          </div>
                        ))}
                    </section>
                  ) : null}
                </div>
              ) : (
                <ShareLinkControls
                  url={chatShareUrl(publicBaseUrl, shareData.id)}
                  active={shareData.active}
                  passwordProtected={shareData.passwordProtected}
                  busy={shareBusy}
                  onUpdate={updateShare}
                />
              )}
            </div>
          ) : shareBusy ? (
            <p role="status" className="flex items-center gap-2 py-5 text-sm text-muted-foreground"><LoaderCircle className="size-4 animate-spin" />Loading sharing settings…</p>
          ) : !shareError && shareDraft && shareDraft.chatId === activeChatId ? (
            <div className="space-y-4">
              <p className="text-sm text-muted-foreground">Anyone with the link can see the messages and the checked items. Nothing is shared until you create the link.</p>
              <fieldset className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <legend className="mb-2 text-sm font-medium">Include in this link</legend>
                {SHARE_CONTENT_OPTIONS.map(([key, title]) => (
                  <label key={key} className="flex min-h-9 items-center gap-2 rounded-md border border-border/60 px-2.5 text-sm">
                    <input type="checkbox" checked={shareDraft.content[key]} onChange={event => {
                      const checked = event.target.checked;
                      setShareDraft(current => current && { ...current, content: { ...current.content, [key]: checked } });
                    }} />
                    <span>{title}</span>
                  </label>
                ))}
              </fieldset>
              {shareDraft.notes.length > 0 ? (
                <fieldset className="space-y-2">
                  <legend className="mb-2 text-sm font-medium">Pinned notes</legend>
                  <p className="text-xs text-muted-foreground">Shares the listed versions as text only. Later edits, files and subpages stay private.</p>
                  {shareDraft.notes.map(note => (
                    <label key={note.id} className="flex min-h-9 items-center gap-2 rounded-md border border-border/60 px-2.5 text-sm">
                      <input type="checkbox" checked={!excludedDraftNotes.includes(note.id)} onChange={event => {
                        const checked = event.target.checked;
                        setExcludedDraftNotes(current => checked ? current.filter(id => id !== note.id) : [...current, note.id]);
                      }} />
                      <span className="min-w-0 break-words">{note.title}</span>
                    </label>
                  ))}
                </fieldset>
              ) : null}
              {publicBaseUrl.state !== "configured" ? <PublicShareUrlHint /> : null}
              <Button className="w-full" onClick={() => {
                if (shareDraft.chatId !== activeChatIdRef.current) return;
                void updateShare({
                  active: true,
                  content: shareDraft.content,
                  initialNotes: shareDraft.notes.filter(note => !excludedDraftNotes.includes(note.id)).map(({ id, revision }) => ({ id, revision })),
                });
              }}>Create share link</Button>
            </div>
          ) : null}
          {shareError ? <div role="alert" className="space-y-2 text-sm text-destructive"><p>{shareError}</p>{!shareData ? <Button variant="outline" size="sm" disabled={shareBusy} onClick={() => void openShareDialog()}>Retry</Button> : null}</div> : null}
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(activeDiff)} onOpenChange={(open) => !open && setActiveDiff(null)}>
        <DialogContent className="h-[100dvh] max-h-none w-screen min-w-0 max-w-none overflow-x-hidden rounded-none p-4 sm:h-auto sm:max-h-[90vh] sm:max-w-3xl sm:rounded-xl sm:p-6">
          <DialogHeader>
            <DialogTitle>File diff</DialogTitle>
          </DialogHeader>
          {activeDiff ? <DiffViewer active={activeDiff} /> : null}
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(activeRawTool)} onOpenChange={(open) => !open && setActiveRawTool(null)}>
        <DialogContent className="max-h-[90vh] max-w-3xl">
          <DialogHeader>
            <DialogTitle>Raw tool information</DialogTitle>
          </DialogHeader>
          {activeRawTool ? (
            <pre className="max-h-[70vh] overflow-auto rounded-lg bg-muted/30 p-3 font-mono text-xs leading-5">
              {JSON.stringify(activeRawTool, null, 2)}
            </pre>
          ) : null}
        </DialogContent>
      </Dialog>

      <AttachmentViewer active={activeAttachment} onOpenChange={(open) => !open && setActiveAttachment(null)} />

      {selectedSubagent ? (
        <SubagentChatView
          key={selectedSubagent.id}
          tool={selectedSubagent}
          onBack={() => setActiveSubagent(null)}
          viewerId={authed && !incognito && !activeChatIncognito ? status?.userId : undefined}
          onOpenChat={chatId => {
            if (!activeChatIncognito && !stateRef.current.incognito) void loadChat(chatId);
          }}
          onCancel={selectedSubagent.subagent?.chatId ? () => void cancelSubagent() : undefined}
          cancelling={cancellingSubagent}
          sidebarWidth={desktopSidebarOpen ? sidebarWidth : 0}
        />
      ) : null}

      <Dialog
        open={manualCleanupTools.length > 0}
        onOpenChange={(open) => !open && setManualCleanupTools([])}
      >
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Tool calls needing manual cleanup</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            These external actions could not be reverted automatically. Review the
            request sent by the agent and the response returned by each tool.
          </p>
          <ul className="flex max-h-[65vh] flex-col gap-3 overflow-y-auto rounded-lg border border-border/60 bg-muted/20 p-3 text-sm">
            {manualCleanupTools.map((tool, index) => (
              <li key={`${tool.id}-${index}`} className="min-w-0 rounded-md border border-border/60 bg-background/50 p-3">
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                  <span className="break-words font-medium text-foreground">{tool.name}</span>
                  <span className="text-xs text-muted-foreground">({tool.status})</span>
                  {tool.kind ? <span className="text-xs text-muted-foreground">· {tool.kind}</span> : null}
                </div>
                <div className="-mx-1 mt-1">
                  <ToolCallGroup tools={[tool]} autoExpand={false} hostnames={remoteHostnames} />
                </div>
                <div className="mt-2 grid gap-2">
                  <div>
                    <p className="mb-1 text-xs font-medium text-muted-foreground">Agent request</p>
                    <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded bg-muted/30 p-2 font-mono text-[11px] leading-4 text-foreground/85">
                      {formatToolPayload(tool.input)}
                    </pre>
                  </div>
                  <div>
                    <p className="mb-1 text-xs font-medium text-muted-foreground">Tool response</p>
                    <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded bg-muted/30 p-2 font-mono text-[11px] leading-4 text-foreground/85">
                      {formatToolPayload(tool.result)}
                    </pre>
                  </div>
                </div>
                {tool.detail || tool.path || tool.subagent || tool.todos ? (
                  <details className="mt-2">
                    <summary className="cursor-pointer text-xs text-muted-foreground hover:text-foreground">
                      Additional details
                    </summary>
                    <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded bg-muted/30 p-2 font-mono text-[11px] leading-4 text-foreground/85">
                      {JSON.stringify({
                        id: tool.id,
                        detail: tool.detail,
                        path: tool.path,
                        todos: tool.todos,
                        subagent: tool.subagent,
                      }, null, 2)}
                    </pre>
                  </details>
                ) : null}
              </li>
            ))}
          </ul>
          <DialogFooter>
            <Button variant="outline" onClick={() => setManualCleanupTools([])}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(forkTarget && forkTarget.chatId === activeChatId)}
        onOpenChange={(open) => {
          if (!open && !forkInFlight.current) setForkTarget(null);
        }}
      >
        <DialogContent className="sm:max-w-sm" closeButtonDisabled={forking}
          onCloseAutoFocus={(event) => {
            const trigger = forkTriggerRef.current;
            forkTriggerRef.current = null;
            if (trigger?.isConnected) {
              event.preventDefault();
              trigger.focus();
            }
          }}>
          <DialogHeader>
            <DialogTitle>Fork this conversation?</DialogTitle>
            <DialogDescription>
              {forkAttachmentLimit
                ? "You can copy the messages without attachments, or cancel and choose an earlier message. The original conversation stays unchanged."
                : "A new chat will include this message and everything before it. The original conversation stays unchanged."}
            </DialogDescription>
          </DialogHeader>
          {forkError ? <p role="alert" className="text-sm text-destructive">{forkError}</p> : null}
          <DialogFooter>
            <Button type="button" variant="ghost" disabled={forking} onClick={() => setForkTarget(null)}>Cancel</Button>
            <Button type="button" disabled={forking || !canForkCurrentChat} onClick={() => void confirmFork(!forkAttachmentLimit)}>
              {forking ? "Forking…" : forkAttachmentLimit ? "Fork without attachments" : "Fork chat"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(revertTarget)}
        onOpenChange={(open) => !open && !reverting && setRevertTarget(null)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Revert this message and open it for editing?</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            File changes with captured snapshots are reverted, including writes and
            deletions. Shell commands and other external actions cannot always be
            undone and may require manual cleanup. Everything after the selected user
            message will be removed from this chat, then the message will open for
            editing. You can edit
            it and resend it as a new request.
          </p>
          <DialogFooter>
            <Button
              variant="ghost"
              disabled={reverting}
              onClick={() => setRevertTarget(null)}
            >
              Cancel
            </Button>
            <Button disabled={reverting} onClick={() => void confirmRevert()}>
              <Undo2 className="size-3.5" />
              {reverting ? "Reverting…" : "Revert"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={renameOpen} onOpenChange={setRenameOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Rename</DialogTitle>
          </DialogHeader>
          <Input
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                void submitRename();
              }
            }}
            autoFocus
          />
          <label className="flex cursor-pointer items-start gap-2.5 text-sm">
            <input
              type="checkbox"
              checked={renameAgentTitleLocked}
              onChange={(event) => setRenameAgentTitleLocked(event.target.checked)}
              className="mt-0.5 size-4 shrink-0 accent-primary"
            />
            <span className="min-w-0">
              <span className="block font-medium text-foreground">Lock renaming for agent</span>
              <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
                Prevents the agent from changing this chat title.
              </span>
            </span>
          </label>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setRenameOpen(false)}>
              Cancel
            </Button>
            <Button onClick={() => void submitRename()}>Save</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => {
          if (!open && !deletingChat) setDeleteTarget(null);
        }}
      >
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>Delete chat?</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            Are you sure you want to delete{" "}
            <span className="font-medium text-foreground">{deleteTarget?.title || "this chat"}</span>?
            You can restore deleted chats in Settings → Chats → Recently deleted. Incognito chats are permanently deleted.
          </p>
          <DialogFooter>
            <Button
              variant="ghost"
              disabled={deletingChat}
              onClick={() => setDeleteTarget(null)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              disabled={deletingChat || !deleteTarget}
              onClick={() => {
                if (deleteTarget) void removeChat(deleteTarget.id);
              }}
            >
              {deletingChat ? "Deleting…" : "Delete"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
    </FileWorkspaceContext.Provider>
    </FieldDictationContext.Provider>
    </InternalLinkPreviewChat.Provider>
  );
}

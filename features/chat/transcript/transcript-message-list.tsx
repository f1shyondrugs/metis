"use client";
import { memo, useMemo, useRef } from "react";
import { AssistantMessageBody } from "@/features/chat/transcript/assistant-message-body";
import { UserMessageBody } from "@/features/chat/transcript/user-message-body";
import { MessageHistoryControl } from "@/features/chat/transcript/message-history-control";
import { MessageSources } from "@/features/chat/transcript/message-sources";
import { extractMessageSources } from "@/shared/references/message-sources";
import { decodeImportedChatText, IMPORTED_CHAT_TEXT_ENCODING } from "@/shared/domain/chat/chat-transcript";
import { Copy, GitFork, Pencil, Plus, RotateCcw, Reply, CornerUpLeft } from "lucide-react";
import { ChatTeamActivity, ChatTeamReview } from "@/features/chat/transcript/chat-team-activity";
import { Button } from "@/shared/ui/button";
import { cn } from "@/shared/ui/utils";
import type { Msg } from "@/shared/contracts/chat-client";
import { deriveMessageSources } from "@/features/chat/transcript/message-projection";
import { ErrorMessageCard, formatMetricNumber, formatCompletedAt, copyRawMessage } from "@/features/chat/transcript/transcript-surfaces";

const messageActionButtonClassName = "h-9 gap-1 rounded-lg px-2 text-[11px] text-muted-foreground opacity-100 sm:h-6 sm:rounded-md sm:px-1.5 sm:opacity-60 sm:hover:opacity-100";

type TranscriptMessageListProps = {
  state: {
    transcriptMessages: import("@/shared/domain/chat/chat-program-events").ChatTranscriptItem<import("@/shared/contracts/chat-client").Msg>[];
    projectChatAgents: Record<string, import("@/server/projects/project-team-types").ProjectAgent>;
    chats: import("@/server/db/types").ChatIndexEntry[];
    activeChatId: string | null;
    highlightedMessageId: string | null;
    messageProjectMembers: import("@/features/projects/project-message-authors").ProjectMessageMember[];
    editingMessageId: string | null;
    editValue: string;
    busy: boolean;
    reverting: boolean;
    expandedUserMessages: Set<string>;
    fullyExpandedUserMessages: Set<string>;
    researchTrackByTool: Map<string, import("@/shared/domain/chat/research-progress").ResearchProgress>;
    liveMessageMotion: { messageBirths: Map<string, number>; toolBirths: Map<string, number>; };
    workspaces: import("@/server/db/types").WorkspaceItem[];
    remoteHostnames: Record<string, string>;
    composerEditedMessage: import("@/shared/contracts/chat-client").Msg | undefined;
    canForkCurrentChat: boolean;
    input: string;
    replyModifierHeld: boolean;
    /** Model catalog identity; label-only invalidation for memoized rows. */
    models?: unknown;
  };
  actions: {
    loadChat: (id: string, opts?: { skipNav?: boolean | undefined; forceReload?: boolean | undefined; } | undefined) => Promise<boolean>;
    setMessages: React.Dispatch<React.SetStateAction<import("@/shared/contracts/chat-client").Msg[]>>;
    setEditValue: React.Dispatch<React.SetStateAction<string>>;
    cancelEditing: () => void;
    submitEdit: (message: import("@/shared/contracts/chat-client").Msg) => Promise<void>;
    expandUserMessage: (messageId: string) => void;
    jumpToChatQuote: (button: HTMLElement, text: string) => void;
    isResearchRunning: (runId: string) => boolean;
    transcriptModelLabel: (id: string) => string;
    openTranscriptDiff: (tool: import("@/features/chat/transcript/tool-call-chip").ToolCallData, messageId: string) => void;
    setActiveSubagent: React.Dispatch<React.SetStateAction<import("@/features/chat/transcript/active-tool-state").ActiveSubagent | null>>;
    setActiveRawTool: React.Dispatch<React.SetStateAction<import("@/features/chat/transcript/active-tool-state").ActiveRawTool | null>>;
    openTranscriptWorkspace: (tool: import("@/features/chat/transcript/tool-call-chip").ToolCallData, savedWorkspaceId?: string | undefined) => void;
    buildPlan: (plan: { title: string; content: string; workspaceLink?: string | undefined; }, options?: { multiAgent?: boolean | undefined; }) => Promise<void>;
    setActiveAttachment: React.Dispatch<React.SetStateAction<{ attachment: import("@/features/chat/transcript/chat-attachment-previews").ChatAttachment; chatId?: string | undefined; } | null>>;
    requestFork: (message: Msg, trigger: HTMLButtonElement) => void;
    setInput: React.Dispatch<React.SetStateAction<string>>;
    setComposerSyncNonce: React.Dispatch<React.SetStateAction<number>>;
    retryMessage: (message: import("@/shared/contracts/chat-client").Msg) => Promise<void>;
    startEditing: (message: import("@/shared/contracts/chat-client").Msg) => void;
    setRevertTarget: React.Dispatch<React.SetStateAction<import("@/shared/contracts/chat-client").Msg | null>>;
    openChatLogs: (id: string) => unknown;
  };
  refs: {
    activeChatIdRef: React.RefObject<string | null>;
    editTextareaRef: React.RefObject<HTMLTextAreaElement | null>;
    textareaRef: React.RefObject<HTMLTextAreaElement | null>;
  };
};

type ResearchTracks = TranscriptMessageListProps["state"]["researchTrackByTool"];
type ToolBirths = TranscriptMessageListProps["state"]["liveMessageMotion"]["toolBirths"];
type ToolData = import("@/features/chat/transcript/tool-call-chip").ToolCallData;
type Attachment = import("@/features/chat/transcript/chat-attachment-previews").ChatAttachment;
type Suggestion = NonNullable<Msg["suggestions"]>[number];
const NO_RESEARCH: ResearchTracks = new Map();
const NO_TOOL_BIRTHS: ToolBirths = new Map();

/** Stable callbacks for memoized rows. They read the latest shell state and
 * actions when invoked, so rows need not re-render when the shell does. */
type RowActions = {
  loadOlderEvents: (message: Msg, chatId: string | null, older: Msg) => void;
  loadFullMessage: (message: Msg, chatId: string | null, full: Partial<Msg>) => void;
  setEditValue: (value: string) => void;
  cancelEditing: () => void;
  submitEdit: (message: Msg) => void;
  expandUserMessage: (messageId: string) => void;
  jumpToChatQuote: (button: HTMLElement, text: string) => void;
  isResearchRunning: (runId: string) => boolean;
  modelLabel: (id: string) => string;
  openDiff: (tool: ToolData, messageId: string) => void;
  openSubagent: (tool: ToolData) => void;
  openRaw: (tool: ToolData) => void;
  openWorkspace: (tool: ToolData, savedWorkspaceId?: string) => void;
  buildPlan: (tool: ToolData, plan: { title: string; content: string; workspaceLink?: string }, options?: { multiAgent?: boolean }) => void;
  openAttachment: (attachment: Attachment) => void;
  viewLogs: (chatId: string) => void;
  applySuggestion: (event: React.MouseEvent, suggestion: Suggestion) => void;
  requestFork: (message: Msg, trigger: HTMLButtonElement) => void;
  retryMessage: (message: Msg) => void;
  startEditing: (message: Msg) => void;
  setRevertTarget: (message: Msg) => void;
};

function useRowActions(latest: React.RefObject<TranscriptMessageListProps>): RowActions {
  return useMemo<RowActions>(() => {
    const actions = () => latest.current.actions;
    const merge = (message: Msg, chatId: string | null, update: (current: Msg) => Msg) => {
      if (latest.current.refs.activeChatIdRef.current !== chatId) return;
      const id = message.transcriptSourceId || message.id;
      actions().setMessages(current => current.map(item => item.id !== id ? item : update(item)));
    };
    return {
      loadOlderEvents: (message, chatId, older) => merge(message, chatId, current => ({ ...current, eventsUrl: older.eventsUrl, eventOffset: older.eventOffset,
        tools: [...(older.tools || []), ...(current.tools || [])], parts: [...(older.parts || []), ...(current.parts || [])] })),
      loadFullMessage: (message, chatId, full) => merge(message, chatId, current => ({ ...current, content: full.content ?? current.content,
        thinking: full.thinking ?? current.thinking, parts: full.parts, tools: full.tools ?? current.tools, eventsUrl: undefined, eventOffset: 0, contentUrl: undefined })),
      setEditValue: value => actions().setEditValue(value),
      cancelEditing: () => actions().cancelEditing(),
      submitEdit: message => void actions().submitEdit(message),
      expandUserMessage: messageId => actions().expandUserMessage(messageId),
      jumpToChatQuote: (button, text) => actions().jumpToChatQuote(button, text),
      isResearchRunning: runId => actions().isResearchRunning(runId),
      modelLabel: id => actions().transcriptModelLabel(id),
      openDiff: (tool, messageId) => actions().openTranscriptDiff(tool, messageId),
      openSubagent: tool => actions().setActiveSubagent({ ...tool }),
      openRaw: tool => actions().setActiveRawTool({ ...tool }),
      openWorkspace: (tool, savedWorkspaceId) => actions().openTranscriptWorkspace(tool, savedWorkspaceId),
      buildPlan: (_, plan, options) => void actions().buildPlan(plan, options),
      openAttachment: attachment => actions().setActiveAttachment({ attachment, chatId: latest.current.state.activeChatId ?? undefined }),
      applySuggestion: (event, suggestion) => {
        const { refs, state } = latest.current;
        const append = event.ctrlKey || event.metaKey;
        const chatId = refs.activeChatIdRef.current;
        const draft = (refs.textareaRef.current?.value ?? state.input).trim();
        const nextInput = append && draft ? `${draft}\n${suggestion.prompt}` : suggestion.prompt;
        actions().setInput(nextInput);
        actions().setComposerSyncNonce((current) => current + 1);
        window.setTimeout(() => {
          const editor = refs.textareaRef.current;
          if (!editor || refs.activeChatIdRef.current !== chatId) return;
          editor.focus();
          const end = editor.value.length;
          if (append) {
            editor.setSelectionRange(end, end);
            return;
          }
          editor.setSelectionRange(0, end);
        }, 0);
      },
      requestFork: (message, trigger) => actions().requestFork(message, trigger),
      retryMessage: message => void actions().retryMessage(message),
      startEditing: message => actions().startEditing(message),
      setRevertTarget: message => actions().setRevertTarget(message),
      viewLogs: chatId => void actions().openChatLogs(chatId),
    };
  }, [latest]);
}

/** Research cards re-render with the live track map; other rows get a stable empty map. */
function researchMessageIds(tracks: ResearchTracks) {
  const ids = new Set<string>();
  for (const key of tracks.keys()) {
    try { const [messageId] = JSON.parse(key) as [string]; ids.add(messageId); } catch { /* keys are produced by researchTrackKey */ }
  }
  return ids;
}

export function TranscriptMessageList(props: TranscriptMessageListProps) {
  const { state, refs } = props;
  const {
    transcriptMessages, projectChatAgents, chats, activeChatId, highlightedMessageId,
    messageProjectMembers, editingMessageId, editValue, busy, reverting, expandedUserMessages,
    fullyExpandedUserMessages, researchTrackByTool, liveMessageMotion, workspaces, remoteHostnames,
    composerEditedMessage, canForkCurrentChat, replyModifierHeld, models,
  } = state;
  const latest = useRef(props);
  latest.current = props;
  const rowActions = useRowActions(latest);
  const researchIds = useMemo(() => researchMessageIds(researchTrackByTool), [researchTrackByTool]);
  const liveFrom = transcriptMessages.length - 2;
  return (
    <>
                {transcriptMessages.map((item, index) => {
                  if (item.kind === "team-activity") return <article key={item.id} data-message-id={item.id} className="chat-transcript-message w-full"><ChatTeamActivity activities={item.activities} agents={Object.values(projectChatAgents).filter(agent => agent.projectId === chats.find(chat => chat.id === activeChatId)?.projectId)} onOpenChat={chatId => void props.actions.loadChat(chatId)}/></article>;
                  if (item.kind === "team-review") return <article key={item.id} data-message-id={item.id} className="chat-transcript-message w-full"><ChatTeamReview status={item.status}/></article>;
                  const m = item.message;
                  const editing = editingMessageId === m.id;
                  return (
                    <TranscriptMessageRow
                      key={m.id}
                      message={m}
                      activeChatId={activeChatId}
                      highlighted={highlightedMessageId === m.id}
                      messageProjectMembers={messageProjectMembers}
                      editing={editing}
                      editValue={editing ? editValue : ""}
                      editLocked={Boolean(editingMessageId)}
                      busy={busy}
                      reverting={reverting}
                      expanded={expandedUserMessages.has(m.id)}
                      fullyExpanded={fullyExpandedUserMessages.has(m.id)}
                      researchTrackByTool={researchIds.has(m.transcriptSourceId || m.id) ? researchTrackByTool : NO_RESEARCH}
                      bornAt={liveMessageMotion.messageBirths.get(m.id)}
                      toolBirths={m.streaming || index >= liveFrom ? liveMessageMotion.toolBirths : NO_TOOL_BIRTHS}
                      workspaces={workspaces}
                      remoteHostnames={remoteHostnames}
                      editedFilesStreaming={m.id === composerEditedMessage?.id}
                      canForkCurrentChat={canForkCurrentChat}
                      replyModifierHeld={m.suggestions?.length ? replyModifierHeld : false}
                      models={models}
                      actions={rowActions}
                      editTextareaRef={refs.editTextareaRef}
                    />
                  );
                })}
    </>
  );
}

type TranscriptMessageRowProps = {
  message: Msg;
  activeChatId: string | null;
  highlighted: boolean;
  messageProjectMembers: TranscriptMessageListProps["state"]["messageProjectMembers"];
  editing: boolean;
  editValue: string;
  editLocked: boolean;
  busy: boolean;
  reverting: boolean;
  expanded: boolean;
  fullyExpanded: boolean;
  researchTrackByTool: ResearchTracks;
  bornAt: number | undefined;
  toolBirths: ToolBirths;
  workspaces: TranscriptMessageListProps["state"]["workspaces"];
  remoteHostnames: Record<string, string>;
  editedFilesStreaming: boolean;
  canForkCurrentChat: boolean;
  replyModifierHeld: boolean;
  /** Only invalidates model labels when the model catalog changes. */
  models: unknown;
  actions: RowActions;
  editTextareaRef: React.RefObject<HTMLTextAreaElement | null>;
};

const TranscriptMessageRow = memo(function TranscriptMessageRow({
  message: m, activeChatId, highlighted, messageProjectMembers, editing, editValue, editLocked, busy, reverting,
  expanded, fullyExpanded, researchTrackByTool, bornAt, toolBirths, workspaces, remoteHostnames,
  editedFilesStreaming, canForkCurrentChat, replyModifierHeld, actions, editTextareaRef,
}: TranscriptMessageRowProps) {
  const canRevert = m.role === "user";
  const sourceLinks = m.role === "assistant" && !m.streaming
    ? deriveMessageSources(m, [m.content], () => extractMessageSources(m))
    : [];
  return (
                  <article
                    data-message-id={m.id}
                    className={cn(
                      "chat-transcript-message w-full transition-colors",
                      highlighted && [
                        "-mx-2 -my-1 px-2 py-1",
                        "bg-primary/10 ring-1 ring-primary/30",
                        "animate-[pulse_1.4s_ease-in-out_2]",
                      ],
                    )}
                  >
                    <MessageHistoryControl<Msg> url={m.eventsUrl} label={`Load earlier activity (${m.eventOffset || 0})`} onLoad={older => actions.loadOlderEvents(m, activeChatId, older)}/>
                    <MessageHistoryControl<Partial<Msg>> url={m.contentUrl} label="Read full message" onLoad={full => actions.loadFullMessage(m, activeChatId, full)}/>
                    {m.importedTextEncoding === IMPORTED_CHAT_TEXT_ENCODING ? (
                      <div data-imported-text className="my-2 min-w-0 rounded-lg border border-border/50 p-3">
                        <p className="mb-1 text-xs font-medium text-muted-foreground">{m.role === "user" ? "Imported user message" : "Imported assistant message"}</p>
                        <pre className="whitespace-pre-wrap break-words font-sans text-sm leading-relaxed">{decodeImportedChatText(m.content)}</pre>
                      </div>
                    ) : m.role === "user" ? (
                      <UserMessageBody
                        message={m}
                        activeChatId={activeChatId}
                        messageProjectMembers={messageProjectMembers}
                        editor={editing ? {
                          value: editValue,
                          ref: editTextareaRef,
                          disabled: busy || reverting,
                          saving: reverting,
                          onChange: actions.setEditValue,
                          onCancel: actions.cancelEditing,
                          onSubmit: () => actions.submitEdit(m),
                        } : undefined}
                        expanded={expanded}
                        fullyExpanded={fullyExpanded}
                        onExpand={() => actions.expandUserMessage(m.id)}
                        jumpToChatQuote={actions.jumpToChatQuote}
                      />
                    ) : m.role === "system" ? (
                      <ErrorMessageCard message={m.errorMessage || m.content} onViewLogs={activeChatId ? () => actions.viewLogs(activeChatId) : undefined} />
                    ) : (
                      <AssistantMessageBody
                        message={m}
                        activeChatId={activeChatId}
                        researchTrackByTool={researchTrackByTool}
                        isResearchRunning={actions.isResearchRunning}
                        modelLabel={actions.modelLabel}
                        bornAt={bornAt}
                        toolBirths={toolBirths}
                        workspaces={workspaces}
                        hostnames={remoteHostnames}
                        editedFilesStreaming={editedFilesStreaming}
                        buildDisabled={busy || reverting}
                        onOpenDiff={actions.openDiff}
                        onOpenSubagent={actions.openSubagent}
                        onOpenRaw={actions.openRaw}
                        onOpenWorkspace={actions.openWorkspace}
                        onBuildPlan={actions.buildPlan}
                        onOpenAttachment={actions.openAttachment}
                        onViewLogs={actions.viewLogs}
                      />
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
                              title="Fork chat from here" onClick={(event) => actions.requestFork(m, event.currentTarget)}>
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
                            onClick={(event) => actions.applySuggestion(event, suggestion)}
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
                          editLocked
                        }
                        onClick={() => actions.retryMessage(m)}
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
                        disabled={reverting || editLocked || busy}
                        onClick={() => actions.startEditing(m)}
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
                        title="Fork chat from here" onClick={(event) => actions.requestFork(m, event.currentTarget)}>
                        <GitFork className="size-3" /> Fork
                      </Button> : null}
                      {canRevert ? <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        className={messageActionButtonClassName}
                        disabled={
                          reverting ||
                          editLocked ||
                          !canRevert
                        }
                        onClick={() => actions.setRevertTarget(m)}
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
});

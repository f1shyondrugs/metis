"use client";
import { AssistantMessageBody } from "@/features/chat/transcript/assistant-message-body";
import { UserMessageBody } from "@/features/chat/transcript/user-message-body";
import { MessageHistoryControl } from "@/features/chat/transcript/message-history-control";
import { MessageSources } from "@/features/chat/transcript/message-sources";
import { extractMessageSources } from "@/shared/references/message-sources";
import { decodeImportedChatText, IMPORTED_CHAT_TEXT_ENCODING } from "@/features/chat/session/chat-transcript";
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
    transcriptMessages: import("@/features/chat/run/chat-program-events").ChatTranscriptItem<import("@/shared/contracts/chat-client").Msg>[];
    projectChatAgents: Record<string, import("@/server/projects/project-team-types").ProjectAgent>;
    chats: import("@/server/db/store").ChatIndexEntry[];
    activeChatId: string | null;
    highlightedMessageId: string | null;
    messageProjectMembers: import("@/features/projects/project-message-authors").ProjectMessageMember[];
    editingMessageId: string | null;
    editValue: string;
    busy: boolean;
    reverting: boolean;
    expandedUserMessages: Set<string>;
    fullyExpandedUserMessages: Set<string>;
    researchTrackByTool: Map<string, import("@/features/chat/transcript/research-progress").ResearchProgress>;
    liveMessageMotion: { messageBirths: Map<string, number>; toolBirths: Map<string, number>; };
    workspaces: import("@/server/db/store").WorkspaceItem[];
    remoteHostnames: Record<string, string>;
    composerEditedMessage: import("@/shared/contracts/chat-client").Msg | undefined;
    canForkCurrentChat: boolean;
    input: string;
    replyModifierHeld: boolean;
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
  };
  refs: {
    activeChatIdRef: React.RefObject<string | null>;
    editTextareaRef: React.RefObject<HTMLTextAreaElement | null>;
    textareaRef: React.RefObject<HTMLTextAreaElement | null>;
  };
};

export function TranscriptMessageList({ state, actions, refs }: TranscriptMessageListProps) {
  const {
    transcriptMessages, projectChatAgents, chats, activeChatId, highlightedMessageId,
    messageProjectMembers, editingMessageId, editValue, busy, reverting, expandedUserMessages,
    fullyExpandedUserMessages, researchTrackByTool, liveMessageMotion, workspaces, remoteHostnames,
    composerEditedMessage, canForkCurrentChat, input, replyModifierHeld,
  } = state;
  const {
    loadChat, setMessages, setEditValue, cancelEditing, submitEdit, expandUserMessage, jumpToChatQuote,
    isResearchRunning, transcriptModelLabel, openTranscriptDiff, setActiveSubagent, setActiveRawTool,
    openTranscriptWorkspace, buildPlan, setActiveAttachment, requestFork, setInput,
    setComposerSyncNonce, retryMessage, startEditing, setRevertTarget,
  } = actions;
  const {
    activeChatIdRef, editTextareaRef, textareaRef,
  } = refs;
  return (
    <>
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
                      <UserMessageBody
                        message={m}
                        activeChatId={activeChatId}
                        messageProjectMembers={messageProjectMembers}
                        editor={editingMessageId === m.id ? {
                          value: editValue,
                          ref: editTextareaRef,
                          disabled: busy || reverting,
                          saving: reverting,
                          onChange: setEditValue,
                          onCancel: cancelEditing,
                          onSubmit: () => void submitEdit(m),
                        } : undefined}
                        expanded={expandedUserMessages.has(m.id)}
                        fullyExpanded={fullyExpandedUserMessages.has(m.id)}
                        onExpand={() => expandUserMessage(m.id)}
                        jumpToChatQuote={jumpToChatQuote}
                      />
                    ) : m.role === "system" ? (
                      <ErrorMessageCard message={m.errorMessage || m.content} />
                    ) : (
                      <AssistantMessageBody
                        message={m}
                        activeChatId={activeChatId}
                        researchTrackByTool={researchTrackByTool}
                        isResearchRunning={isResearchRunning}
                        modelLabel={transcriptModelLabel}
                        bornAt={liveMessageMotion.messageBirths.get(m.id)}
                        toolBirths={liveMessageMotion.toolBirths}
                        workspaces={workspaces}
                        hostnames={remoteHostnames}
                        editedFilesStreaming={m.id === composerEditedMessage?.id}
                        buildDisabled={busy || reverting}
                        onOpenDiff={openTranscriptDiff}
                        onOpenSubagent={tool => setActiveSubagent({ ...tool })}
                        onOpenRaw={tool => setActiveRawTool({ ...tool })}
                        onOpenWorkspace={openTranscriptWorkspace}
                        onBuildPlan={(_, plan, options) => void buildPlan(plan, options)}
                        onOpenAttachment={attachment => setActiveAttachment({ attachment, chatId: activeChatId ?? undefined })}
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
                            onClick={(event) => {
                              const append = event.ctrlKey || event.metaKey;
                              const chatId = activeChatIdRef.current;
                              const draft = (textareaRef.current?.value ?? input).trim();
                              const nextInput = append && draft ? `${draft}\n${suggestion.prompt}` : suggestion.prompt;
                              setInput(nextInput);
                              setComposerSyncNonce((current) => current + 1);
                              window.setTimeout(() => {
                                const editor = textareaRef.current;
                                if (!editor || activeChatIdRef.current !== chatId) return;
                                editor.focus();
                                const end = editor.value.length;
                                if (append) {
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
    </>
  );
}

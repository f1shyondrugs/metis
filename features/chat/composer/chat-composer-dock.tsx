"use client";
import { RunStatus } from "@/features/chat/run/run-status";
import { ArrowDown, ChevronRight, MessageSquare, Square } from "lucide-react";
import { AgentActivity } from "@/features/chat/run/agent-activity";
import { ComposerEditedFiles } from "@/features/chat/transcript/edited-files-view";
import { ProviderResetWaitBanner } from "@/features/chat/transcript/provider-reset-wait-banner";
import { Button } from "@/shared/ui/button";
import { cn } from "@/shared/ui/utils";
import type { ToolPart } from "@/shared/contracts/chat-client";

type ChatComposerDockProps = {
  state: {
    notesOpen: boolean;
    automationsOpen: boolean;
    projectHomeId: string | null;
    loadingChatId: string | null;
    composerFullscreen: boolean;
    isEmpty: boolean;
    composerFocused: boolean;
    mobileKeyboardInset: number;
    showScrollDown: boolean;
    hasCurrentAttention: boolean;
    activeChatIsRunning: boolean;
    providerWaitingChatId: string | null;
    activeChatId: string | null;
    latestAssistantHasRunningTool: boolean;
    latestAssistantPreparingTool: import("@/shared/contracts/tool-preparation").PreparingTool | undefined;
    /** Set while the agent only waits for its sub-chats to finish. */
    latestAssistantSubagentWait: { label: string; key: string } | null;
    latestAssistantMessage: import("@/shared/contracts/chat-client").Msg | undefined;
    liveStatus: string;
    runningSubagents: { sourceMessageCreatedAt: string | undefined; sourceMessageIsLatestAssistant: boolean; type: "tool"; id: string; name: string; status: string; questionResolved?: boolean | undefined; phase?: "preparing" | "executing" | undefined; inputChars?: number | undefined; detail?: string | undefined; kind?: "compaction" | "canvas" | "plan" | "browser" | "memory" | "note" | "automation" | "subagent" | "edit" | "read" | "shell" | "mcp" | "todo" | "other" | undefined; source?: "browser" | "mcp" | "native" | undefined; path?: string | undefined; editedFile?: import("@/features/chat/transcript/edited-files").EditedFile | null | undefined; input?: string | undefined; result?: string | undefined; research?: import("@/features/chat/transcript/research-progress").ResearchProgress | undefined; researchToolName?: string | undefined; resultUrl?: string | undefined; inputUrl?: string | undefined; todos?: { id?: string | undefined; content: string; status?: string | undefined; }[] | undefined; subagent?: { agentId?: string | undefined; chatId?: string | undefined; title?: string | undefined; mode?: string | undefined; model?: string | undefined; prompt?: string | undefined; thinking?: string | undefined; messages?: { role: string; text: string; timestamp?: string | undefined; }[] | undefined; tools?: import("@/server/db/store").ToolPart[] | undefined; } | undefined; diff?: { before?: string | undefined; after?: string | undefined; additions?: number | undefined; deletions?: number | undefined; } | undefined; }[];
    subagentsExpanded: boolean;
    selectedSubagent: import("@/features/chat/transcript/tool-call-chip").ToolCallData | null;
    childRunByChatId: Record<string, string>;
    cancellingSubagent: boolean;
    composerEditedMessage: import("@/shared/contracts/chat-client").Msg | undefined;
    composerEditedFiles: import("@/features/chat/transcript/edited-files").EditedFileSummary[];
    providerWaitRevision: number;
    chats: import("@/server/db/store").ChatIndexEntry[];
    composer: React.JSX.Element;
  };
  refs: {
    composerContainerRef: React.RefObject<HTMLDivElement | null>;
  };
  actions: {
    scrollMessagesToBottom: () => void;
    setSubagentsExpanded: React.Dispatch<React.SetStateAction<boolean>>;
    setActiveSubagent: React.Dispatch<React.SetStateAction<import("@/features/chat/transcript/active-tool-state").ActiveSubagent | null>>;
    cancelSubagent: (target?: import("@/features/chat/transcript/active-tool-state").ActiveSubagent | null) => Promise<void>;
    handleProviderWaitingChange: (chatId: string, waiting: boolean) => void;
    refreshActiveChatFromServer: (chatId: string) => Promise<void>;
    loadChats: () => Promise<void>;
  };
};

export function ChatComposerDock({ state, refs, actions }: ChatComposerDockProps) {
  const {
    notesOpen, automationsOpen, projectHomeId, loadingChatId, composerFullscreen, isEmpty,
    composerFocused, mobileKeyboardInset, showScrollDown, hasCurrentAttention, activeChatIsRunning,
    providerWaitingChatId, activeChatId, latestAssistantHasRunningTool, latestAssistantPreparingTool,
    latestAssistantSubagentWait, latestAssistantMessage, liveStatus, runningSubagents, subagentsExpanded, selectedSubagent,
    childRunByChatId, cancellingSubagent, composerEditedMessage, composerEditedFiles,
    providerWaitRevision, chats, composer,
  } = state;
  const {
    composerContainerRef,
  } = refs;
  const {
    scrollMessagesToBottom, setSubagentsExpanded, setActiveSubagent, cancelSubagent,
    handleProviderWaitingChange, refreshActiveChatFromServer, loadChats,
  } = actions;
  return (
    <>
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
                  {activeChatIsRunning && providerWaitingChatId !== activeChatId && (!latestAssistantHasRunningTool || Boolean(latestAssistantPreparingTool) || Boolean(latestAssistantSubagentWait)) ? (
                    <div
                      className="mb-2 hidden items-center justify-center gap-2 text-xs text-muted-foreground md:flex"
                      role="status"
                      aria-label="Agent running"
                    >
                      <AgentActivity chatId={activeChatId} activityKey={latestAssistantSubagentWait ? `${activeChatId}:${latestAssistantSubagentWait.key}` : `${activeChatId}:${latestAssistantMessage?.content.length}:${latestAssistantMessage?.thinking?.length}:${latestAssistantMessage?.parts?.length}`} label={latestAssistantSubagentWait?.label || liveStatus || undefined} tool={latestAssistantSubagentWait ? undefined : latestAssistantPreparingTool}/>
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
                        <MessageSquare className="size-3.5 text-muted-foreground" aria-hidden="true" />
                        <span className="font-medium text-foreground/80">
                          {runningSubagents.every(tool => tool.subagent?.chatId)
                            ? `${runningSubagents.length} sub-chat${runningSubagents.length === 1 ? "" : "s"} running`
                            : runningSubagents.some(tool => tool.subagent?.chatId)
                              ? `${runningSubagents.length} delegated runs`
                              : `${runningSubagents.length} subagent${runningSubagents.length === 1 ? "" : "s"} running`}
                        </span>
                        <ChevronRight className={cn("ml-auto size-3.5 transition-transform", subagentsExpanded && "rotate-90")} />
                      </button>
                      {subagentsExpanded ? (
                        <div className="border-t border-border/50 px-2 py-1">
                          {runningSubagents.map((tool) => (
                            <div
                              key={tool.subagent?.chatId || tool.id}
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
                                  aria-label={`Stop sub-chat ${tool.subagent.title || tool.name}`}
                                  title="Stop sub-chat"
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
    </>
  );
}

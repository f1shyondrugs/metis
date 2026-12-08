"use client";
import { ChatListLoadMore } from "@/features/chat/session/chat-list-load-more";
import { RunStatus } from "@/features/chat/run/run-status";
import { Fragment } from "react";
import { CalendarClock, Archive, FileClock, FolderInput, FolderX, LoaderCircle, MoreHorizontal, Pencil, Pin, PinOff, Trash2 } from "lucide-react";
import { chatActivityIndicator } from "@/features/chat/session/chat-activity";
import { ChatActivityIndicator } from "@/features/chat/session/chat-activity-indicator";
import { SidebarQueuedCount } from "@/features/chat/queue/sidebar-queued-count";
import { TeamAgentAvatar } from "@/features/projects/team-agent-avatar";
import { ProjectNav } from "@/features/projects/project-nav";
import { ProjectAvatar } from "@/shared/references/project-avatar";
import { isToolRunning } from "@/shared/contracts/tool-call-display";
import { Button } from "@/shared/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSub, DropdownMenuSubContent, DropdownMenuSubTrigger, DropdownMenuTrigger } from "@/shared/ui/dropdown-menu";
import { Skeleton } from "@/shared/ui/skeleton";
import { cn } from "@/shared/ui/utils";

type SidebarChatTreeProps = {
  state: {
    chatsLoaded: boolean;
    projectActivity: import("@/features/chat/session/chat-activity").ProjectActivityIndicators | undefined;
    chats: import("@/server/db/store").ChatIndexEntry[];
    unreadChatIds: string[];
    activeChatId: string | null;
    busy: boolean;
    pendingQuestion: import("@/features/chat/transcript/question-contract").PendingChatQuestion | null;
    pendingApproval: import("@/features/chat/approvals/approval-panel").PendingApprovalView | null;
    documentVisible: boolean;
    calendarOpen: boolean;
    notesOpen: boolean;
    automationsOpen: boolean;
    projectHomeId: string | null;
    sidebarProjectId: string | null;
    sidebarProjects: { mode?: "chat" | "agents" | undefined; defaultModelEnabled?: boolean | undefined; defaultModelId?: string | undefined; defaultModelParams?: { id: string; value: string; }[] | undefined; id: string; name: string; icon?: string | undefined; color?: string | undefined; logoStoredName?: string | undefined; updatedAt?: string | undefined; }[];
    projectChatAgents: Record<string, import("@/server/projects/project-team-types").ProjectAgent>;
    isAgentChat: boolean;
    runningChatIds: string[];
    authenticatedOwner: string | undefined;
    activeChatIncognito: boolean;
    chatBarSubagents: { sourceMessageCreatedAt: string | undefined; sourceMessageIsLatestAssistant: boolean; type: "tool"; id: string; name: string; status: string; questionResolved?: boolean | undefined; phase?: "preparing" | "executing" | undefined; inputChars?: number | undefined; detail?: string | undefined; kind?: "compaction" | "canvas" | "plan" | "browser" | "memory" | "note" | "automation" | "subagent" | "edit" | "read" | "shell" | "mcp" | "todo" | "other" | undefined; source?: "browser" | "mcp" | "native" | undefined; path?: string | undefined; editedFile?: import("@/features/chat/transcript/edited-files").EditedFile | null | undefined; input?: string | undefined; result?: string | undefined; research?: import("@/features/chat/transcript/research-progress").ResearchProgress | undefined; researchToolName?: string | undefined; resultUrl?: string | undefined; inputUrl?: string | undefined; todos?: { id?: string | undefined; content: string; status?: string | undefined; }[] | undefined; subagent?: { agentId?: string | undefined; chatId?: string | undefined; title?: string | undefined; mode?: string | undefined; model?: string | undefined; prompt?: string | undefined; thinking?: string | undefined; messages?: { role: string; text: string; timestamp?: string | undefined; }[] | undefined; tools?: import("@/server/db/store").ToolPart[] | undefined; } | undefined; diff?: { before?: string | undefined; after?: string | undefined; additions?: number | undefined; deletions?: number | undefined; } | undefined; }[];
    selectedSubagent: import("@/features/chat/transcript/tool-call-chip").ToolCallData | null;
    childRunByChatId: Record<string, string>;
    childCursors: Record<string, string | null>;
    chatsNextCursor: string | null;
    chatsLoadingMore: boolean;
    chatsLoading: boolean;
    chatsError: string;
  };
  actions: {
    renderProjectAgentActions: (agent: import("@/server/projects/project-team-types").ProjectAgent, agents: import("@/server/projects/project-team-types").ProjectAgent[], showQueueCount?: boolean) => React.JSX.Element;
    prefetchChat: (id: string) => Promise<void>;
    loadChat: (id: string, opts?: { skipNav?: boolean | undefined; forceReload?: boolean | undefined; } | undefined) => Promise<boolean>;
    queuedCountForChat: (chatId: string) => number;
    updateChatFlags: (id: string, patch: { pinned?: boolean | undefined; archived?: boolean | undefined; }) => Promise<void>;
    persistActiveSnapshot: () => void;
    setActiveChatId: React.Dispatch<React.SetStateAction<string | null>>;
    setProjectHomeId: React.Dispatch<React.SetStateAction<string | null>>;
    setAccountView: React.Dispatch<React.SetStateAction<import("@/features/account/account-panel").AccountView | null>>;
    setFocusedAutomationId: React.Dispatch<React.SetStateAction<string | null>>;
    setNotesOpen: React.Dispatch<React.SetStateAction<boolean>>;
    setWorkspaceOpen: React.Dispatch<React.SetStateAction<boolean>>;
    setMobileNavOpen: React.Dispatch<React.SetStateAction<boolean>>;
    setAutomationSourceChat: React.Dispatch<React.SetStateAction<{ chatId: string; projectId?: string | undefined; } | null>>;
    setAutomationsOpen: React.Dispatch<React.SetStateAction<boolean>>;
    navigateChat: (id: string | null, replace?: boolean) => void;
    moveChatToProject: (chatId: string, projectId: string | null) => Promise<void>;
    openRename: (id: string, currentTitle: string, agentTitleLocked?: boolean) => void;
    openChatLogs: (id: string) => Promise<void>;
    setDeleteTarget: React.Dispatch<React.SetStateAction<Pick<import("@/shared/contracts/chat-client").ChatIndexEntry, "id" | "title"> | null>>;
    setActiveSubagent: React.Dispatch<React.SetStateAction<import("@/features/chat/transcript/active-tool-state").ActiveSubagent | null>>;
    openDraft: (opts?: { skipNav?: boolean | undefined; projectId?: string | null | undefined; } | undefined) => void;
    openProjectHome: (projectId: string) => void;
    setSidebarAllProjects: React.Dispatch<React.SetStateAction<boolean>>;
    setDraftProjectId: React.Dispatch<React.SetStateAction<string | null>>;
    loadChildren: (parent: string) => Promise<void>;
    loadMoreChats: () => Promise<void>;
    loadChats: () => Promise<void>;
  };
  refs: {
    activeChatIdRef: React.RefObject<string | null>;
    draftProjectIdRef: React.RefObject<string | null>;
  };
};

export function SidebarChatTree({ state, actions, refs }: SidebarChatTreeProps) {
  const {
    chatsLoaded, projectActivity, chats, unreadChatIds, activeChatId, busy, pendingQuestion,
    pendingApproval, documentVisible, calendarOpen, notesOpen, automationsOpen, projectHomeId,
    sidebarProjectId, sidebarProjects, projectChatAgents, isAgentChat, runningChatIds,
    authenticatedOwner, activeChatIncognito, chatBarSubagents, selectedSubagent, childRunByChatId,
    chatsNextCursor, chatsLoadingMore, chatsLoading, chatsError,
  } = state;
  const {
    renderProjectAgentActions, prefetchChat, loadChat, queuedCountForChat, updateChatFlags,
    persistActiveSnapshot, setActiveChatId, setProjectHomeId, setAccountView, setFocusedAutomationId,
    setNotesOpen, setWorkspaceOpen, setMobileNavOpen, setAutomationSourceChat, setAutomationsOpen,
    navigateChat, moveChatToProject, openRename, openChatLogs, setDeleteTarget, setActiveSubagent,
    openDraft, openProjectHome, setSidebarAllProjects, setDraftProjectId, loadMoreChats, loadChats,
  } = actions;
  const {
    activeChatIdRef, draftProjectIdRef,
  } = refs;
  return (
      <div data-sidebar-chat-list data-onboarding-target="projects" className="metis-sidebar-scroll min-h-0 flex-1 overflow-x-hidden overflow-y-auto px-2">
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
              chatHierarchyId={!calendarOpen && !notesOpen && !automationsOpen && !projectHomeId ? activeChatId : null}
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
                data-sidebar-chat-target={c.id}
                onClick={() => void loadChat(c.id)}
                title={c.title || "Untitled"}
                aria-current={activeChatId === c.id && !notesOpen && !calendarOpen && !automationsOpen && !projectHomeId ? "page" : undefined}
              >
                <span className="flex min-w-0 items-center gap-2">
                  {c.projectId && !c.isSubchat && !c.parentChatId ? (() => {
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
                  {c.isSubchat || c.parentChatId || (c.id === activeChatId && activeChatIncognito) ? null : (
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
                      key={subagent.subagent?.chatId || subagent.id}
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
              renderBranchEnd={c => state.childCursors[c.id] ? <Button variant="ghost" size="sm" className="min-h-9 max-w-full justify-start text-xs" disabled={chatsLoading}
                aria-label={`Load more sub-chats for ${c.title}`} onClick={() => void actions.loadChildren(c.id)}>Load more sub-chats</Button> : null}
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
  );
}

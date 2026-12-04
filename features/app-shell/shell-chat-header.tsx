"use client";
import { modelAccountKey } from "@/shared/model-picker/model-account-groups";
import { ChevronDown, ChevronRight, PanelRight, Eye, EyeOff, Menu, PanelLeft, Share2 } from "lucide-react";
import { ProjectAgentChatHeader } from "@/features/projects/project-agents-panel";
import { ProviderLogo } from "@/shared/model-picker/provider-logo";
import { ProjectModelLock } from "@/features/projects/project-model-select";
import { Button } from "@/shared/ui/button";
import { DropdownMenu, DropdownMenuTrigger } from "@/shared/ui/dropdown-menu";
import { Skeleton } from "@/shared/ui/skeleton";
import { cn } from "@/shared/ui/utils";
import type { ParentChat } from "@/features/chat/session/use-parent-chat";


type ShellChatHeaderProps = {
  actions: {
    setMobileNavOpen: React.Dispatch<React.SetStateAction<boolean>>;
    toggleDesktopSidebar: () => void;
    setMobileModelMenuOpen: React.Dispatch<React.SetStateAction<boolean>>;
    setModelSearch: React.Dispatch<React.SetStateAction<string>>;
    setModelSearchOpen: React.Dispatch<React.SetStateAction<boolean>>;
    setModelProviderFilter: React.Dispatch<React.SetStateAction<string>>;
    renderModelDropdownContent: (align: "start" | "center") => React.JSX.Element;
    setWorkspaceTab: React.Dispatch<React.SetStateAction<NonNullable<"canvas" | "plan" | "terminal" | "files" | "browser" | "desktops" | "monitor" | "team" | "memory" | "notes" | undefined>>>;
    setWorkspaceMounted: React.Dispatch<React.SetStateAction<boolean>>;
    setWorkspaceOpen: React.Dispatch<React.SetStateAction<boolean>>;
    openShareDialog: () => Promise<void>;
    toggleIncognito: () => Promise<void>;
    toggleWorkspace: () => void;
    openParentChat?: (id: string) => void;
  };
  state: {
    desktopSidebarOpen: boolean;
    notesOpen: boolean;
    automationsOpen: boolean;
    projectHomeId: string | null;
    isAgentChat: boolean;
    modelsLoaded: boolean;
    projectModelLock: string | undefined;
    selectedModelLabel: string;
    selectedModel: import("@/shared/model-picker/model-types").ModelInfo | { id: string; displayName: string; providerId: string; providerName: string | undefined; connectionId: string | undefined; connectionLabel: string | undefined; contextWindow: number | undefined; };
    mobileModelMenuOpen: boolean;
    modelId: string;
    sidebarProjects: { mode?: "chat" | "agents" | undefined; defaultModelEnabled?: boolean | undefined; defaultModelId?: string | undefined; defaultModelParams?: { id: string; value: string; }[] | undefined; id: string; name: string; icon?: string | undefined; color?: string | undefined; logoStoredName?: string | undefined; updatedAt?: string | undefined; }[];
    activeChatId: string | null;
    activeProjectId: string | null;
    chatTitle: string;
    parentChat?: ParentChat | null;
    isDraft: boolean;
    isEmpty: boolean;
    activeChatIncognito: boolean;
    shareBusy: boolean;
    incognito: boolean;
    workspaceOpen: boolean;
  };
};

export function ShellChatHeader({ actions, state }: ShellChatHeaderProps) {
  const {
    setMobileNavOpen, toggleDesktopSidebar, setMobileModelMenuOpen, setModelSearch, setModelSearchOpen,
    setModelProviderFilter, renderModelDropdownContent, setWorkspaceTab, setWorkspaceMounted,
    setWorkspaceOpen, openShareDialog, toggleIncognito, toggleWorkspace,
  } = actions;
  const {
    desktopSidebarOpen, notesOpen, automationsOpen, projectHomeId, isAgentChat, modelsLoaded,
    projectModelLock, selectedModelLabel, selectedModel, mobileModelMenuOpen, modelId, sidebarProjects,
    activeChatId, activeProjectId, chatTitle, parentChat, isDraft, isEmpty, activeChatIncognito, shareBusy,
    incognito, workspaceOpen,
  } = state;
  const breadcrumb = activeChatId && !isDraft && !activeChatIncognito && !isAgentChat && !projectHomeId && !notesOpen && !automationsOpen
    ? parentChat : null;
  return (
        <header className={cn(
          "relative z-20 flex shrink-0 items-center gap-2.5 border-b border-border/55 bg-background px-3.5 md:h-12 md:gap-2 md:px-4",
          breadcrumb ? "max-md:flex-wrap max-md:gap-y-0 max-md:pb-1 max-md:pt-1.5" : "h-14",
        )}>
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
              <div className="absolute top-0 left-14 right-[6.75rem] z-10 flex h-14 items-center justify-center md:hidden">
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
          ) : breadcrumb ? (
            <nav aria-label="Chat hierarchy" className="order-last flex min-h-8 w-full min-w-0 items-center gap-1.5 px-1 text-sm text-muted-foreground md:order-none md:w-auto md:flex-1 md:px-0">
              <button type="button" className="min-w-0 max-w-[48%] truncate rounded text-left hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring max-md:min-h-8"
                title={breadcrumb.title} onClick={() => actions.openParentChat?.(breadcrumb.id)}>
                {breadcrumb.title}
              </button>
              <ChevronRight className="size-3.5 shrink-0" aria-hidden="true" />
              <span className="min-w-0 truncate text-foreground" aria-current="page" title={chatTitle}>{chatTitle}</span>
            </nav>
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
  );
}

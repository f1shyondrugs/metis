"use client";
import { CalendarClock, CalendarDays, Plus, Search, NotebookPen } from "lucide-react";
import { cn } from "@/shared/ui/utils";
import { SIDEBAR_NAV_ITEM_CLASS } from "@/features/app-shell/shell-layout-contract";

type SidebarNavigationHeaderProps = {
  state: {
    isDraft: boolean;
    calendarOpen: boolean;
    notesOpen: boolean;
    automationsOpen: boolean;
    projectHomeId: string | null;
    sidebarProjectId: string | null;
    sidebarProjects: { mode?: "chat" | "agents" | undefined; defaultModelEnabled?: boolean | undefined; defaultModelId?: string | undefined; defaultModelParams?: { id: string; value: string; }[] | undefined; id: string; name: string; icon?: string | undefined; color?: string | undefined; logoStoredName?: string | undefined; updatedAt?: string | undefined; }[];
    isMacPlatform: boolean;
  };
  actions: {
    openDraft: (opts?: { skipNav?: boolean | undefined; projectId?: string | null | undefined; } | undefined) => void;
    setCommandPaletteOpen: React.Dispatch<React.SetStateAction<boolean>>;
    setAccountView: React.Dispatch<React.SetStateAction<import("@/features/account/account-panel").AccountView | null>>;
    setNotesOpen: React.Dispatch<React.SetStateAction<boolean>>;
    setAutomationsOpen: React.Dispatch<React.SetStateAction<boolean>>;
    setWorkspaceOpen: React.Dispatch<React.SetStateAction<boolean>>;
    navigateChat: (id: string | null, replace?: boolean) => void;
    openCalendar: () => void;
    persistActiveSnapshot: () => void;
    setActiveChatId: React.Dispatch<React.SetStateAction<string | null>>;
    setProjectHomeId: React.Dispatch<React.SetStateAction<string | null>>;
    setFocusedAutomationId: React.Dispatch<React.SetStateAction<string | null>>;
  };
  refs: {
    activeChatIdRef: React.RefObject<string | null>;
  };
};

export function SidebarNavigationHeader({ state, actions, refs }: SidebarNavigationHeaderProps) {
  const {
    isDraft, calendarOpen, notesOpen, automationsOpen, projectHomeId, sidebarProjectId, sidebarProjects,
    isMacPlatform,
  } = state;
  const {
    openDraft, setCommandPaletteOpen, setAccountView, setNotesOpen,
    setAutomationsOpen, setWorkspaceOpen, navigateChat, openCalendar, persistActiveSnapshot,
    setActiveChatId, setProjectHomeId, setFocusedAutomationId,
  } = actions;
  const {
    activeChatIdRef,
  } = refs;
  return (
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
  );
}

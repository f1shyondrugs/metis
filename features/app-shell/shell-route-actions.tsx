"use client";
import type { AccountView } from "@/features/account/account-panel";
import { projectRouteId } from "@/features/chat/session/chat-navigation";


type createShellRouteActionsBindings = {
  setLinkedSkillId: React.Dispatch<React.SetStateAction<string | undefined>>;
  setAccountView: React.Dispatch<React.SetStateAction<import("@/features/account/account-panel").AccountView | null>>;
  setMobileNavOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setWorkspaceOpen: React.Dispatch<React.SetStateAction<boolean>>;
  loadMemories: () => Promise<void>;
  refreshStatus: () => Promise<void>;
  setHighlightedMessageId: React.Dispatch<React.SetStateAction<string | null>>;
  loadChat: (id: string, opts?: { skipNav?: boolean | undefined; forceReload?: boolean | undefined; } | undefined) => Promise<boolean>;
  persistActiveSnapshot: () => void;
  setNotesOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setAutomationsOpen: React.Dispatch<React.SetStateAction<boolean>>;
  navigateChat: (id: string | null, replace?: boolean) => void;
  setSidebarAllProjects: React.Dispatch<React.SetStateAction<boolean>>;
  setWorkspaceFullscreen: React.Dispatch<React.SetStateAction<boolean>>;
  setActiveChatId: React.Dispatch<React.SetStateAction<string | null>>;
  activeChatIdRef: React.RefObject<string | null>;
  projectHomeId: string | null;
  setPaneKey: React.Dispatch<React.SetStateAction<number>>;
  setProjectHomeId: React.Dispatch<React.SetStateAction<string | null>>;
  draftProjectIdRef: React.RefObject<string | null>;
  setDraftProjectId: React.Dispatch<React.SetStateAction<string | null>>;
  setDesktopSidebarOpen: React.Dispatch<React.SetStateAction<boolean>>;
};
export function createShellRouteActions({
  setLinkedSkillId, setAccountView, setMobileNavOpen, setWorkspaceOpen, loadMemories, refreshStatus,
  setHighlightedMessageId, loadChat, persistActiveSnapshot, setNotesOpen, setAutomationsOpen,
  navigateChat, setSidebarAllProjects, setWorkspaceFullscreen, setActiveChatId, activeChatIdRef,
  projectHomeId, setPaneKey, setProjectHomeId, draftProjectIdRef, setDraftProjectId,
  setDesktopSidebarOpen,
}: createShellRouteActionsBindings) {
  function openAccountPage(view: AccountView) {
    setLinkedSkillId(undefined);
    setAccountView(view);
    setMobileNavOpen(false);
    setWorkspaceOpen(false);
    if (view === "settings") { void loadMemories(); void refreshStatus(); }
  }

  // Older pages are fetched only when the reader scrolls up or requests them.

  async function openSearchResult(chatId: string, messageId?: string) {
    setHighlightedMessageId(messageId || null);
    await loadChat(chatId);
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
  return { openAccountPage, openSearchResult, openCalendar, openProjectHome };
}

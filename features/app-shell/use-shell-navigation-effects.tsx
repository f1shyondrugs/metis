"use client";
import { workspaceFileHref, parseWorkspaceFileLink, type WorkspaceFileRequest } from "@/shared/attachments/workspace-file-link";
import { isDocumentFindShortcut, requestDocumentFind } from "@/shared/editor/document-find";
import { useEffect } from "react";
import { toast } from "sonner";
import { parseFileChangeRanges } from "@/shared/attachments/file-change-ranges";
import { workspaceCrowdsSidebar } from "@/features/workspace/workspace-layout";
import type { ReferenceItem, WorkspaceItem, Chat } from "@/shared/contracts/chat-client";
import { fetchReadWithRetry, parseProjectRouteId } from "@/features/chat/session/chat-navigation";
import { sidebarChatCycleTarget } from "@/features/chat/session/sidebar-chat-cycle";
import { SIDEBAR_WIDTH_STORAGE_KEY } from "@/features/app-shell/shell-layout-contract";

type UseReadShellPlatformBindings = {
  setIsMacPlatform: React.Dispatch<React.SetStateAction<boolean>>;
};
export function useReadShellPlatform(read: () => UseReadShellPlatformBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      setIsMacPlatform,
    } = read();
    setIsMacPlatform(/Mac|iPhone|iPad|iPod/.test(navigator.userAgent));
  }, dependencies);
}

type UseReadShellViewportBindings = {
  setViewportWidth: React.Dispatch<React.SetStateAction<number>>;
};
export function useReadShellViewport(read: () => UseReadShellViewportBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      setViewportWidth,
    } = read();
    const onResize = () => setViewportWidth(window.innerWidth);
    onResize();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, dependencies);
}

type UseCloseDrawerAfterResizeBindings = {
  viewportWidth: number;
  mobileNavOpen: boolean;
  setMobileNavOpen: React.Dispatch<React.SetStateAction<boolean>>;
};
export function useCloseDrawerAfterResize(read: () => UseCloseDrawerAfterResizeBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      viewportWidth, mobileNavOpen, setMobileNavOpen,
    } = read();
    if (viewportWidth >= 768 && mobileNavOpen) setMobileNavOpen(false);
  }, dependencies);
}

type UseAutoCollapseSidebarBindings = {
  workspaceOpen: boolean;
  workspaceFullscreen: boolean;
  sidebarWidth: number;
  workspaceWidth: number;
  desktopSidebarOpen: boolean;
  sidebarRevealPinnedRef: React.RefObject<boolean>;
  workspaceAutoCollapsedSidebarRef: React.RefObject<boolean>;
  setDesktopSidebarOpen: React.Dispatch<React.SetStateAction<boolean>>;
};
export function useAutoCollapseSidebar(read: () => UseAutoCollapseSidebarBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      workspaceOpen, workspaceFullscreen, sidebarWidth, workspaceWidth, desktopSidebarOpen,
      sidebarRevealPinnedRef, workspaceAutoCollapsedSidebarRef, setDesktopSidebarOpen,
    } = read();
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
  }, dependencies);
}

type UseMountClosingSidebarBindings = {
  desktopSidebarOpen: boolean;
  setDesktopSidebarMounted: React.Dispatch<React.SetStateAction<boolean>>;
};
export function useMountClosingSidebar(read: () => UseMountClosingSidebarBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      desktopSidebarOpen, setDesktopSidebarMounted,
    } = read();
    if (desktopSidebarOpen) {
      setDesktopSidebarMounted(true);
      return;
    }
    const timer = window.setTimeout(() => setDesktopSidebarMounted(false), 180);
    return () => window.clearTimeout(timer);
  }, dependencies);
}

type UsePersistSidebarWidthBindings = {
  sidebarWidth: number;
};
export function usePersistSidebarWidth(read: () => UsePersistSidebarWidthBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      sidebarWidth,
    } = read();
    localStorage.setItem(SIDEBAR_WIDTH_STORAGE_KEY, String(sidebarWidth));
  }, dependencies);
}

type UseResolveChatRouteBindings = {
  authed: boolean | null;
  routeChatId: string | null;
  routeView: string | null;
  activeChatIdRef: React.RefObject<string | null>;
  persistActiveSnapshot: () => void;
  setAccountView: React.Dispatch<React.SetStateAction<import("@/features/account/account-panel").AccountView | null>>;
  setNotesOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setAutomationsOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setWorkspaceOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setMobileNavOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setActiveChatId: React.Dispatch<React.SetStateAction<string | null>>;
  setProjectHomeId: React.Dispatch<React.SetStateAction<string | null>>;
  setSidebarAllProjects: React.Dispatch<React.SetStateAction<boolean>>;
  setWorkspaceFullscreen: React.Dispatch<React.SetStateAction<boolean>>;
  draftProjectIdRef: React.RefObject<string | null>;
  setDraftProjectId: React.Dispatch<React.SetStateAction<string | null>>;
  suppressNotesRouteRef: React.RefObject<boolean>;
  loadChat: (id: string, opts?: { skipNav?: boolean | undefined; forceReload?: boolean | undefined; } | undefined) => Promise<boolean>;
  activeChatIncognito: boolean;
  notesOpen: boolean;
  automationsOpen: boolean;
  openDraft: (opts?: { skipNav?: boolean | undefined; projectId?: string | null | undefined; } | undefined) => void;
};
export function useResolveChatRoute(read: () => UseResolveChatRouteBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      authed, routeChatId, routeView, activeChatIdRef, persistActiveSnapshot, setAccountView,
      setNotesOpen, setAutomationsOpen, setWorkspaceOpen, setMobileNavOpen, setActiveChatId,
      setProjectHomeId, setSidebarAllProjects, setWorkspaceFullscreen, draftProjectIdRef,
      setDraftProjectId, suppressNotesRouteRef, loadChat, activeChatIncognito, notesOpen,
      automationsOpen, openDraft,
    } = read();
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
  }, dependencies);
}

type UseHandleLinkedViewsBindings = {
  openReferencedDeviceSettings: () => void;
  workspaceLinkRequestRef: React.RefObject<number>;
  browserEnabled: boolean;
  setWorkspaceTab: React.Dispatch<React.SetStateAction<NonNullable<"canvas" | "plan" | "terminal" | "files" | "browser" | "desktops" | "monitor" | "team" | "memory" | "notes" | undefined>>>;
  setWorkspaceOpen: React.Dispatch<React.SetStateAction<boolean>>;
  openBrowserTabRef: React.RefObject<(url?: string | undefined) => void>;
  setLinkedSkillId: React.Dispatch<React.SetStateAction<string | undefined>>;
  setMobileNavOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setAccountView: React.Dispatch<React.SetStateAction<import("@/features/account/account-panel").AccountView | null>>;
  activeChatIdRef: React.RefObject<string | null>;
  loadChat: (id: string, opts?: { skipNav?: boolean | undefined; forceReload?: boolean | undefined; } | undefined) => Promise<boolean>;
  suppressNotesRouteRef: React.RefObject<boolean>;
  setWorkspaceFullscreen: React.Dispatch<React.SetStateAction<boolean>>;
  setAutomationsOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setNotesOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setFocusedNoteId: React.Dispatch<React.SetStateAction<string | null>>;
  navigateChat: (id: string | null, replace?: boolean) => void;
  navigateBrowserRef: React.RefObject<(url: string) => void>;
  terminalTabs: import("@/shared/contracts/chat-client").TerminalTab[];
  setActiveTerminalTabId: React.Dispatch<React.SetStateAction<string | null>>;
  setActiveAttachment: React.Dispatch<React.SetStateAction<{ attachment: import("@/features/chat/transcript/chat-attachment-previews").ChatAttachment; chatId?: string | undefined; } | null>>;
  workspaces: import("@/server/db/store").WorkspaceItem[];
  setWorkspaces: React.Dispatch<React.SetStateAction<import("@/server/db/store").WorkspaceItem[]>>;
  workspaceDraftSaver: { edit(chatId: string, workspace: import("@/server/db/store").WorkspaceItem, patch: import("@/features/workspace/workspace-drafts").WorkspaceDraftPatch): void; merge(chatId: string, server: import("@/server/db/store").WorkspaceItem, local?: import("@/server/db/store").WorkspaceItem | undefined): import("@/server/db/store").WorkspaceItem; discard(chatId: string, workspaceId: string): void; clear(): void; };
  setProjectHomeId: React.Dispatch<React.SetStateAction<string | null>>;
  setActiveWorkspaceId: React.Dispatch<React.SetStateAction<string | null>>;
  setWorkspaceFileRequest: React.Dispatch<React.SetStateAction<import("@/shared/attachments/workspace-file-link").WorkspaceFileRequest | null>>;
  persistActiveSnapshot: () => void;
  setActiveChatId: React.Dispatch<React.SetStateAction<string | null>>;
  setFocusedAutomationId: React.Dispatch<React.SetStateAction<string | null>>;
};
export function useHandleLinkedViews(read: () => UseHandleLinkedViewsBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      openReferencedDeviceSettings, workspaceLinkRequestRef, browserEnabled, setWorkspaceTab, setWorkspaceOpen, openBrowserTabRef,
      setLinkedSkillId, setMobileNavOpen, setAccountView, activeChatIdRef, loadChat,
      suppressNotesRouteRef, setWorkspaceFullscreen, setAutomationsOpen, setNotesOpen, setFocusedNoteId,
      navigateChat, navigateBrowserRef, terminalTabs, setActiveTerminalTabId, setActiveAttachment,
      workspaces, setWorkspaces, workspaceDraftSaver, setProjectHomeId, setActiveWorkspaceId,
      setWorkspaceFileRequest, persistActiveSnapshot, setActiveChatId, setFocusedAutomationId,
    } = read();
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
      if (reference.kind === "device") { openReferencedDeviceSettings(); return; }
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
      // Explicit local paths go straight to the authorized workspace file editor.
      // Do not fetch chat history or match attachments by name for these references.
      if (reference.kind === "file" && (reference.target === "server" || reference.target === "local") && reference.path?.startsWith("/")) {
        openLinkedFile(new CustomEvent("ai-chat:open-file", { detail: { path: reference.path } }));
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
          .find((item) => item.id === attachmentId);
        if (attachment) {
          setActiveAttachment({ attachment, chatId: targetChatId });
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
            const merged = workspaceDraftSaver.merge(data.chatId, linkedWorkspace, previous);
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
  }, dependencies);
}

type UseShellShortcutsBindings = {
  authed: boolean | null;
  modes: import("@/server/db/store").AgentMode[];
  modeId: string;
  selectModeRef: React.RefObject<(modeId: string) => Promise<void>>;
  notesOpen: boolean;
  workspaceOpen: boolean;
  accountView: import("@/features/account/account-panel").AccountView | null;
  automationsOpen: boolean;
  setFindOpen: React.Dispatch<React.SetStateAction<boolean>>;
  findInputRef: React.RefObject<HTMLInputElement | null>;
  findOpen: boolean;
  setFindMatchIndex: React.Dispatch<React.SetStateAction<number>>;
  findMatchCount: number;
  openDraft: (opts?: { skipNav?: boolean | undefined; projectId?: string | null | undefined; } | undefined) => void;
  setCommandPaletteOpen: React.Dispatch<React.SetStateAction<boolean>>;
  activeChatId: string | null;
  calendarOpen: boolean;
  projectHomeId: string | null;
  chats: import("@/server/db/store").ChatIndexEntry[];
};
export function useShellShortcuts(read: () => UseShellShortcutsBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      authed, modes, modeId, selectModeRef, notesOpen, workspaceOpen, accountView, automationsOpen,
      setFindOpen, findInputRef, findOpen, setFindMatchIndex, findMatchCount, openDraft,
      setCommandPaletteOpen, activeChatId, calendarOpen, projectHomeId, chats,
    } = read();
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
        // Use the rendered hierarchy, not the activity-sorted backing index. When the
        // desktop sidebar is collapsed the mobile copy still holds the same tree.
        const lists = Array.from(document.querySelectorAll<HTMLElement>("[data-sidebar-chat-list]"));
        const list = lists.find(el => el.getClientRects().length && getComputedStyle(el).visibility === "visible") ?? lists[0];
        const rows = Array.from(list?.querySelectorAll<HTMLButtonElement>("button[data-sidebar-chat-target]") ?? []);
        const buttons = new Map(rows.map(row => [row.dataset.sidebarChatTarget!, row]));
        const current = notesOpen || accountView || calendarOpen || automationsOpen || projectHomeId ? null : activeChatId;
        // Project agent rows are top-level destinations, even if the chat index is incomplete.
        const agents = new Set(rows.filter(row => row.hasAttribute("data-sidebar-agent")).map(row => row.dataset.sidebarChatTarget));
        const relations = agents.size ? chats.filter(chat => !agents.has(chat.id)) : chats;
        const next = sidebarChatCycleTarget([...buttons.keys()], relations, current, key === "arrowup" ? -1 : 1);
        if (next) buttons.get(next)?.click();
        return;
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, dependencies);
}

type UseLoadSidebarProjectsBindings = {
  authed: boolean | null;
  setSidebarProjects: React.Dispatch<React.SetStateAction<{ mode?: "chat" | "agents" | undefined; defaultModelEnabled?: boolean | undefined; defaultModelId?: string | undefined; defaultModelParams?: { id: string; value: string; }[] | undefined; id: string; name: string; icon?: string | undefined; color?: string | undefined; logoStoredName?: string | undefined; updatedAt?: string | undefined; }[]>>;
};
export function useLoadSidebarProjects(read: () => UseLoadSidebarProjectsBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      authed, setSidebarProjects,
    } = read();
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
   }, dependencies);
}

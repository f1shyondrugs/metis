"use client";
import { useEffect } from "react";
import { canAutoRevealBrowser } from "@/features/workspace/browser/browser-auto-reveal";
import { remoteClientHostnameMap } from "@/shared/contracts/tool-call-display";
import type { WorkspaceItem } from "@/shared/contracts/chat-client";
import { isMobileChatViewport } from "@/features/workspace/workspace-session";
import { WORKSPACE_WIDTH_STORAGE_KEY } from "@/features/app-shell/shell-layout-contract";

type UseTrackWorkspaceDismissalBindings = {
  workspaceWasOpenRef: React.RefObject<boolean>;
  workspaceOpen: boolean;
  lastWorkspaceDismissedAtRef: React.RefObject<number | null>;
};
export function useTrackWorkspaceDismissal(read: () => UseTrackWorkspaceDismissalBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      workspaceWasOpenRef, workspaceOpen, lastWorkspaceDismissedAtRef,
    } = read();
    // Closing the pane must not let the next agent event immediately reopen it.
    if (workspaceWasOpenRef.current && !workspaceOpen) lastWorkspaceDismissedAtRef.current = Date.now();
    workspaceWasOpenRef.current = workspaceOpen;
  }, dependencies);
}

type UseMountClosingWorkspaceBindings = {
  workspaceOpen: boolean;
  setWorkspaceMounted: React.Dispatch<React.SetStateAction<boolean>>;
};
export function useMountClosingWorkspace(read: () => UseMountClosingWorkspaceBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      workspaceOpen, setWorkspaceMounted,
    } = read();
    if (workspaceOpen) {
      setWorkspaceMounted(true);
      return;
    }
    const timer = window.setTimeout(() => setWorkspaceMounted(false), 180);
    return () => window.clearTimeout(timer);
  }, dependencies);
}

type UseClearWorkspaceDraftOwnerBindings = {
  workspaceDraftSaver: { edit(chatId: string, workspace: import("@/server/db/types").WorkspaceItem, patch: import("@/features/workspace/workspace-drafts").WorkspaceDraftPatch): void; merge(chatId: string, server: import("@/server/db/types").WorkspaceItem, local?: import("@/server/db/types").WorkspaceItem | undefined): import("@/server/db/types").WorkspaceItem; discard(chatId: string, workspaceId: string): void; clear(): void; };
};
export function useClearWorkspaceDraftOwner(read: () => UseClearWorkspaceDraftOwnerBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      workspaceDraftSaver,
    } = read();
    return (() => workspaceDraftSaver.clear());
  }, dependencies);
}

type UsePersistWorkspaceWidthBindings = {
  workspaceWidth: number;
  setWorkspaceWidthInput: React.Dispatch<React.SetStateAction<string>>;
};
export function usePersistWorkspaceWidth(read: () => UsePersistWorkspaceWidthBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      workspaceWidth, setWorkspaceWidthInput,
    } = read();
    localStorage.setItem(WORKSPACE_WIDTH_STORAGE_KEY, String(workspaceWidth));
    setWorkspaceWidthInput(String(workspaceWidth));
  }, dependencies);
}

type UseMirrorBrowserViewRefsBindings = {
  activeBrowserTabIdRef: React.RefObject<string>;
  activeBrowserTabId: string;
  browserUrlRef: React.RefObject<string>;
  browserUrl: string;
  browserLoadingRef: React.RefObject<boolean>;
  browserLoading: boolean;
  browserHasFrameRef: React.RefObject<boolean>;
  browserHasFrame: boolean;
};
export function useMirrorBrowserViewRefs(read: () => UseMirrorBrowserViewRefsBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      activeBrowserTabIdRef, activeBrowserTabId, browserUrlRef, browserUrl, browserLoadingRef,
      browserLoading, browserHasFrameRef, browserHasFrame,
    } = read();
    activeBrowserTabIdRef.current = activeBrowserTabId;
    browserUrlRef.current = browserUrl;
    browserLoadingRef.current = browserLoading;
    browserHasFrameRef.current = browserHasFrame;
  }, dependencies);
}

type UseRevealBrowserWhenUsedBindings = {
  browserEnabled: boolean;
  activeChatId: string | null;
  browserAgentPointerRef: React.RefObject<import("@/features/workspace/browser/browser-agent-pointer").BrowserAgentPointerHandle | null>;
  browserAutoRevealStateRef: React.RefObject<{ workspaceOpen: boolean; workspaceTab: NonNullable<"canvas" | "plan" | "terminal" | "files" | "browser" | "desktops" | "monitor" | "team" | "memory" | "notes" | undefined>; hasWorkspaceDocument: boolean; activeRun: boolean; blocked: boolean; }>;
  lastWorkspaceDismissedAtRef: React.RefObject<number | null>;
  activeChatIdRef: React.RefObject<string | null>;
  setWorkspaceMounted: React.Dispatch<React.SetStateAction<boolean>>;
  setWorkspaceTab: React.Dispatch<React.SetStateAction<NonNullable<"canvas" | "plan" | "terminal" | "files" | "browser" | "desktops" | "monitor" | "team" | "memory" | "notes" | undefined>>>;
  setWorkspaceOpen: React.Dispatch<React.SetStateAction<boolean>>;
  activeBrowserTabIdRef: React.RefObject<string>;
  setActiveBrowserTabId: React.Dispatch<React.SetStateAction<string>>;
  setBrowserHistory: React.Dispatch<React.SetStateAction<{ id: number; url: string; title: string | null; ts: number; }[]>>;
};
export function useRevealBrowserWhenUsed(read: () => UseRevealBrowserWhenUsedBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      browserEnabled, activeChatId, browserAgentPointerRef, browserAutoRevealStateRef,
      lastWorkspaceDismissedAtRef, activeChatIdRef, setWorkspaceMounted, setWorkspaceTab,
      setWorkspaceOpen, activeBrowserTabIdRef, setActiveBrowserTabId, setBrowserHistory,
    } = read();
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
  }, dependencies);
}

type UseTrackDesktopToolActivityBindings = {
  setDesktopAgentClientId: React.Dispatch<React.SetStateAction<string | null>>;
  setDesktopAgentActive: React.Dispatch<React.SetStateAction<boolean>>;
  activeChatId: string | null;
  loadingChatId: string | null;
  setDesktopActivityTimestamp: React.Dispatch<React.SetStateAction<number>>;
  setWorkspaceTab: React.Dispatch<React.SetStateAction<NonNullable<"canvas" | "plan" | "terminal" | "files" | "browser" | "desktops" | "monitor" | "team" | "memory" | "notes" | undefined>>>;
  setWorkspaceMounted: React.Dispatch<React.SetStateAction<boolean>>;
  setWorkspaceOpen: React.Dispatch<React.SetStateAction<boolean>>;
};
export function useTrackDesktopToolActivity(read: () => UseTrackDesktopToolActivityBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      setDesktopAgentClientId, setDesktopAgentActive, activeChatId, loadingChatId,
      setDesktopActivityTimestamp, setWorkspaceTab, setWorkspaceMounted, setWorkspaceOpen,
    } = read();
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
  }, dependencies);
}

type UseSyncOpenBrowserTabBindings = {
  workspaceTab: NonNullable<"canvas" | "plan" | "terminal" | "files" | "browser" | "desktops" | "monitor" | "team" | "memory" | "notes" | undefined>;
  browserEnabled: boolean;
  activeChatId: string | null;
  setBrowserHistory: React.Dispatch<React.SetStateAction<{ id: number; url: string; title: string | null; ts: number; }[]>>;
};
export function useSyncOpenBrowserTab(read: () => UseSyncOpenBrowserTabBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      workspaceTab, browserEnabled, activeChatId, setBrowserHistory,
    } = read();
    if (workspaceTab !== "browser" || !browserEnabled || !activeChatId) return;
    void fetch(`/api/browser/history?chatId=${encodeURIComponent(activeChatId)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => { if (d?.history) setBrowserHistory(d.history); })
      .catch(() => undefined);
  }, dependencies);
}

type UseLoadDeviceHostnamesBindings = {
  authed: boolean | null;
  setRemoteHostnames: React.Dispatch<React.SetStateAction<Record<string, string>>>;
};
export function useLoadDeviceHostnames(read: () => UseLoadDeviceHostnamesBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      authed, setRemoteHostnames,
    } = read();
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
  }, dependencies);
}

type UseApplyWorkspaceUploadBindings = {
  activeChatIdRef: React.RefObject<string | null>;
  applyWorkspaceSaveResult: (chatId: string, workspace: import("@/server/db/types").WorkspaceItem) => void;
};
export function useApplyWorkspaceUpload(read: () => UseApplyWorkspaceUploadBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      activeChatIdRef, applyWorkspaceSaveResult,
    } = read();
    const complete = (event: Event) => {
      const detail = (event as CustomEvent<{ chatId: string; workspace: WorkspaceItem }>).detail;
      if (!detail || activeChatIdRef.current !== detail.chatId) return;
      applyWorkspaceSaveResult(detail.chatId, detail.workspace);
    };
    window.addEventListener("metis:workspace-upload-complete", complete);
    return () => window.removeEventListener("metis:workspace-upload-complete", complete);
  }, dependencies);
}

import { clientConfig } from "@/shared/contracts/client-config";
import type { ChatSessionState, TerminalTab, BrowserContext, Chat, WorkspaceItem } from "@/shared/contracts/chat-client";

export function normalizeWorkDirectory(value: string | undefined, defaultCwd = clientConfig.defaultCwd): string {
  const cwd = value?.trim();
  return cwd && cwd !== "workspace" ? cwd : defaultCwd;
}

export function normalizeWorkspaceTab(value: unknown): NonNullable<ChatSessionState["workspaceTab"]> {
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

export function isMobileChatViewport() {
  return typeof window !== "undefined" && window.matchMedia("(max-width: 767px)").matches;
}

export function workspaceOpenFromSession(sessionOpen: boolean | undefined) {
  return !isMobileChatViewport() && Boolean(sessionOpen);
}

export function normalizeTerminalTabs(session: ChatSessionState, defaultCwd: string): TerminalTab[] {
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

export function normalizeBrowserContext(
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

export function workspacesFromChat(chat: Pick<Chat, "workspaces" | "canvas">): WorkspaceItem[] {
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

export function mergeWorkspaceItems(current: WorkspaceItem[], workspace: WorkspaceItem) {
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

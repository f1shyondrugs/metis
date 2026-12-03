"use client";
import type { ChatSessionSnapshotState } from "@/features/chat/session/chat-session-snapshot-state";
import { createClientId } from "@/shared/contracts/client-id";
import { toast } from "sonner";
import { type WorkspaceDraftPatch } from "@/features/workspace/workspace-drafts";
import type { WorkspaceItem } from "@/shared/contracts/chat-client";
import { mergeWorkspaceItems } from "@/features/workspace/workspace-session";


type createWorkspaceDocumentActionsBindings = {
  workspaceCreatePendingRef: React.RefObject<boolean>;
  setCreatingWorkspace: React.Dispatch<React.SetStateAction<boolean>>;
  activeChatIdRef: React.RefObject<string | null>;
  ensureChatId: () => Promise<string | null>;
  chatCacheRef: React.RefObject<Map<string, import("@/shared/contracts/chat-client").ChatSnapshot>>;
  stateRef: React.RefObject<ChatSessionSnapshotState>;
  setWorkspaces: React.Dispatch<React.SetStateAction<import("@/server/db/store").WorkspaceItem[]>>;
  setActiveWorkspaceId: React.Dispatch<React.SetStateAction<string | null>>;
  setWorkspaceTab: React.Dispatch<React.SetStateAction<NonNullable<"canvas" | "plan" | "terminal" | "files" | "browser" | "desktops" | "monitor" | "team" | "memory" | "notes" | undefined>>>;
  setWorkspaceMounted: React.Dispatch<React.SetStateAction<boolean>>;
  setWorkspaceOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setActiveAttachment: React.Dispatch<React.SetStateAction<{ attachment: import("@/features/chat/transcript/chat-attachment-previews").ChatAttachment; chatId?: string | undefined; } | null>>;
  activeChatId: string | null;
  loadingChatId: string | null;
  workspaces: import("@/server/db/store").WorkspaceItem[];
  workspaceDraftSaver: { edit(chatId: string, workspace: import("@/server/db/store").WorkspaceItem, patch: import("@/features/workspace/workspace-drafts").WorkspaceDraftPatch): void; merge(chatId: string, server: import("@/server/db/store").WorkspaceItem, local?: import("@/server/db/store").WorkspaceItem | undefined): import("@/server/db/store").WorkspaceItem; discard(chatId: string, workspaceId: string): void; clear(): void; };
  workspaceListSaveTimerRef: React.RefObject<number | null>;
};
export function createWorkspaceDocumentActions({
  workspaceCreatePendingRef, setCreatingWorkspace, activeChatIdRef, ensureChatId, chatCacheRef,
  stateRef, setWorkspaces, setActiveWorkspaceId, setWorkspaceTab, setWorkspaceMounted, setWorkspaceOpen,
  setActiveAttachment, activeChatId, loadingChatId, workspaces, workspaceDraftSaver,
  workspaceListSaveTimerRef,
}: createWorkspaceDocumentActionsBindings) {

  async function createWorkspace(type: "canvas" | "plan", sourceUrl?: string) {
    if (workspaceCreatePendingRef.current) return;
    workspaceCreatePendingRef.current = true;
    setCreatingWorkspace(true);
    const startingChatId = activeChatIdRef.current;
    try {
      const chatId = startingChatId || await ensureChatId();
      if (!chatId) throw new Error("Could not create a chat.");
      if (activeChatIdRef.current !== chatId) return;
      const response = await fetch("/api/workspaces", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId, type, ...(sourceUrl ? { sourceUrl } : { requestId: createClientId() }) }),
      });
      const body = await response.json() as { workspace?: WorkspaceItem; error?: string };
      if (!response.ok || !body.workspace) throw new Error(body.error || "Could not create workspace.");
      if (activeChatIdRef.current !== chatId) {
        // The saved document remains in its source chat when navigation wins the race.
        chatCacheRef.current.delete(chatId);
        return;
      }
      const workspace = body.workspace;
      const next = mergeWorkspaceItems(stateRef.current.workspaces, workspace);
      stateRef.current.workspaces = next;
      setWorkspaces(next);
      setActiveWorkspaceId(workspace.id);
      setWorkspaceTab(type);
      setWorkspaceMounted(true);
      setWorkspaceOpen(true);
      setActiveAttachment(null);
    } finally {
      workspaceCreatePendingRef.current = false;
      setCreatingWorkspace(false);
    }
  }

  function updateWorkspaceDraft(workspaceId: string, patch: WorkspaceDraftPatch) {
    const chatId = activeChatId;
    if (!chatId || activeChatIdRef.current !== chatId || loadingChatId) return;
    const workspace = workspaces.find(item => item.id === workspaceId);
    if (!workspace) return;
    workspaceDraftSaver.edit(chatId, workspace, patch);
    setWorkspaces(current => activeChatIdRef.current !== chatId ? current : current.map(item =>
      item.id === workspaceId ? { ...item, ...patch, updatedAt: new Date().toISOString() } : item,
    ));
  }

  function saveWorkspaceList(chatId: string, next: WorkspaceItem[]) {
    void fetch(`/api/chats/${chatId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ workspaces: next }),
    }).then((response) => {
      if (!response.ok) throw new Error("Could not save workspaces.");
    }).catch((error) => {
      toast.error(error instanceof Error ? error.message : "Could not save workspaces.");
    });
  }

  function updateWorkspaceList(next: WorkspaceItem[]) {
    setWorkspaces(next);
    const chatId = activeChatIdRef.current;
    if (!chatId) return;
    if (workspaceListSaveTimerRef.current) {
      window.clearTimeout(workspaceListSaveTimerRef.current);
    }
    workspaceListSaveTimerRef.current = window.setTimeout(() => {
      workspaceListSaveTimerRef.current = null;
      saveWorkspaceList(chatId, next);
    }, 500);
  }

  function duplicateWorkspace(workspace: WorkspaceItem) {
    const timestamp = new Date().toISOString();
    const baseName = workspace.name.replace(/\s+\(\d+\)$/, "");
    const names = new Set(workspaces.map((item) => item.name.toLocaleLowerCase()));
    let copyName = `${baseName} copy`;
    let suffix = 2;
    while (names.has(copyName.toLocaleLowerCase())) copyName = `${baseName} copy ${suffix++}`;
    const copy = { ...workspace, id: createClientId(), name: copyName, createdAt: timestamp, updatedAt: timestamp, version: 1 };
    updateWorkspaceList([...workspaces, copy].slice(-20));
    setActiveWorkspaceId(copy.id);
    setWorkspaceTab(copy.type);
  }

  function deleteWorkspace(workspace: WorkspaceItem) {
    if (activeChatId && activeChatIdRef.current === activeChatId) workspaceDraftSaver.discard(activeChatId, workspace.id);
    const remaining = workspaces.filter((item) => item.id !== workspace.id);
    updateWorkspaceList(remaining);
    setActiveWorkspaceId(remaining.find((item) => item.type === workspace.type)?.id ?? null);
  }

  function focusWorkspaceTitle(workspace: WorkspaceItem) {
    setActiveWorkspaceId(workspace.id);
    setWorkspaceTab(workspace.type);
    window.setTimeout(() => {
      document.querySelector<HTMLInputElement>(`[aria-label="${workspace.type === "plan" ? "Plan" : "Canvas"} title"]`)?.focus();
    }, 0);
  }

  async function copyWorkspaceRaw(workspace: WorkspaceItem) {
    try {
      await navigator.clipboard.writeText(workspace.content);
      toast.success(`Raw ${workspace.type} content copied`);
    } catch {
      toast.error(`Could not copy ${workspace.type} content`);
    }
  }
  return { createWorkspace, updateWorkspaceDraft, saveWorkspaceList, updateWorkspaceList, duplicateWorkspace, deleteWorkspace, focusWorkspaceTitle, copyWorkspaceRaw };
}

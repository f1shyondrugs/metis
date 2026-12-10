"use client";
import { useCallback } from "react";
import type { WorkspaceItem } from "@/shared/contracts/chat-client";


type UseApplyWorkspaceSaveResultBindings = {
  workspaceDraftSaver: { edit(chatId: string, workspace: import("@/server/db/types").WorkspaceItem, patch: import("@/features/workspace/workspace-drafts").WorkspaceDraftPatch): void; merge(chatId: string, server: import("@/server/db/types").WorkspaceItem, local?: import("@/server/db/types").WorkspaceItem | undefined): import("@/server/db/types").WorkspaceItem; discard(chatId: string, workspaceId: string): void; clear(): void; };
  chatCacheRef: React.RefObject<Map<string, import("@/shared/contracts/chat-client").ChatSnapshot>>;
  activeChatIdRef: React.RefObject<string | null>;
  setWorkspaces: React.Dispatch<React.SetStateAction<import("@/server/db/types").WorkspaceItem[]>>;
};
export function useApplyWorkspaceSaveResult(read: () => UseApplyWorkspaceSaveResultBindings, dependencies: React.DependencyList) {
  const applyWorkspaceSaveResult = useCallback((chatId: string, workspace: WorkspaceItem) => {
    const {
      workspaceDraftSaver, chatCacheRef, activeChatIdRef, setWorkspaces,
    } = read();
    const merge = (current: WorkspaceItem[]) => current.map(item =>
      item.id === workspace.id ? workspaceDraftSaver.merge(chatId, workspace, item) : item,
    );
    const cached = chatCacheRef.current.get(chatId);
    if (cached) chatCacheRef.current.set(chatId, { ...cached, workspaces: merge(cached.workspaces ?? []) });
    if (activeChatIdRef.current === chatId) {
      setWorkspaces(current => activeChatIdRef.current === chatId ? merge(current) : current);
    }
  // The saver is created once and invokes this callback only after mounting.
  }, dependencies);
  return applyWorkspaceSaveResult;
}

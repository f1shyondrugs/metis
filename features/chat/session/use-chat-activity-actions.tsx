"use client";
import { useCallback } from "react";
import { shouldApplySnapshotVersion } from "@/shared/ui/ui-work-scheduling";
import type { Msg } from "@/shared/contracts/chat-client";
import { mergeMessages } from "@/features/chat/transcript/message-projection";
import { saveUnreadChatIds } from "@/features/chat/session/chat-navigation";


type UseApplyChatCheckpointBindings = {
  runtimeRef: React.RefObject<Map<string, import("@/shared/contracts/chat-client").ChatRuntime>>;
  setMessages: React.Dispatch<React.SetStateAction<import("@/shared/contracts/chat-client").Msg[]>>;
};
export function useApplyChatCheckpoint(read: () => UseApplyChatCheckpointBindings, dependencies: React.DependencyList) {
  const applyChatMessageCheckpoint = useCallback((chatId: string, incoming: Msg[], isCurrent: () => boolean, replaceIdle = false) => {
    const {
      runtimeRef, setMessages,
    } = read();
    // A React updater queued before the stream ended is still a live
    // checkpoint, even if React doesn't apply it until after the final delta.
    const queuedOwner = runtimeRef.current.get(chatId)?.assistantMessageId;
    setMessages(current => {
      if (!isCurrent()) return current;
      const liveOwner = runtimeRef.current.get(chatId)?.assistantMessageId ?? queuedOwner;
      return replaceIdle && !liveOwner ? incoming : mergeMessages(current, incoming, liveOwner);
    });
  }, dependencies);
  return applyChatMessageCheckpoint;
}

type UseAcceptServerSnapshotBindings = {
  serverSnapshotVersionRef: React.RefObject<Map<string, string>>;
};
export function useAcceptServerSnapshot(read: () => UseAcceptServerSnapshotBindings, dependencies: React.DependencyList) {
  const acceptServerSnapshot = useCallback((id: string, updatedAt?: string, skipUnchanged = false) => {
    const {
      serverSnapshotVersionRef,
    } = read();
    if (!updatedAt) return true;
    const previous = serverSnapshotVersionRef.current.get(id);
    if (!shouldApplySnapshotVersion(previous, updatedAt, skipUnchanged)) return false;
    serverSnapshotVersionRef.current.set(id, updatedAt);
    return true;
  }, dependencies);
  return acceptServerSnapshot;
}

type UseMarkChatUnreadBindings = {
  setUnreadChatIds: React.Dispatch<React.SetStateAction<string[]>>;
};
export function useMarkChatUnread(read: () => UseMarkChatUnreadBindings, dependencies: React.DependencyList) {
  const markUnread = useCallback((id: string) => {
    const {
      setUnreadChatIds,
    } = read();
    setUnreadChatIds((current) => {
      if (current.includes(id)) return current;
      const next = [...current, id];
      saveUnreadChatIds(next);
      return next;
    });
  }, dependencies);
  return markUnread;
}

type UseClearChatUnreadBindings = {
  renderedActivityRef: React.RefObject<Map<string, number>>;
  activeChatIdRef: React.RefObject<string | null>;
  acknowledgedActivityRef: React.RefObject<Map<string, number>>;
  setUnreadChatIds: React.Dispatch<React.SetStateAction<string[]>>;
  latestActivityRef: React.RefObject<Map<string, number>>;
  setChats: (value: import("@/server/db/store").ChatIndexEntry[] | ((current: import("@/server/db/store").ChatIndexEntry[]) => import("@/server/db/store").ChatIndexEntry[])) => void;
};
export function useClearChatUnread(read: () => UseClearChatUnreadBindings, dependencies: React.DependencyList) {
  const clearUnread = useCallback((id: string, savedRevision?: number) => {
    const {
      renderedActivityRef, activeChatIdRef, acknowledgedActivityRef, setUnreadChatIds,
      latestActivityRef, setChats,
    } = read();
    const revision = savedRevision === undefined ? renderedActivityRef.current.get(id) : savedRevision;
    if (document.hidden || activeChatIdRef.current !== id || revision === undefined) return;
    if ((acknowledgedActivityRef.current.get(id) ?? -1) >= revision) return;
    acknowledgedActivityRef.current.set(id, revision);
    setUnreadChatIds(current => {
      if ((latestActivityRef.current.get(id) ?? 0) > revision) return current;
      const next = current.filter(chatId => chatId !== id);
      saveUnreadChatIds(next);
      return next;
    });
    setChats(current => current.map(chat => chat.id === id && (chat.activityRevision ?? 0) <= revision
      ? { ...chat, unread: false, readRevision: revision, badge: undefined } : chat));
    void fetch(`/api/chats/${id}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ readRevision: revision, badge: null }),
    }).then(response => {
      if (!response.ok && acknowledgedActivityRef.current.get(id) === revision) acknowledgedActivityRef.current.delete(id);
    }).catch(() => { if (acknowledgedActivityRef.current.get(id) === revision) acknowledgedActivityRef.current.delete(id); });
  }, dependencies);
  return clearUnread;
}

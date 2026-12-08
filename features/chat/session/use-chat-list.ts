"use client";

import { useEffect, useMemo, useSyncExternalStore } from "react";
import { ChatListClient } from "@/features/chat/session/chat-list-client";

export function useChatList(enabled: boolean, projectId: string | null, activeId: string | null, accountId?: string) {
  const client = useMemo(() => new ChatListClient(), [enabled, projectId, accountId]);
  const state = useSyncExternalStore(client.subscribe, client.getSnapshot, client.getSnapshot);
  useEffect(() => {
    client.configure(enabled, projectId, activeId, accountId);
  }, [client, enabled, projectId, activeId, accountId]);
  useEffect(() => {
    if (!enabled) return;
    const invalidate = () => { void client.refresh(); };
    window.addEventListener("metis:projects-changed", invalidate);
    window.addEventListener("metis:chats-changed", invalidate);
    return () => {
      window.removeEventListener("metis:projects-changed", invalidate);
      window.removeEventListener("metis:chats-changed", invalidate);
    };
  }, [client, enabled]);
  useEffect(() => () => client.dispose(), [client]);
  return { ...state, loadChildren: client.loadChildren, setChats: client.setChats, refresh: client.refresh, loadMore: client.loadMore };
}

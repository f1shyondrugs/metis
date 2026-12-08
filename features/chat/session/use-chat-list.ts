"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { ChatListClient } from "@/features/chat/session/chat-list-client";

export function useChatList(enabled: boolean, projectId: string | null, activeId: string | null) {
  const [client] = useState(() => new ChatListClient());
  const state = useSyncExternalStore(client.subscribe, client.getSnapshot, client.getSnapshot);
  useEffect(() => {
    client.configure(enabled, projectId, activeId);
  }, [client, enabled, projectId, activeId]);
  useEffect(() => () => client.dispose(), [client]);
  return { ...state, loadChildren: client.loadChildren, setChats: client.setChats, refresh: client.refresh, loadMore: client.loadMore };
}

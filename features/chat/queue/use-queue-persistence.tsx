"use client";
import { useEffect } from "react";


type UsePersistCurrentQueueBindings = {
  activeChatId: string | null;
  isDraft: boolean;
  loadingChatId: string | null;
  queuedMessages: import("@/shared/contracts/chat-client").QueuedMessage[];
  persistQueuedFollowUps: (chatId: string | null, items: import("@/shared/contracts/chat-client").QueuedMessage[], keepalive?: boolean) => void;
};
export function usePersistCurrentQueue(read: () => UsePersistCurrentQueueBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      activeChatId, isDraft, loadingChatId, queuedMessages, persistQueuedFollowUps,
    } = read();
    if (!activeChatId || isDraft || loadingChatId || !queuedMessages.length) return;
    const timer = window.setTimeout(() => persistQueuedFollowUps(activeChatId, queuedMessages), 400);
    return () => window.clearTimeout(timer);
  }, dependencies);
}

type UseSaveFollowUpQueueBindings = {
  activeChatIdRef: React.RefObject<string | null>;
  queuedMessages: import("@/shared/contracts/chat-client").QueuedMessage[];
  persistQueuedFollowUps: (chatId: string | null, items: import("@/shared/contracts/chat-client").QueuedMessage[], keepalive?: boolean) => void;
  activeChatId: string | null;
};
export function useSaveFollowUpQueue(read: () => UseSaveFollowUpQueueBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      activeChatIdRef, queuedMessages, persistQueuedFollowUps, activeChatId,
    } = read();
    if (!activeChatIdRef.current || !queuedMessages.length) return;
    persistQueuedFollowUps(activeChatId, queuedMessages);
  }, dependencies);
}

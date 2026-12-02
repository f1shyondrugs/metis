"use client";

import { useState, useCallback, useRef } from "react";
import type { ChatQueueState, ChatQueueUpdate } from "@/features/chat/queue/queue-client";
import type { QueuedMessage } from "@/shared/contracts/chat-client";
import { updateChatQueue } from "@/features/chat/queue/queue-client";

export function useChatQueue({ activeChatId }: {
  activeChatId: string | null;
}) {
  const [queuedState, setQueuedState] = useState<ChatQueueState<QueuedMessage>>({ chatId: null, messages: [] });
  const queuedMessages = queuedState.chatId === activeChatId ? queuedState.messages : [];
  const setQueuedMessages = useCallback((update: ChatQueueUpdate<QueuedMessage>) => {
    setQueuedState((current) => updateChatQueue(current, activeChatId, update));
  }, [activeChatId]);
  const [draggedQueueId, setDraggedQueueId] = useState<string | null>(null);
  const [dragOverQueueId, setDragOverQueueId] = useState<string | null>(null);
  const queueDrainBlockedRef = useRef(false);
  const queuedSendRef = useRef<Set<string>>(new Set());
  return {
    queuedState,
    queuedMessages,
    setQueuedState,
    queueDrainBlockedRef,
    queuedSendRef,
    setQueuedMessages,
    draggedQueueId,
    setDragOverQueueId,
    setDraggedQueueId,
    dragOverQueueId,
  };
}

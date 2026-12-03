"use client";
import type { ChatSessionSnapshotState } from "@/features/chat/session/chat-session-snapshot-state";
import { useCallback } from "react";
import { anchoredTranscriptScrollTop } from "@/features/chat/session/chat-scroll";
import type { ChatPage } from "@/shared/contracts/chat-client";
import { mapApiMessages, prependMessages } from "@/features/chat/transcript/message-projection";
import { fetchReadWithRetry, CHAT_MESSAGE_LOAD_LIMIT } from "@/features/chat/session/chat-navigation";


type UseLoadEarlierMessagesBindings = {
  activeChatIdRef: React.RefObject<string | null>;
  messagesScrollRef: React.RefObject<HTMLDivElement | null>;
  hasEarlierMessages: boolean;
  earlierMessagesRequestRef: React.RefObject<AbortController | null>;
  enteringChatRef: React.RefObject<boolean>;
  setLoadingEarlierMessages: React.Dispatch<React.SetStateAction<boolean>>;
  setEarlierMessagesError: React.Dispatch<React.SetStateAction<boolean>>;
  messageOffset: number;
  stateRef: React.RefObject<ChatSessionSnapshotState>;
  earlierMessagesAnchorRef: React.RefObject<{ node: HTMLElement; top: number; root: HTMLDivElement; } | null>;
  setMessages: React.Dispatch<React.SetStateAction<import("@/shared/contracts/chat-client").Msg[]>>;
  setMessageOffset: React.Dispatch<React.SetStateAction<number>>;
  setHasEarlierMessages: React.Dispatch<React.SetStateAction<boolean>>;
  lastMessageScrollTopRef: React.RefObject<number>;
};
export function useLoadEarlierMessages(read: () => UseLoadEarlierMessagesBindings, dependencies: React.DependencyList) {
  const loadEarlierMessages = useCallback(async () => {
    const {
      activeChatIdRef, messagesScrollRef, hasEarlierMessages, earlierMessagesRequestRef,
      enteringChatRef, setLoadingEarlierMessages, setEarlierMessagesError, messageOffset, stateRef,
      earlierMessagesAnchorRef, setMessages, setMessageOffset, setHasEarlierMessages,
      lastMessageScrollTopRef,
    } = read();
    const id = activeChatIdRef.current;
    const el = messagesScrollRef.current;
    if (!id || !el || !hasEarlierMessages || earlierMessagesRequestRef.current) return;
    if (enteringChatRef.current) return;
    const controller = new AbortController();
    earlierMessagesRequestRef.current = controller;
    setLoadingEarlierMessages(true);
    setEarlierMessagesError(false);
    try {
      const nextOffset = messageOffset + CHAT_MESSAGE_LOAD_LIMIT;
      const before=stateRef.current.messages.find(message=>message.historyPosition!==undefined)?.historyPosition;
      const cursor=before===undefined ? `messageOffset=${nextOffset}` : `messageBefore=${before}`;
      const res = await fetchReadWithRetry(
        `/api/chats/${id}?messageLimit=${CHAT_MESSAGE_LOAD_LIMIT}&${cursor}`,
        { cache: "no-store", signal: controller.signal },
      );
      if (!res.ok) throw new Error("Could not load older messages");
      const data = (await res.json()) as ChatPage;
      if (controller.signal.aborted || activeChatIdRef.current !== id) return;
      const olderMessages = mapApiMessages(data.chat.messages);
      // Measure when the response arrives: the user may scroll while it loads.
      const previousHeight = el.scrollHeight;
      const previousTop = el.scrollTop;
      const viewportTop = el.getBoundingClientRect().top;
      const anchor = Array.from(el.querySelectorAll<HTMLElement>("[data-message-id]"))
        .find((node) => node.getBoundingClientRect().bottom > viewportTop);
      const anchorTop = anchor?.getBoundingClientRect().top;
      earlierMessagesAnchorRef.current = anchor && anchorTop !== undefined ? { node: anchor, top: anchorTop, root: el } : null;
      setMessages((current) => prependMessages(current, olderMessages));
      setMessageOffset(data.messageOffset ?? nextOffset);
      setHasEarlierMessages(Boolean(data.hasEarlierMessages));
      const restoreReadingPosition = (remainingFrames: number) => {
        if (controller.signal.aborted || activeChatIdRef.current !== id || messagesScrollRef.current !== el) return;
        // Offscreen rows use content-visibility and estimated heights. Track a
        // visible row across the prepend, then settle the next layout frames.
        el.scrollTop = anchor?.isConnected && anchorTop !== undefined
          ? anchoredTranscriptScrollTop(el.scrollTop, anchor.getBoundingClientRect().top, anchorTop)
          : previousTop + el.scrollHeight - previousHeight;
        lastMessageScrollTopRef.current = el.scrollTop;
        if (remainingFrames > 0 && anchor?.isConnected) window.requestAnimationFrame(() => restoreReadingPosition(remainingFrames - 1));
      };
      window.requestAnimationFrame(() => restoreReadingPosition(2));
    } catch {
      if (!controller.signal.aborted && activeChatIdRef.current === id) setEarlierMessagesError(true);
    } finally {
      if (earlierMessagesRequestRef.current === controller) {
        earlierMessagesRequestRef.current = null;
        setLoadingEarlierMessages(false);
      }
    }
  }, dependencies);
  return loadEarlierMessages;
}

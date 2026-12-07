"use client";
import type { ChatSessionSnapshotState } from "@/features/chat/session/chat-session-snapshot-state";
import { useCallback } from "react";
import { flushSync } from "react-dom";
import { captureTranscriptReadingAnchor, restoreTranscriptReadingAnchor, waitForTranscriptInputToSettle, type TranscriptReadingAnchor } from "@/features/chat/session/chat-scroll";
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
  earlierMessagesAnchorRef: React.RefObject<TranscriptReadingAnchor | null>;
  userScrollInputRef: React.RefObject<boolean>;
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
      lastMessageScrollTopRef, userScrollInputRef,
    } = read();
    const id = activeChatIdRef.current;
    const el = messagesScrollRef.current;
    if (!id || !el || !hasEarlierMessages || earlierMessagesRequestRef.current) return;
    if (enteringChatRef.current) return;
    const controller = new AbortController();
    earlierMessagesRequestRef.current = controller;
    let lastScroll = -Infinity;
    const noteScroll = () => { lastScroll = performance.now(); };
    el.addEventListener("scroll", noteScroll, { passive: true });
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
      const isCurrent = () => !controller.signal.aborted && activeChatIdRef.current === id
        && messagesScrollRef.current === el && el.isConnected;
      await waitForTranscriptInputToSettle(() => isCurrent() && userScrollInputRef.current, () => lastScroll, controller.signal);
      if (!isCurrent()) return;

      // Capture immediately before the commit, not before the network or a
      // deferred React update. Correct once before the browser can paint.
      const anchor = captureTranscriptReadingAnchor(el);
      earlierMessagesAnchorRef.current = anchor;
      flushSync(() => {
        setMessages(current => prependMessages(current, olderMessages));
        setMessageOffset(data.messageOffset ?? nextOffset);
        setHasEarlierMessages(Boolean(data.hasEarlierMessages));
      });
      if (anchor && earlierMessagesAnchorRef.current === anchor && !restoreTranscriptReadingAnchor(anchor)) {
        earlierMessagesAnchorRef.current = null;
      }
      lastMessageScrollTopRef.current = el.scrollTop;
    } catch {
      if (!controller.signal.aborted && activeChatIdRef.current === id) setEarlierMessagesError(true);
    } finally {
      el.removeEventListener("scroll", noteScroll);
      if (earlierMessagesRequestRef.current === controller) {
        earlierMessagesRequestRef.current = null;
        setLoadingEarlierMessages(false);
      }
    }
  }, dependencies);
  return loadEarlierMessages;
}

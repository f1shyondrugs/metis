"use client";
import { useEffect, useLayoutEffect } from "react";
import { restoreTranscriptReadingAnchor, pinScrollTop, shouldPinOpenedChat, shouldLoadEarlierMessages, transcriptScrollAction, type TranscriptReadingAnchor } from "@/features/chat/session/chat-scroll";


type UseReplyModifierBindings = {
  setReplyModifierHeld: React.Dispatch<React.SetStateAction<boolean>>;
};
export function useReplyModifier(read: () => UseReplyModifierBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      setReplyModifierHeld,
    } = read();
    const updateModifier = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Control" || event.key === "Meta") setReplyModifierHeld(true);
    };
    const clearModifier = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Control" || event.key === "Meta") setReplyModifierHeld(false);
    };
    const clearOnBlur = () => setReplyModifierHeld(false);
    window.addEventListener("keydown", updateModifier);
    window.addEventListener("keyup", clearModifier);
    window.addEventListener("blur", clearOnBlur);
    return () => {
      window.removeEventListener("keydown", updateModifier);
      window.removeEventListener("keyup", clearModifier);
      window.removeEventListener("blur", clearOnBlur);
    };
  }, dependencies);
}

type UseAbortOldTranscriptPageBindings = {
  earlierMessagesRequestRef: React.RefObject<AbortController | null>;
  setLoadingEarlierMessages: React.Dispatch<React.SetStateAction<boolean>>;
  setEarlierMessagesError: React.Dispatch<React.SetStateAction<boolean>>;
  earlierMessagesAnchorRef: React.RefObject<TranscriptReadingAnchor | null>;
};
export function useAbortOldTranscriptPage(read: () => UseAbortOldTranscriptPageBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      earlierMessagesRequestRef, setLoadingEarlierMessages, setEarlierMessagesError,
      earlierMessagesAnchorRef,
    } = read();
    earlierMessagesRequestRef.current?.abort();
    earlierMessagesRequestRef.current = null;
    setLoadingEarlierMessages(false);
    setEarlierMessagesError(false);
    earlierMessagesAnchorRef.current = null;
    return () => { earlierMessagesRequestRef.current?.abort(); };
  }, dependencies);
}

type UseFocusMessageEditBindings = {
  editingMessageId: string | null;
  editTextareaRef: React.RefObject<HTMLTextAreaElement | null>;
};
export function useFocusMessageEdit(read: () => UseFocusMessageEditBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      editingMessageId, editTextareaRef,
    } = read();
    if (!editingMessageId) return;
    const frame = requestAnimationFrame(() => {
      editTextareaRef.current?.focus();
      editTextareaRef.current?.select();
    });
    return () => cancelAnimationFrame(frame);
  }, dependencies);
}

type UseCaptureTranscriptSelectionBindings = {
  messagesScrollRef: React.RefObject<HTMLDivElement | null>;
  swipeRef: React.RefObject<{ x: number; y: number; ignored: boolean; } | null>;
  setSelectionAction: React.Dispatch<React.SetStateAction<{ text: string; x: number; y: number; } | null>>;
};
export function useCaptureTranscriptSelection(read: () => UseCaptureTranscriptSelectionBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      messagesScrollRef, swipeRef, setSelectionAction,
    } = read();
    const handleSelectionChange = () => {
      const selection = window.getSelection();
      const node = selection?.anchorNode;
      const hasSelection = Boolean(
        selection &&
          !selection.isCollapsed &&
          selection.toString().trim() &&
          node &&
          messagesScrollRef.current?.contains(node),
      );
      if (hasSelection && swipeRef.current) {
        swipeRef.current.ignored = true;
      }
      if (!hasSelection) setSelectionAction(null);
    };

    document.addEventListener("selectionchange", handleSelectionChange);
    return () => {
      document.removeEventListener("selectionchange", handleSelectionChange);
    };
  }, dependencies);
}

type UseObserveTranscriptStartBindings = {
  messagesScrollRef: React.RefObject<HTMLDivElement | null>;
  earlierMessagesSentinelRef: React.RefObject<HTMLDivElement | null>;
  earlierMessagesError: boolean;
  hasEarlierMessages: boolean;
  earlierMessagesRequestRef: React.RefObject<AbortController | null>;
  enteringChatRef: React.RefObject<boolean>;
  userDetachedFromBottomRef: React.RefObject<boolean>;
  loadEarlierMessagesRef: React.RefObject<() => Promise<void>>;
};
export function useObserveTranscriptStart(read: () => UseObserveTranscriptStartBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      messagesScrollRef, earlierMessagesSentinelRef, earlierMessagesError, hasEarlierMessages,
      earlierMessagesRequestRef, enteringChatRef, userDetachedFromBottomRef, loadEarlierMessagesRef,
    } = read();
    const root = messagesScrollRef.current;
    const sentinel = earlierMessagesSentinelRef.current;
    if (!root || !sentinel || earlierMessagesError) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting && shouldLoadEarlierMessages({
        scrollTop: root.scrollTop,
        hasEarlierMessages,
        loading: Boolean(earlierMessagesRequestRef.current),
        enteringChat: enteringChatRef.current,
        userDetached: userDetachedFromBottomRef.current,
      })) void loadEarlierMessagesRef.current();
    }, { root, threshold: 0 });
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, dependencies);
}

type UseResetTranscriptScrollBindings = {
  setShowScrollDown: React.Dispatch<React.SetStateAction<boolean>>;
  notifiedPlanRef: React.RefObject<Set<string>>;
  enteringChatRef: React.RefObject<boolean>;
  stickToBottomRef: React.RefObject<boolean>;
  userDetachedFromBottomRef: React.RefObject<boolean>;
  userScrollInputRef: React.RefObject<boolean>;
};
export function useResetTranscriptScroll(read: () => UseResetTranscriptScrollBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      setShowScrollDown, notifiedPlanRef, enteringChatRef, stickToBottomRef, userDetachedFromBottomRef,
      userScrollInputRef,
    } = read();
    setShowScrollDown(false);
    notifiedPlanRef.current.clear();
    enteringChatRef.current = true;
    stickToBottomRef.current = true;
    userDetachedFromBottomRef.current = false;
    userScrollInputRef.current = false;
  }, dependencies);
}

type UsePinInitialTranscriptBindings = {
  messagesScrollRef: React.RefObject<HTMLDivElement | null>;
  enteringChatRef: React.RefObject<boolean>;
  userDetachedFromBottomRef: React.RefObject<boolean>;
  userScrollInputRef: React.RefObject<boolean>;
  stickToBottomRef: React.RefObject<boolean>;
  programmaticScrollRef: React.RefObject<boolean>;
  programmaticUntilRef: React.RefObject<number>;
  lastMessageScrollTopRef: React.RefObject<number>;
  loadingChatId: string | null;
};
export function usePinInitialTranscript(read: () => UsePinInitialTranscriptBindings, dependencies: React.DependencyList) {
  useLayoutEffect(() => {
    const {
      messagesScrollRef, enteringChatRef, userDetachedFromBottomRef, userScrollInputRef,
      stickToBottomRef, programmaticScrollRef, programmaticUntilRef, lastMessageScrollTopRef,
      loadingChatId,
    } = read();
    const el = messagesScrollRef.current;
    if (!el) return;
    const pinMessagesToBottom = () => {
      const node = messagesScrollRef.current;
      if (!node) return;
      if (!shouldPinOpenedChat({
        enteringChat: enteringChatRef.current,
        userDetached: userDetachedFromBottomRef.current,
        userScrollInput: userScrollInputRef.current,
        stickToBottom: stickToBottomRef.current,
      })) return;
      programmaticScrollRef.current = true;
      programmaticUntilRef.current = performance.now() + 160;
      node.scrollTop = pinScrollTop(node.scrollHeight, node.clientHeight);
      lastMessageScrollTopRef.current = node.scrollTop;
    };
    pinMessagesToBottom();
    const frame = window.requestAnimationFrame(() => {
      pinMessagesToBottom();
      programmaticScrollRef.current = false;
      if (loadingChatId) return;
      enteringChatRef.current = false;
    });
    return () => window.cancelAnimationFrame(frame);
  }, dependencies);
}

type UseTrackTranscriptScrollBindings = {
  messagesScrollRef: React.RefObject<HTMLDivElement | null>;
  lastMessageScrollTopRef: React.RefObject<number>;
  userScrollInputRef: React.RefObject<boolean>;
  programmaticScrollRef: React.RefObject<boolean>;
  programmaticUntilRef: React.RefObject<number>;
  earlierMessagesAnchorRef: React.RefObject<TranscriptReadingAnchor | null>;
  userScrollInputTimerRef: React.RefObject<number | null>;
  userDetachedFromBottomRef: React.RefObject<boolean>;
  enteringChatRef: React.RefObject<boolean>;
  stickToBottomRef: React.RefObject<boolean>;
  expandFromBottomRef: React.RefObject<number>;
  setShowScrollDown: React.Dispatch<React.SetStateAction<boolean>>;
  loadEarlierMessagesRef: React.RefObject<() => Promise<void>>;
};
export function useTrackTranscriptScroll(read: () => UseTrackTranscriptScrollBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      messagesScrollRef, lastMessageScrollTopRef, userScrollInputRef, programmaticScrollRef,
      programmaticUntilRef, earlierMessagesAnchorRef, userScrollInputTimerRef,
      userDetachedFromBottomRef, enteringChatRef, stickToBottomRef, expandFromBottomRef,
      setShowScrollDown, loadEarlierMessagesRef,
    } = read();
    const el = messagesScrollRef.current;
    if (!el) return;
    lastMessageScrollTopRef.current = el.scrollTop;
    const AT_BOTTOM_PX = 24;
    const SHOW_JUMP_PX = 80;
    const distanceFromBottom = () => el.scrollHeight - el.scrollTop - el.clientHeight;
    const isProgrammaticScroll = () =>
      !userScrollInputRef.current
      && (programmaticScrollRef.current || performance.now() < programmaticUntilRef.current);
    const markProgrammaticScroll = () => {
      programmaticScrollRef.current = true;
      programmaticUntilRef.current = performance.now() + 160;
      window.requestAnimationFrame(() => {
        programmaticScrollRef.current = false;
      });
    };
    const markUserScrollInput = () => {
      earlierMessagesAnchorRef.current = null;
      userScrollInputRef.current = true;
      if (userScrollInputTimerRef.current) window.clearTimeout(userScrollInputTimerRef.current);
      userScrollInputTimerRef.current = window.setTimeout(() => {
        userScrollInputRef.current = false;
      }, 180);
    };
    const pinIfStuckToBottom = () => {
      const anchor = earlierMessagesAnchorRef.current;
      if (anchor?.root === el && userDetachedFromBottomRef.current) {
        if (userScrollInputRef.current || !restoreTranscriptReadingAnchor(anchor)) earlierMessagesAnchorRef.current = null;
        lastMessageScrollTopRef.current = el.scrollTop;
        return;
      }
      if (!shouldPinOpenedChat({
        enteringChat: enteringChatRef.current,
        userDetached: userDetachedFromBottomRef.current,
        userScrollInput: userScrollInputRef.current,
        stickToBottom: stickToBottomRef.current,
      })) return;
      const nextTop = pinScrollTop(el.scrollHeight, el.clientHeight);
      if (Math.abs(el.scrollTop - nextTop) < 1) return;
      markProgrammaticScroll();
      el.scrollTop = nextTop;
      lastMessageScrollTopRef.current = el.scrollTop;
    };
    let pinFrame = 0;
    const schedulePinIfStuckToBottom = () => {
      if (pinFrame) return;
      pinFrame = window.requestAnimationFrame(() => {
        pinFrame = 0;
        pinIfStuckToBottom();
      });
    };
    const detachFromBottom = () => {
      enteringChatRef.current = false;
      userDetachedFromBottomRef.current = true;
      stickToBottomRef.current = false;
      expandFromBottomRef.current = distanceFromBottom();
      setShowScrollDown(true);
    };
    const attachToBottom = () => {
      earlierMessagesAnchorRef.current = null;
      userDetachedFromBottomRef.current = false;
      stickToBottomRef.current = true;
      setShowScrollDown(false);
    };
    const updateScrollState = () => {
      const distance = distanceFromBottom();
      const atBottom = distance <= AT_BOTTOM_PX;
      const nearBottom = distance < SHOW_JUMP_PX;
      const previousTop = lastMessageScrollTopRef.current;
      const anchor = earlierMessagesAnchorRef.current;
      if (anchor?.root === el && Math.abs(el.scrollTop - anchor.lastScrollTop) > 1) earlierMessagesAnchorRef.current = null;
      const scrolledUp = el.scrollTop + 1 < previousTop;
      const scrolledDown = el.scrollTop > previousTop + 1;
      lastMessageScrollTopRef.current = el.scrollTop;
      const layoutResetToTop =
        !userScrollInputRef.current
        && el.scrollTop < 8
        && previousTop > 80
        && el.scrollHeight > el.clientHeight + 80;
      const action = transcriptScrollAction({
        enteringChat: enteringChatRef.current,
        userScrollInput: userScrollInputRef.current,
        userDetached: userDetachedFromBottomRef.current,
        scrolledUp,
        scrolledDown,
        atBottom,
        nearBottom,
        layoutResetToTop,
        stickToBottom: stickToBottomRef.current,
      });
      if (action === "pin") {
        attachToBottom();
        pinIfStuckToBottom();
        return;
      }
      if (action === "detach") {
        detachFromBottom();
        if (el.scrollTop < 80) void loadEarlierMessagesRef.current();
        return;
      }
      if (isProgrammaticScroll()) {
        return;
      }
      if (el.scrollTop < 80 && userDetachedFromBottomRef.current) void loadEarlierMessagesRef.current();
      if (action === "attach") {
        attachToBottom();
      }
    };
    const suspendAutoScrollOnWheel = (event: WheelEvent) => {
      markUserScrollInput();
      if (event.deltaY >= 0) return;
      detachFromBottom();
      if (el.scrollTop < 80) void loadEarlierMessagesRef.current();
    };
    let lastTouchY: number | null = null;
    const markPointerAsUserScroll = () => {
      markUserScrollInput();
    };
    const onTouchStart = (event: TouchEvent) => {
      markUserScrollInput();
      lastTouchY = event.touches[0]?.clientY ?? null;
    };
    const suspendAutoScrollOnTouch = (event: TouchEvent) => {
      markUserScrollInput();
      const y = event.touches[0]?.clientY;
      if (y == null || lastTouchY == null) return;
      if (y > lastTouchY + 2) detachFromBottom();
      lastTouchY = y;
    };
    const onScrollKey = (event: globalThis.KeyboardEvent) => {
      if (["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "].includes(event.key)) markUserScrollInput();
    };
    el.addEventListener("keydown", onScrollKey);
    el.addEventListener("scroll", updateScrollState, { passive: true });
    el.addEventListener("wheel", suspendAutoScrollOnWheel, { passive: true });
    el.addEventListener("touchstart", onTouchStart, { passive: true });
    el.addEventListener("touchmove", suspendAutoScrollOnTouch, { passive: true });
    el.addEventListener("pointerdown", markPointerAsUserScroll, { passive: true });
    const inner = el.firstElementChild;
    const observer = new ResizeObserver(schedulePinIfStuckToBottom);
    if (inner) observer.observe(inner);
    observer.observe(el);
    const frame = window.requestAnimationFrame(pinIfStuckToBottom);
    return () => {
      el.removeEventListener("keydown", onScrollKey);
      el.removeEventListener("scroll", updateScrollState);
      el.removeEventListener("wheel", suspendAutoScrollOnWheel);
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", suspendAutoScrollOnTouch);
      el.removeEventListener("pointerdown", markPointerAsUserScroll);
      observer.disconnect();
      window.cancelAnimationFrame(frame);
      if (pinFrame) window.cancelAnimationFrame(pinFrame);
      if (userScrollInputTimerRef.current) window.clearTimeout(userScrollInputTimerRef.current);
    };
  }, dependencies);
}

type UseFollowTranscriptWhilePinnedBindings = {
  messagesScrollRef: React.RefObject<HTMLDivElement | null>;
  showScrollDown: boolean;
  transcriptWasPinnedRef: React.RefObject<boolean>;
  expandFromBottomRef: React.RefObject<number>;
};
export function useFollowTranscriptWhilePinned(read: () => UseFollowTranscriptWhilePinnedBindings, dependencies: React.DependencyList) {
  useLayoutEffect(() => {
    const {
      messagesScrollRef, showScrollDown, transcriptWasPinnedRef, expandFromBottomRef,
    } = read();
    const el = messagesScrollRef.current;
    const pinned = !showScrollDown;
    if (el && transcriptWasPinnedRef.current && !pinned) {
      const fromBottom = expandFromBottomRef.current;
      el.scrollTop = Math.max(0, el.scrollHeight - el.clientHeight - fromBottom);
    }
    transcriptWasPinnedRef.current = pinned;
  }, dependencies);
}

type UseRevealHighlightedMessageBindings = {
  highlightedMessageId: string | null;
  setHighlightedMessageId: React.Dispatch<React.SetStateAction<string | null>>;
};
export function useRevealHighlightedMessage(read: () => UseRevealHighlightedMessageBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      highlightedMessageId, setHighlightedMessageId,
    } = read();
    if (!highlightedMessageId) return;
    const frame = window.requestAnimationFrame(() => {
      const element = document.querySelector<HTMLElement>(
        `[data-message-id="${CSS.escape(highlightedMessageId)}"]`,
      );
      element?.scrollIntoView({ behavior: "smooth", block: "center" });
      setTimeout(() => setHighlightedMessageId(null), 1800);
    });
    return () => window.cancelAnimationFrame(frame);
  }, dependencies);
}

type UseClearTranscriptQuoteHighlightBindings = {
  quoteHighlightCleanup: React.RefObject<(() => void) | null>;
};
export function useClearTranscriptQuoteHighlight(read: () => UseClearTranscriptQuoteHighlightBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      quoteHighlightCleanup,
    } = read();
    return (() => quoteHighlightCleanup.current?.());
  }, dependencies);
}

type UseTranscriptFindMatchesBindings = {
  findOpen: boolean;
  findQuery: string;
  setFindMatchCount: React.Dispatch<React.SetStateAction<number>>;
  findMatchIndex: number;
  setFindMatchIndex: React.Dispatch<React.SetStateAction<number>>;
};
export function useTranscriptFindMatches(read: () => UseTranscriptFindMatchesBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      findOpen, findQuery, setFindMatchCount, findMatchIndex, setFindMatchIndex,
    } = read();
    if (!findOpen || !findQuery.trim()) {
      setFindMatchCount(0);
      return;
    }
    const query = findQuery.trim();
    const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const pattern = new RegExp(escaped, "gi");
    const marks: HTMLElement[] = [];
    const articles = document.querySelectorAll<HTMLElement>("[data-message-id]");

    articles.forEach((article) => {
      const walker = document.createTreeWalker(article, NodeFilter.SHOW_TEXT);
      const textNodes: Text[] = [];
      let node: Node | null;
      while ((node = walker.nextNode())) {
        if (node.parentElement?.closest("button, textarea, input, [data-chat-find-ignore]")) continue;
        if (node.textContent?.match(pattern)) textNodes.push(node as Text);
      }
      textNodes.forEach((textNode) => {
        const text = textNode.textContent || "";
        pattern.lastIndex = 0;
        let lastIndex = 0;
        const fragment = document.createDocumentFragment();
        let match: RegExpExecArray | null;
        while ((match = pattern.exec(text))) {
          fragment.append(document.createTextNode(text.slice(lastIndex, match.index)));
          const mark = document.createElement("mark");
          mark.dataset.chatFindMatch = "true";
          mark.className = "rounded-sm bg-amber-300/60 px-0.5 text-inherit dark:bg-amber-400/40";
          mark.textContent = match[0];
          fragment.append(mark);
          marks.push(mark);
          lastIndex = match.index + match[0].length;
        }
        fragment.append(document.createTextNode(text.slice(lastIndex)));
        textNode.replaceWith(fragment);
      });
    });
    setFindMatchCount(marks.length);
    if (findMatchIndex >= marks.length) setFindMatchIndex(Math.max(0, marks.length - 1));
    marks.forEach((mark, index) => {
      if (index === findMatchIndex) {
        mark.classList.add("bg-primary", "text-primary-foreground");
        mark.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    });
    return () => {
      document.querySelectorAll<HTMLElement>("[data-chat-find-match]").forEach((mark) => {
        mark.replaceWith(document.createTextNode(mark.textContent || ""));
      });
    };
  }, dependencies);
}

export type TranscriptScrollAction = "pin" | "detach" | "attach" | "ignore";

export function pinScrollTop(scrollHeight: number, clientHeight: number) {
  return Math.max(0, scrollHeight - clientHeight);
}

export function shouldPinOpenedChat(options: {
  enteringChat: boolean;
  userDetached: boolean;
  userScrollInput: boolean;
  stickToBottom: boolean;
}) {
  if (options.userDetached && !options.enteringChat) return false;
  if (options.userScrollInput && !options.enteringChat) return false;
  return options.enteringChat || options.stickToBottom;
}

export function transcriptScrollAction(options: {
  enteringChat: boolean;
  userScrollInput: boolean;
  userDetached: boolean;
  scrolledUp: boolean;
  scrolledDown: boolean;
  atBottom: boolean;
  nearBottom: boolean;
  layoutResetToTop: boolean;
  stickToBottom: boolean;
}): TranscriptScrollAction {
  if (options.layoutResetToTop && (options.stickToBottom || !options.userDetached)) {
    return "pin";
  }
  if (options.scrolledUp && !options.layoutResetToTop) {
    if (options.userScrollInput) return "detach";
    if (options.enteringChat || options.stickToBottom) return "pin";
    return "detach";
  }
  if (options.enteringChat && !options.userDetached && !options.userScrollInput) {
    return "pin";
  }
  if (options.userDetached) {
    if (options.userScrollInput && options.scrolledDown && options.atBottom) return "attach";
    return "ignore";
  }
  if (options.atBottom) return "attach";
  if (!options.nearBottom) {
    if (!options.userScrollInput && (options.stickToBottom || options.enteringChat)) return "pin";
    return "detach";
  }
  return "ignore";
}

export const PINNED_TRANSCRIPT_MESSAGE_LIMIT = 40;

export function visibleTranscriptMessages<T>(
  messages: T[],
  pinnedToBottom: boolean,
  limit = PINNED_TRANSCRIPT_MESSAGE_LIMIT,
): T[] {
  if (!pinnedToBottom || messages.length <= limit) return messages;
  return messages.slice(-limit);
}

export function hiddenTranscriptMessageCount(total: number, visible: number) {
  return Math.max(0, total - visible);
}

// Loading older pages is independent of whether this scroll event changed the
// bottom-pinning state. Wheel/touch input can also arrive at scrollTop === 0.
export function shouldLoadEarlierMessages(options: {
  scrollTop: number;
  hasEarlierMessages: boolean;
  loading: boolean;
  enteringChat: boolean;
  userDetached: boolean;
}) {
  return options.scrollTop < 80
    && options.hasEarlierMessages
    && !options.loading
    && !options.enteringChat
    && options.userDetached;
}

export function anchoredTranscriptScrollTop(scrollTop: number, currentAnchorTop: number, previousAnchorTop: number) {
  return Math.max(0, scrollTop + currentAnchorTop - previousAnchorTop);
}

export type TranscriptReadingAnchor = {
  id: string;
  node: HTMLElement;
  root: HTMLDivElement;
  offset: number;
  lastScrollTop: number;
};

export function captureTranscriptReadingAnchor(root: HTMLDivElement): TranscriptReadingAnchor | null {
  const { top, bottom } = root.getBoundingClientRect();
  for (const node of root.querySelectorAll<HTMLElement>("[data-message-id]")) {
    const rect = node.getBoundingClientRect();
    const id = node.dataset.messageId;
    if (id && rect.bottom > top && rect.top < bottom) {
      return { id, node, root, offset: rect.top - top, lastScrollTop: root.scrollTop };
    }
  }
  return null;
}

export function restoreTranscriptReadingAnchor(anchor: TranscriptReadingAnchor) {
  const { root, id } = anchor;
  // With native overflow anchoring disabled, a different scrollTop before
  // our write means the user or another transcript action already moved.
  if (!root.isConnected || Math.abs(root.scrollTop - anchor.lastScrollTop) > 1) return false;
  const node = anchor.node.dataset.messageId === id && root.contains(anchor.node)
    ? anchor.node
    : root.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(id)}"]`);
  if (!node) return false;
  anchor.node = node;
  const top = node.getBoundingClientRect().top - root.getBoundingClientRect().top;
  const next = anchoredTranscriptScrollTop(root.scrollTop, top, anchor.offset);
  if (Math.abs(next - root.scrollTop) > 0.5) root.scrollTop = next;
  anchor.lastScrollTop = root.scrollTop;
  return true;
}

/** Do not insert or move scrollTop while a swipe/wheel or its momentum is still moving. */
export function waitForTranscriptInputToSettle(
  userScrolling: () => boolean, lastScroll: () => number, signal: AbortSignal,
): Promise<void> {
  const check = () => !userScrolling() && performance.now() - lastScroll() >= 120;
  if (signal.aborted || check()) return Promise.resolve();
  return new Promise(resolve => {
    let timer: ReturnType<typeof setTimeout>;
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const poll = () => {
      if (signal.aborted || check()) finish();
      else timer = setTimeout(poll, 40);
    };
    signal.addEventListener("abort", finish, { once: true });
    poll();
  });
}

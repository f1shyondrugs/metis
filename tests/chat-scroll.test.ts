import assert from "node:assert/strict";
import test from "node:test";
import { pinScrollTop, shouldPinOpenedChat, shouldLoadEarlierMessages, transcriptScrollAction, visibleTranscriptMessages, hiddenTranscriptMessageCount, anchoredTranscriptScrollTop, captureTranscriptReadingAnchor, restoreTranscriptReadingAnchor, waitForTranscriptInputToSettle } from "../features/chat/session/chat-scroll";

test("pinScrollTop lands on the last visible page", () => {
  assert.equal(pinScrollTop(2000, 600), 1400);
  assert.equal(pinScrollTop(400, 600), 0);
});

test("opening a chat still pins even if a stray pointer marks user scroll", () => {
  assert.equal(shouldPinOpenedChat({
    enteringChat: true,
    userDetached: false,
    userScrollInput: true,
    stickToBottom: true,
  }), true);
  assert.equal(shouldPinOpenedChat({
    enteringChat: false,
    userDetached: false,
    userScrollInput: true,
    stickToBottom: true,
  }), false);
});

test("layout growth after open re-pins instead of treating the top as a user detach", () => {
  assert.equal(transcriptScrollAction({
    enteringChat: false,
    userScrollInput: false,
    userDetached: false,
    scrolledUp: false,
    scrolledDown: false,
    atBottom: false,
    nearBottom: false,
    layoutResetToTop: false,
    stickToBottom: true,
  }), "pin");
  assert.equal(transcriptScrollAction({
    enteringChat: true,
    userScrollInput: false,
    userDetached: false,
    scrolledUp: false,
    scrolledDown: false,
    atBottom: false,
    nearBottom: false,
    layoutResetToTop: false,
    stickToBottom: false,
  }), "pin");
  assert.equal(transcriptScrollAction({
    enteringChat: false,
    userScrollInput: true,
    userDetached: false,
    scrolledUp: true,
    scrolledDown: false,
    atBottom: false,
    nearBottom: false,
    layoutResetToTop: false,
    stickToBottom: true,
  }), "detach");
});

test("pinned transcripts keep only the newest page in the DOM", () => {
  const messages = Array.from({ length: 80 }, (_, index) => index);
  assert.deepEqual(visibleTranscriptMessages(messages, true), messages.slice(-40));
  assert.equal(visibleTranscriptMessages(messages, false), messages);
  assert.equal(visibleTranscriptMessages(messages.slice(-10), true).length, 10);
  assert.equal(hiddenTranscriptMessageCount(80, 40), 40);
});

const olderPage = { scrollTop: 0, hasEarlierMessages: true, loading: false, enteringChat: false, userDetached: true };

test("older pages load at the top even when another upward input cannot change scrollTop", () => {
  assert.equal(shouldLoadEarlierMessages(olderPage), true);
  assert.equal(shouldLoadEarlierMessages({ ...olderPage, scrollTop: 79 }), true);
  assert.equal(shouldLoadEarlierMessages({ ...olderPage, scrollTop: 80 }), false);
});

test("detached reading loads pages even when the pinning action is ignore", () => {
  assert.equal(transcriptScrollAction({ enteringChat: false, userScrollInput: true, userDetached: true, scrolledUp: false, scrolledDown: false, atBottom: false, nearBottom: false, layoutResetToTop: false, stickToBottom: false }), "ignore");
  assert.equal(shouldLoadEarlierMessages(olderPage), true);
});

test("older pages do not load during chat opening, a pending request, or at the end of history", () => {
  assert.equal(shouldLoadEarlierMessages({ ...olderPage, enteringChat: true }), false);
  assert.equal(shouldLoadEarlierMessages({ ...olderPage, loading: true }), false);
  assert.equal(shouldLoadEarlierMessages({ ...olderPage, hasEarlierMessages: false }), false);
  assert.equal(shouldLoadEarlierMessages({ ...olderPage, userDetached: false }), false);
});

test("prepending estimated-height rows preserves the visible message offset as layout settles", () => {
  const initial = anchoredTranscriptScrollTop(0, 5705, 105);
  assert.equal(initial, 5600);
  const settled = anchoredTranscriptScrollTop(initial, -415, 105);
  assert.equal(settled, 5080);
  assert.equal(anchoredTranscriptScrollTop(settled, 105, 105), settled);
});

test("anchor correction keeps partially visible messages and never scrolls before the top", () => {
  assert.equal(anchoredTranscriptScrollTop(1000, 750, -20), 1770);
  assert.equal(anchoredTranscriptScrollTop(0, -100, 20), 0);
});

test("reading anchor is viewport-relative and follows height changes above it, not later scrolling", () => {
  let offset = 100;
  let heightAbove = 20;
  const root = {
    isConnected: true,
    scrollTop: 10,
    getBoundingClientRect: () => ({ top: offset, bottom: offset + 160 }),
    querySelectorAll: () => [aboveViewport, node],
    contains: (target: unknown) => target === node,
  };
  const aboveViewport = {
    dataset: { messageId: "older" },
    getBoundingClientRect: () => ({ top: 0, bottom: 40 }),
  };
  const node = {
    dataset: { messageId: "stable" },
    getBoundingClientRect: () => {
      const top = offset + heightAbove - root.scrollTop;
      return { top, bottom: top + 50 };
    },
  };
  const anchor = captureTranscriptReadingAnchor(root as unknown as HTMLDivElement)!;
  assert.equal(anchor.id, "stable");
  assert.equal(anchor.offset, 10);
  heightAbove += 460;
  assert.equal(restoreTranscriptReadingAnchor(anchor), true);
  assert.equal(Number(root.scrollTop), 470);
  offset += 40; // browser chrome / composer geometry shifts both row and viewport
  heightAbove += 90; // delayed image above the anchor
  assert.equal(restoreTranscriptReadingAnchor(anchor), true);
  assert.equal(Number(root.scrollTop), 560);
  root.scrollTop -= 35; // active fling between the resize and its callback
  heightAbove += 50;
  assert.equal(restoreTranscriptReadingAnchor(anchor), false);
  assert.equal(Number(root.scrollTop), 525);
});

test("an older page waits while the reader is moving and lets an aborted request finish", async () => {
  const controller = new AbortController();
  let active = true;
  let lastScroll = performance.now();
  let settled = false;
  const done = waitForTranscriptInputToSettle(() => active, () => lastScroll, controller.signal).then(() => { settled = true; });
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(settled, false);
  active = false;
  lastScroll = performance.now();
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(settled, false, "momentum scroll can continue after input");
  await done;
  assert.equal(settled, true);
  const aborted = waitForTranscriptInputToSettle(() => true, () => performance.now(), controller.signal);
  controller.abort();
  await aborted;
});

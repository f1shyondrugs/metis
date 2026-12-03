import assert from "node:assert/strict";
import test from "node:test";
import type { ChatPage } from "../shared/contracts/chat-client";
import { projectChatPage, readChatPage } from "../features/chat/session/chat-page-reader";

const date = "2026-12-01T10:00:00.000Z";
const page: ChatPage = {
  chat: {
    id: "session-a",
    title: "Test conversation",
    updatedAt: date,
    createdAt: date,
    activityRevision: 7,
    messages: [{ id: "durable", role: "assistant", content: "Published checkpoint", createdAt: date }],
    removedQueuedMessageIds: ["cancelled-item"],
    queuedMessages: [{ id: "queued-item", text: "Next prompt" }],
    runStatus: "running",
  },
  messageOffset: 3,
  hasEarlierMessages: true,
};

const selected = { modelId: "test:model", modelParams: [{ id: "effort", value: "test" }] };

test("server page projection preserves optimistic selection, live messages, queue and pagination", () => {
  const ordinary = projectChatPage(page, selected);
  assert.equal(ordinary.messages[0].content, "Published checkpoint");
  assert.deepEqual(ordinary.queuedMessages, page.chat.queuedMessages);
  assert.deepEqual(ordinary.removedQueuedMessageIds, ["cancelled-item"]);
  assert.equal(ordinary.activityRevision, 7);
  assert.equal(ordinary.runStatus, "running");
  assert.equal(ordinary.messageOffset, 3);
  assert.equal(ordinary.hasEarlierMessages, true);

  const local = [{ ...ordinary.messages[0], content: "Live answer", streaming: true }];
  const refreshed = projectChatPage(page, selected, {
    messages: local, messageOffset: 0, sessionFallback: { input: "Cached draft" },
  });
  assert.equal(refreshed.messages, local);
  assert.equal(refreshed.messageOffset, 0);
  assert.equal(refreshed.sessionState.input, "Cached draft");
  assert.equal(refreshed.modelId, selected.modelId);
  assert.deepEqual(refreshed.modelParams, selected.modelParams);
  assert.equal(projectChatPage({ ...page, chat: { ...page.chat, sessionState: { input: "Server draft" } } },
    selected, { sessionFallback: { input: "Cached draft" } }).sessionState.input, "Server draft");
});

test("chat page reads keep the same bounded URL, ETag and cancellation", async (t) => {
  const controller = new AbortController();
  const response = new Response(null, { status: 304, headers: { etag: '"fixture"' } });
  const fetch = t.mock.method(globalThis, "fetch", async (url: string, init?: RequestInit) => {
    assert.equal(url, "/api/chats/session-a?messageLimit=10&messageOffset=0");
    assert.equal(init?.cache, "no-store");
    assert.equal(new Headers(init?.headers).get("If-None-Match"), '"fixture"');
    assert.equal(init?.signal, controller.signal);
    return response;
  });
  const init = { headers: { "If-None-Match": '"fixture"' }, signal: controller.signal };
  assert.equal(await readChatPage("session-a", init), response);
  controller.abort();
  await assert.rejects(readChatPage("session-a", init), { name: "AbortError" });
  assert.equal(fetch.mock.callCount(), 1);
});

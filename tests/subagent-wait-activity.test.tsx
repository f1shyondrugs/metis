import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

// tsx compiles the dock's fragments with the classic JSX runtime; Next.js does not need this.
Object.assign(globalThis, { React });
import { subagentWaitActivity } from "../shared/contracts/subagent-bar";

const noop = () => {};
async function dock(wait: { label: string; key: string } | null) {
  const { ChatComposerDock } = await import("../features/chat/composer/chat-composer-dock");
  const state = {
    notesOpen: false, automationsOpen: false, projectHomeId: null, loadingChatId: null, composerFullscreen: false, isEmpty: false,
    composerFocused: false, mobileKeyboardInset: 0, showScrollDown: false, hasCurrentAttention: false,
    activeChatIsRunning: true, providerWaitingChatId: null, activeChatId: "chat-parent",
    latestAssistantHasRunningTool: true, latestAssistantPreparingTool: undefined, latestAssistantSubagentWait: wait,
    latestAssistantMessage: { id: "a-1", role: "assistant", content: "", parts: [] },
    liveStatus: "Agent running", runningSubagents: [], subagentsExpanded: false, selectedSubagent: null,
    childRunByChatId: {}, cancellingSubagent: false, composerEditedMessage: undefined, composerEditedFiles: [],
    providerWaitRevision: 0, chats: [], composer: <div data-composer />,
  };
  const actions = {
    scrollMessagesToBottom: noop, setSubagentsExpanded: noop, setActiveSubagent: noop, cancelSubagent: async () => {},
    handleProviderWaitingChange: noop, refreshActiveChatFromServer: async () => {}, loadChats: async () => {},
  };
  return renderToStaticMarkup(<ChatComposerDock state={state as never} refs={{ composerContainerRef: { current: null } }} actions={actions as never} />);
}

test("the composer says the agent is waiting for its sub-chat while a blocking poll runs", async () => {
  const wait = subagentWaitActivity(
    [{ name: "mcp__gateway__subagent_status", status: "running", input: JSON.stringify({ agentId: "job-1", waitMs: 90000 }) }],
    [{ subagent: { agentId: "job-1", chatId: "chat-1", title: "Boost card" } }],
  );
  const html = await dock(wait);
  assert.match(html, /Waiting for sub-chat “Boost card” to finish/);
  assert.match(html, /role="status"/);
  // Any other running tool keeps the existing behaviour: the tool card shows progress, no extra line.
  const other = await dock(null);
  assert.doesNotMatch(other, /Waiting for sub-chat/);
  assert.doesNotMatch(other, /aria-label="Agent running"/);
});

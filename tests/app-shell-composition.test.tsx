import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { useShellIdentity } from "../features/account/use-shell-identity";
import { useChatRunState } from "../features/chat/run/use-chat-run-state";
import { useChatSessionState } from "../features/chat/session/use-chat-session-state";
import { createTerminalTabActions } from "../features/workspace/terminal-tab-actions";
import type { ChatSnapshot, TerminalTab } from "../shared/contracts/chat-client";

const snapshot: ChatSnapshot = {
  chatTitle: "Fixture", messages: [], modelId: "", modelParams: [], queuedMessages: [],
  workspaces: [], browserContext: { tabs: [], activeTabId: "", sessionKey: "", updatedAt: "" },
  sessionState: {}, messageOffset: 0, hasEarlierMessages: false,
};

test("composed domain hooks keep navigation and in-flight requests local to their shell", () => {
  function Probe({ cwd, dirty }: { cwd: string; dirty: boolean }) {
    const identity = useShellIdentity({ defaultCwd: cwd });
    const chat = useChatSessionState();
    const run = useChatRunState();
    assert.equal(identity.workspaceDefaultCwd, cwd);
    assert.equal(chat.activeChatIdRef.current, null);
    assert.equal(chat.chatCacheRef.current.size, 0);
    assert.equal(run.sendInFlightKeysRef.current.size, 0);
    if (dirty) {
      chat.activeChatIdRef.current = "visible";
      run.sendInFlightKeysRef.current.add("visible");
      chat.chatCacheRef.current.set("visible", snapshot);
      for (let i = 0; i < 10; i++) chat.chatCacheRef.current.set("chat-" + i, snapshot);
      assert.equal(chat.chatCacheRef.current.has("visible"), true);
      assert.equal(chat.chatCacheRef.current.size, 8);
    }
    return <span>{identity.workspaceDefaultCwd}</span>;
  }
  assert.equal(renderToStaticMarkup(<Probe cwd="/owner-a" dirty />), "<span>/owner-a</span>");
  assert.equal(renderToStaticMarkup(<Probe cwd="/owner-b" dirty={false} />), "<span>/owner-b</span>");
});

test("workspace tab controller keeps the active terminal and cwd in sync when closing tabs", () => {
  const tabs: TerminalTab[] = [
    { id: "one", title: "Terminal 1", cwd: "/first" },
    { id: "two", title: "Terminal 2", cwd: "/second" },
  ];
  let active: string | null = "two";
  let cwd = "/second";
  let remaining = tabs;
  const actions = createTerminalTabActions({
    activeTerminalTabId: active, terminalTabs: tabs, remoteTerminalCwd: cwd, workspaceDefaultCwd: "/default",
    setTerminalTabs: next => { remaining = typeof next === "function" ? next(remaining) : next; },
    setActiveTerminalTabId: next => { active = typeof next === "function" ? next(active) : next; },
    setRemoteTerminalCwd: next => { cwd = typeof next === "function" ? next(cwd) : next; },
  });
  actions.closeTerminalTab("two");
  assert.deepEqual(remaining, [tabs[0]]);
  assert.equal(active, "one");
  assert.equal(cwd, "/first");
});

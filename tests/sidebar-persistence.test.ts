import { readShellSource } from "./helpers/read-shell-implementation.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const shellSource = readShellSource();

test("mobile sidebar stays open when selecting or creating a chat", async (t) => {
  const React = await import("react");
  const { Children, isValidElement } = React;
  const previousReact = Object.getOwnPropertyDescriptor(globalThis, "React");
  Object.defineProperty(globalThis, "React", { configurable: true, value: React });
  t.after(() => {
    if (previousReact) Object.defineProperty(globalThis, "React", previousReact);
    else Reflect.deleteProperty(globalThis, "React");
  });
  // Capture ProjectNav's props without importing its browser-only settings UI.
  const { createRequire, Module } = await import("node:module");
  const require = createRequire(import.meta.url);
  const navPath = require.resolve("../features/projects/project-nav");
  const treePath = require.resolve("../features/app-shell/sidebar-chat-tree");
  const originalNav = require.cache[navPath], originalTree = require.cache[treePath];
  const ProjectNav = (_props: React.ComponentProps<typeof import("../features/projects/project-nav").ProjectNav>) => null;
  const stub = new Module(navPath);
  stub.exports = { ProjectNav };
  require.cache[navPath] = stub;
  t.after(() => {
    for (const [path, original] of [[navPath, originalNav], [treePath, originalTree]] as const) {
      if (original) require.cache[path] = original;
      else delete require.cache[path];
    }
  });
  const { SidebarChatTree } = require(treePath) as typeof import("../features/app-shell/sidebar-chat-tree");
  const chat = { id: "ordinary", title: "Ordinary chat", ownerId: "owner" };
  const loadChat = t.mock.fn(async (_id: string) => true);
  const openDraft = t.mock.fn((_options?: { projectId: string }) => {});
  const setMobileNavOpen = t.mock.fn((_open: boolean) => {});
  const tree = SidebarChatTree({
    state: { chatsLoaded: true, chats: [chat], authenticatedOwner: "owner", unreadChatIds: [],
      projectChatAgents: {}, runningChatIds: [], sidebarProjects: [], activeChatId: null },
    actions: { loadChat, openDraft, setMobileNavOpen, queuedCountForChat: () => 0 },
    refs: { activeChatIdRef: { current: null }, draftProjectIdRef: { current: null } },
  } as unknown as Parameters<typeof SidebarChatTree>[0]);

  function* elements(node: React.ReactNode): Generator<React.ReactElement<{ children?: React.ReactNode }>> {
    for (const child of Children.toArray(node)) {
      if (!isValidElement<{ children?: React.ReactNode }>(child)) continue;
      yield child;
      yield* elements(child.props.children);
    }
  }
  const nav = [...elements(tree)].find(el => el.type === ProjectNav);
  assert.ok(nav);
  const { renderChat, onOpenAgentChat, onNewChat, chats } = nav.props as React.ComponentProps<typeof ProjectNav>;
  const button = [...elements(renderChat(chats[0]))].find(el =>
    el.type === "button" && (el.props as Record<string, unknown>)["data-sidebar-chat-target"] === chat.id);
  assert.ok(button);
  (button.props as { onClick: () => void }).onClick();
  onOpenAgentChat("agent");
  onNewChat("project");
  onNewChat(null);

  assert.deepEqual(loadChat.mock.calls.map(call => call.arguments), [["ordinary"], ["agent"]]);
  assert.deepEqual(openDraft.mock.calls.map(call => call.arguments), [[{ projectId: "project" }], [undefined]]);
  assert.equal(setMobileNavOpen.mock.callCount(), 0);
});

test("loading or creating a chat does not implicitly dismiss the mobile sidebar", () => {
  const switchModule = readFileSync(new URL("../features/chat/session/use-chat-switch.tsx", import.meta.url), "utf8");
  assert.match(switchModule, /const openDraft = useCallback/);
  assert.match(switchModule, /const loadChat = useCallback/);
  assert.doesNotMatch(switchModule, /setMobileNavOpen\(false\)/);
});

test("route synchronization does not override an open mobile sidebar", () => {
  const routeStart = shellSource.indexOf("if (routeChatId === \"automations\" || routeView === \"automations\")");
  const routeEnd = shellSource.indexOf("useEffect(() =>", routeStart + 1);
  assert.ok(routeStart >= 0 && routeEnd > routeStart, "route synchronization block should be present");
  const routeSource = shellSource.slice(routeStart, routeEnd);

  assert.doesNotMatch(routeSource, /setMobileNavOpen\(false\)/);
});

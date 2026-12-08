import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { sidebarChatCycleTarget } from "../features/chat/session/sidebar-chat-cycle";
import { useShellShortcuts } from "../features/app-shell/use-shell-navigation-effects";

const chats = [
  { id: "c", parentChatId: "a" }, { id: "b" }, { id: "a" },
  { id: "hidden", parentChatId: "a" }, { id: "d", parentChatId: "a" },
  { id: "e", parentChatId: "c" }, { id: "f", parentChatId: "c" },
];
const displayed = ["a", "d", "c", "f", "e", "b"];
const cycle = (id: string | null, direction: -1 | 1, rows = displayed) =>
  sidebarChatCycleTarget(rows, chats, id, direction);

test("roots wrap both ways without entering expanded children", () => {
  for (const direction of [-1, 1] as const) {
    assert.equal(cycle("a", direction), "b");
    assert.equal(cycle("b", direction), "a");
  }
});
test("siblings use displayed order, excluding descendants and undisplayed peers", () => {
  const rows = ["a", "c", "e", "hidden", "d", "b"];
  assert.equal(cycle("c", 1, rows), "hidden");
  assert.equal(cycle("c", -1, rows), "d");
  assert.equal(cycle("d", 1), "c");
  assert.equal(cycle("d", -1), "c");
  assert.equal(cycle("e", 1), "f");
  assert.equal(cycle("f", -1), "e");
});
test("only visible sibling stays put; missing IDs use the directional boundary", () => {
  for (const d of [-1, 1] as const) {
    assert.equal(cycle("e", d, ["a", "c", "e", "b"]), undefined);
    assert.equal(cycle("e", d, []), undefined);
  }
  assert.equal(cycle("unknown", 1), "a");
  assert.equal(cycle(null, -1), "b");
  assert.equal(cycle("hidden", 1), "d");
  assert.equal(cycle("hidden", -1), "c");
});

test("shell keydown listener clicks only the displayed peer and cleans up", t => {
  class KeyboardSurface extends EventTarget {
    closest() { return null; }
    // Node's EventTarget needs capture in an options object for removal.
    override removeEventListener(type: string, callback: EventListenerOrEventListenerObject | null, options?: EventListenerOptions | boolean) {
      super.removeEventListener(type, callback, typeof options === "boolean" ? { capture: options } : options);
    }
  }
  const surface = new KeyboardSurface();
  const active = { current: "a" };
  const clicked: string[] = [];
  let agentList = false;
  const list = (ids: string[], visible: boolean) => ({
    getClientRects: () => visible ? [1] : [],
    querySelectorAll: (selector: string) => {
      assert.equal(selector, "button[data-sidebar-chat-target]");
      return ids.map(id => ({ hasAttribute: () => agentList, dataset: { sidebarChatTarget: id }, click() { clicked.push(id); active.current = id; } }));
    },
  });
  const globals = { window: surface, document: { querySelectorAll: () => [list(["wrong"], false), list(agentList ? ["c", "agent-not-indexed"] : displayed, true)] },
    getComputedStyle: () => ({ visibility: "visible" }) };
  for (const [name, value] of Object.entries(globals)) {
    const original = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, name, original);
      else Reflect.deleteProperty(globalThis, name);
    });
  }
  const added = t.mock.method(surface, "addEventListener");
  const removed = t.mock.method(surface, "removeEventListener");
  let cleanup: ReturnType<React.EffectCallback>;
  t.mock.method(React, "useEffect", (effect: React.EffectCallback) => { cleanup = effect(); });
  function mount(view: Record<string, unknown> = {}) {
    useShellShortcuts(() => ({ authed: true, activeChatId: active.current, activeChatIdRef: active, chats, ...view } as unknown as ReturnType<Parameters<typeof useShellShortcuts>[0]>), []);
  }
  mount();
  function press(key: string, ctrlKey: boolean, metaKey = false) {
    const event = Object.assign(new Event("keydown", { cancelable: true }), { key, ctrlKey, metaKey, shiftKey: true });
    surface.dispatchEvent(event);
    return event.defaultPrevented;
  }
  assert.equal(press("ArrowDown", true), true);
  cleanup!();
  active.current = "c";
  mount();
  assert.equal(press("ArrowUp", false, true), true);
  assert.equal(press("2", true), false);
  assert.equal(press("ArrowDown", false), false);
  assert.deepEqual(clicked, ["b", "d"]);
  cleanup!();
  assert.deepEqual(removed.mock.calls[0].arguments, added.mock.calls[0].arguments);
  for (const view of [{ notesOpen: true }, { accountView: "settings" }, { calendarOpen: true },
    { projectHomeId: "project" }, { automationsOpen: true }, { activeChatId: null }]) {
    for (const [key, expected] of [["ArrowDown", "a"], ["ArrowUp", "b"]]) {
      active.current = "c";
      mount(view);
      press(key, true);
      assert.equal(clicked.at(-1), expected, JSON.stringify(view));
      cleanup!();
    }
  }
  agentList = true;
  active.current = "c";
  mount();
  press("ArrowDown", true);
  assert.equal(clicked.at(-1), "agent-not-indexed");
  cleanup!();
  mount();
  press("ArrowUp", true);
  assert.equal(clicked.at(-1), "c");
  cleanup!();
});

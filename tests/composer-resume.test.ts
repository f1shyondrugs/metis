import assert from "node:assert/strict";
import test from "node:test";
import { createComposerCaretMemory, restoreComposerCaret } from "../features/chat/composer/use-composer-resume";

function makeTextarea(value: string) {
  const state = {
    value, disabled: false, readOnly: false, selectionStart: 0, selectionEnd: 0, selectionDirection: "none", scrollTop: 0,
    focusAttempts: 0,
    focus(options: FocusOptions) { assert.equal(options.preventScroll, true); this.focusAttempts++; },
    setSelectionRange(start: number, end: number, direction: string) {
      this.selectionStart = start; this.selectionEnd = end; this.selectionDirection = direction;
    },
  };
  return { state, node: state as unknown as HTMLTextAreaElement };
}
const body = {} as HTMLElement;
const explicitOtherControl = {} as HTMLElement;

test("chat identities can share draft text without sharing cursor or selection", () => {
  const memory = createComposerCaretMemory();
  const a = makeTextarea("same draft");
  a.state.setSelectionRange(3, 7, "backward");
  a.state.scrollTop = 25;
  memory.remember("owner:chat A", a.node);
  assert.equal(memory.get("owner:chat B"), undefined);
  assert.equal(memory.get("other:chat A"), undefined);
  const restored = makeTextarea("same draft");
  assert.equal(restoreComposerCaret(restored.node, memory.get("owner:chat A"), {
    active: explicitOtherControl, body, mayRefocus: false,
  }), true);
  assert.deepEqual([restored.state.selectionStart, restored.state.selectionEnd, restored.state.selectionDirection, restored.state.scrollTop], [3, 7, "backward", 25]);
  assert.equal(restored.state.focusAttempts, 0);
});

test("returning focus is only applied while no other control owns it", () => {
  const memory = createComposerCaretMemory();
  const active = makeTextarea("editing");
  active.state.setSelectionRange(2, 2, "none");
  memory.remember("owner:chat", active.node);
  const caret = memory.get("owner:chat");
  const reopened = makeTextarea("editing");
  assert.equal(restoreComposerCaret(reopened.node, caret, { active: explicitOtherControl, body, mayRefocus: true }), false);
  assert.equal(reopened.state.focusAttempts, 0);
  assert.equal(reopened.state.selectionStart, 0);
  assert.equal(restoreComposerCaret(reopened.node, caret, { active: body, body, mayRefocus: true }), true);
  assert.equal(reopened.state.focusAttempts, 1);
  assert.equal(reopened.state.selectionStart, 2);
  assert.equal(restoreComposerCaret(reopened.node, caret, { active: reopened.node, body, mayRefocus: true }), true);
  assert.equal(reopened.state.focusAttempts, 1);
});

test("changed drafts and read-only or disabled fields never receive stale selection", () => {
  const memory = createComposerCaretMemory();
  const src = makeTextarea("the old draft");
  src.state.setSelectionRange(2, 6, "forward");
  memory.remember("owner:chat", src.node);
  const caret = memory.get("owner:chat");
  const current = makeTextarea("a different one");
  const options = { active: body, body, mayRefocus: true };
  assert.equal(restoreComposerCaret(current.node, caret, options), false);
  assert.equal(current.state.value, "a different one");
  current.state.value = "the old draft";
  for (const key of ["readOnly", "disabled"] as const) {
    current.state[key] = true;
    assert.equal(restoreComposerCaret(current.node, caret, options), false);
    current.state[key] = false;
  }
  assert.equal(current.state.focusAttempts, 0);
  assert.equal(current.state.selectionStart, 0);
});

test("memory is bounded, drops cleared drafts and is discardable on account switch", () => {
  const memory = createComposerCaretMemory();
  const editor = makeTextarea("typing");
  for (let index = 0; index < 25; index++) memory.remember("chat-" + index, editor.node);
  assert.equal(memory.get("chat-0"), undefined);
  assert.ok(memory.get("chat-24"));
  editor.state.value = "";
  memory.remember("chat-24", editor.node);
  assert.equal(memory.get("chat-24"), undefined);
  memory.clear();
  assert.equal(memory.get("chat-23"), undefined);
});

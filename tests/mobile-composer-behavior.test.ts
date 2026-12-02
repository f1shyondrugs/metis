import { readShellFixtureSource, readShellSource } from "./helpers/read-shell-implementation.mjs";
import assert from "node:assert/strict";
import test from "node:test";

const shell = readShellSource();

test("agent mode control is desktop-only in the composer controls", () => {
  const start = shell.indexOf('aria-label={`Agent mode: ${selectedMode.name}`}');
  assert.ok(start >= 0);
  const snippet = shell.slice(start, start + 700);
  assert.match(snippet, /className="hidden[^\"]*md:flex"/);
});

test("opening a chat on mobile blurs the composer instead of opening the keyboard", () => {
  const implementation = readShellFixtureSource();
  const start = implementation.indexOf("const loadChat = useCallback");
  assert.ok(start >= 0);
  const snippet = implementation.slice(start, start + 900);
  assert.match(snippet, /matchMedia\("\(max-width: 767px\), \(pointer: coarse\)"\)/);
  assert.match(snippet, /textareaRef\.current\?\.blur\(\)/);
  assert.match(snippet, /setComposerFocused\(false\)/);
});

test("automatic composer focus is skipped for mobile or coarse-pointer devices", () => {
  const start = shell.indexOf('const mobileInteraction = window.matchMedia("(max-width: 767px), (pointer: coarse)").matches;');
  assert.ok(start >= 0);
  const snippet = shell.slice(start, start + 350);
  assert.match(snippet, /if \(mobileInteraction\) return;/);
  assert.match(snippet, /focus\(\{ preventScroll: true \}\)/);
});

test("mobile keyboard positioning compensates only for viewport area not already resized", () => {
  assert.match(shell, /const visualShrink = Math\.max\(0, mobileKeyboardBaselineRef\.current - visibleBottom\)/);
  assert.match(shell, /const layoutShrink = Math\.max\(0, mobileKeyboardBaselineRef\.current - currentLayoutHeight\)/);
  assert.match(shell, /const obscured = Math\.max\(0, visualShrink - layoutShrink\)/);
  assert.match(shell, /composerFocused && \"max-md:fixed/);
});

// Artifact visibility and mixed tool groups are rendered in tool-call-group.test.tsx.

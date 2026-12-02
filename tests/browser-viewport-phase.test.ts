import { readShellSource } from "./helpers/read-shell-implementation.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { browserFrameVisible, browserViewportPhase } from "../features/workspace/browser/browser-viewport-phase";
import { shouldFlushStreamingRender } from "../shared/editor/streaming-render";

const shell = readShellSource();
const markdown = readFileSync(new URL("../shared/editor/markdown.tsx", import.meta.url), "utf8");

test("browser viewport is empty without url or frame", () => {
  assert.equal(browserViewportPhase({ loading: false, hasFrame: false, url: "" }), "empty");
  assert.equal(browserViewportPhase({ loading: false, hasFrame: true, url: "" }), "empty");
});

test("browser viewport shows skeleton while loading", () => {
  assert.equal(browserViewportPhase({ loading: true, hasFrame: false, url: "" }), "loading");
  assert.equal(browserViewportPhase({ loading: true, hasFrame: true, url: "https://example.com" }), "loading");
});

test("browser viewport is live when a framed url is ready", () => {
  assert.equal(browserViewportPhase({ loading: false, hasFrame: true, url: "https://example.com" }), "live");
  assert.equal(browserFrameVisible({ loading: false, hasFrame: true, url: "https://example.com" }), true);
  assert.equal(browserFrameVisible({ loading: true, hasFrame: true, url: "https://example.com" }), true);
  assert.equal(browserFrameVisible({ loading: false, hasFrame: true, url: "" }), false);
});

test("streaming markdown flushes replacements and throttles appends", () => {
  assert.equal(shouldFlushStreamingRender("Hel", "Hello"), false);
  assert.equal(shouldFlushStreamingRender("Hello", "Hi"), true);
  assert.equal(shouldFlushStreamingRender("Hello", "Hello"), false);
});

test("app shell wires batched streams and browser viewport phases", () => {
  assert.match(shell, /createStreamTextBatcher\(applyStreamText\)/);
  assert.ok(shell.includes("createBrowserFramePresenter(screenshotNode, markBrowserFrameVisible)"));
  assert.ok(shell.includes("if (!browserStreamVisible || !browserEnabled || !activeChatId || loadingChatId) return;"));
  assert.match(shell, /data-browser-phase=\{browserPhase\}/);
  assert.match(shell, /<BrowserPageSkeleton \/>/);
  assert.match(shell, /<BrowserPageEmpty \/>/);
  assert.match(markdown, /shouldFlushStreamingRender\(current, next\)/);
});

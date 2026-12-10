import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { browserFrameVisible, browserViewportPhase } from "../features/workspace/browser/browser-viewport-phase";
import { shouldFlushStreamingRender } from "../shared/editor/streaming-render";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const streaming = read("../features/chat/run/chat-run-streaming.tsx");
const browserHook = read("../features/workspace/browser/use-browser-workspace.ts");
const browserPanel = read("../features/workspace/browser/browser-workspace-panel.tsx");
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

test("chat run and browser workspace wire batched streams and viewport phases", () => {
  assert.match(streaming, /createStreamTextBatcher\(applyStreamText\)/);
  assert.ok(browserHook.includes("createBrowserFramePresenter(screenshotNode, markBrowserFrameVisible)"));
  assert.ok(browserHook.includes("if (!browserStreamVisible || !browserEnabled || !activeChatId || loadingChatId) return;"));
  assert.match(browserPanel, /data-browser-phase=\{browserPhase\}/);
  assert.match(browserPanel, /<BrowserPageSkeleton \/>/);
  assert.match(browserPanel, /<BrowserPageEmpty\b/);
  assert.match(markdown, /shouldFlushStreamingRender\(current, next\)/);
});

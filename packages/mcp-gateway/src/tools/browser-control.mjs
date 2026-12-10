// In-app browser control tools.
// Handlers receive (args, ctx); ctx carries the dispatcher state resolved before the handler lookup.
import { ROOT, internalLeaseHeaders, INTERNAL_BROWSER_URL, env } from "../dispatch/runtime-config.mjs";
import { currentWorkspace, screenshotArtifact } from "../dispatch/execution-context.mjs";
import { asText } from "../dispatch/result-helpers.mjs";

async function handle_browser_navigate(args, ctx) {
  const { name, context } = ctx;
  const chatId = String(context.chatId || "").trim();
  const userId = String(context.userId || "").trim();
  if (!chatId || !userId) throw new Error(`${name} requires a chat session context`);
  const actionMap = {
    browser_navigate: "navigate", browser_snapshot: "snapshot", browser_screenshot: "screenshot", browser_extract_text: "extract_text", browser_form_state: "form_state",
    browser_batch: "batch", browser_wait_for: "wait_for",
    browser_click: "click", browser_type: "type", browser_press: "press", browser_scroll: "scroll", browser_resize: "resize",
    browser_fill_form: "type", browser_download: "download",
    browser_drag: "drag", browser_hover: "hover", browser_select_option: "select_option", browser_upload_file: "upload_file",
  };
  let action = actionMap[name];
  if (name === "browser_tabs") action = args.action === "new" ? "new_tab" : args.action === "close" ? "close_tab" : "select_tab";
  const batchSteps = Array.isArray(args.steps)
    ? args.steps.slice(0, 100).map((step) => ({
        action: step.action,
        selector: step.selector,
        text: step.text,
        key: step.key,
        value: step.value,
        deltaY: step.delta_y,
        exact: step.exact,
        timeoutMs: step.timeout_ms,
        frame: step.frame,
      }))
    : undefined;
  const payload = {
    action,
    tabId: args.tab_id,
    url: args.url,
    selector: args.selector,
    text: args.text,
    key: args.key,
    value: args.value,
    targetSelector: args.target_selector,
    filePath: args.file_path,
    exact: args.exact,
    timeoutMs: args.timeout_ms,
    includeSnapshot: Boolean(args.include_snapshot),
    frame: args.frame,
    // Programmatic agent actions do not need a JPEG on every mutation.
    // browser_screenshot remains the explicit visual-inspection path.
    includeScreenshot: name === "browser_screenshot",
    steps: batchSteps,
    x: args.x,
    y: args.y,
    deltaY: args.delta_y,
    width: args.width,
    height: args.height,
    ...(action === "download" ? {downloadWorkspaceHint: currentWorkspace() || ROOT} : {}),
    ...(action === "upload_file" && args.download_id ? {downloadId:args.download_id} : {}),
  };
  const response = await fetch(INTERNAL_BROWSER_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${String(process.env.MCP_BEARER_TOKEN || "").trim()}`,
      "X-AI-Chat-Internal": "1",
      "X-AI-Chat-Id": chatId,
      "X-AI-Chat-User-Id": userId,
      "X-AI-Chat-Job-Id": String(context.jobId || ""),
      ...internalLeaseHeaders(context),
    },
    body: JSON.stringify(payload),
    // Bounded wait: a hung browser engine must fail fast instead of
    // blocking the tool call (and everything queued behind it) forever.
    signal: AbortSignal.timeout(Number(env("MCP_BROWSER_FETCH_TIMEOUT_MS", "180000"))),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Browser action failed (${response.status})`);
  if (data.screenshot) {
    const { screenshot, ...metadata } = data;
    Object.assign(metadata, await screenshotArtifact(screenshot, "image/jpeg", args, context));
    return { content: [{ type: "text", text: JSON.stringify(metadata, null, 2) }, { type: "image", data: screenshot, mimeType: "image/jpeg" }] };
  }
  return asText(data);
}

export const browserControlHandlers = {
  browser_navigate: handle_browser_navigate,
  browser_snapshot: handle_browser_navigate,
  browser_screenshot: handle_browser_navigate,
  browser_click: handle_browser_navigate,
  browser_type: handle_browser_navigate,
  browser_press: handle_browser_navigate,
  browser_scroll: handle_browser_navigate,
  browser_resize: handle_browser_navigate,
  browser_tabs: handle_browser_navigate,
  browser_extract_text: handle_browser_navigate,
  browser_form_state: handle_browser_navigate,
  browser_batch: handle_browser_navigate,
  browser_wait_for: handle_browser_navigate,
  browser_fill_form: handle_browser_navigate,
  browser_download: handle_browser_navigate,
  browser_drag: handle_browser_navigate,
  browser_hover: handle_browser_navigate,
  browser_select_option: handle_browser_navigate,
  browser_upload_file: handle_browser_navigate,
};

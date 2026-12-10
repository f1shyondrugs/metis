export const SHARED_BROWSER_TOOLS = new Set([
  "browser_navigate",
  "browser_snapshot",
  "browser_take_screenshot",
  "browser_click",
  "browser_type",
  "browser_press_key",
  "browser_wait_for",
  "browser_resize",
  "browser_tabs",
]);

export function sharedBrowserArgs(tool, args = {}) {
  if (tool === "browser_navigate") return { url: args.url, tab_id: args.tab_id };
  if (tool === "browser_snapshot") return { tab_id: args.tab_id };
  if (tool === "browser_take_screenshot") return { tab_id: args.tab_id };
  if (tool === "browser_click") return {
    selector: args.target || args.selector,
    x: args.x,
    y: args.y,
    tab_id: args.tab_id,
  };
  if (tool === "browser_type") return {
    text: args.text,
    selector: args.target || args.selector,
    tab_id: args.tab_id,
  };
  if (tool === "browser_press_key") return { key: args.key, tab_id: args.tab_id };
  if (tool === "browser_wait_for") return {
    selector: args.selector || args.target,
    text: args.text,
    exact: args.exact,
    timeout_ms: args.time ? Math.round(Number(args.time) * 1000) : args.timeout_ms,
    tab_id: args.tab_id,
  };
  if (tool === "browser_resize") return {
    width: args.width,
    height: args.height,
    tab_id: args.tab_id,
  };
  if (tool === "browser_tabs") return {
    action: args.action,
    tab_id: args.index !== undefined ? args.index : args.tab_id,
  };
  return args;
}

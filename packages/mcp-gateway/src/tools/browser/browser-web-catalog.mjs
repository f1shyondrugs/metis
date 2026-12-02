export function browserWebCatalog() {
  return [
  {
    name: "web_search",
    description: "Search the current web through the local SearXNG instance first, with Exa as fallback. Suitable for current information, products, code, and research.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        num_results: { type: "integer", minimum: 1, maximum: 100, default: 10 },
      },
      required: ["query"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  {
    name: "web_fetch",
    description: "Fetch and extract one or more public read-only web pages. Uses the local Scrapling static scraper first for speed, then Exa as fallback. If a page requires login, interaction, JavaScript state, or a challenge, use the persistent browser_* tools instead.",
    inputSchema: { type: "object", properties: { url: { type: "string" }, urls: { type: "array", items: { type: "string" } }, maxChars: { type: "integer", minimum: 1000, maximum: 100000 } }, additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  {
    name: "browser_navigate",
    description: "Navigate the server-side browser to an allowed URL. The browser can reach server localhost URLs from the configured allowlist.",
    inputSchema: { type: "object", properties: { url: { type: "string" }, tab_id: { type: "string" }, frame: { type: "string", description: "Optional frame index or frame URL returned by browser_form_state." } }, required: ["url"], additionalProperties: false },
  },
  {
    name: "browser_snapshot",
    description: "Return the current server-browser accessibility snapshot for selecting and understanding page elements.",
    inputSchema: { type: "object", properties: { tab_id: { type: "string" }, frame: { type: "string", description: "Optional frame index or frame URL returned by browser_form_state." } }, additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: "browser_screenshot",
    description: "Capture the current server-browser page as a JPEG, save it in the account workspace, and return the image plus its path. Use for website references and UI/redesign evidence. Set share:true to get a protected image URL and markdown for the response gallery.",
    inputSchema: { type: "object", properties: { share: { type: "boolean", default: false, description: "Attach this screenshot for the user and return gallery-ready markdown." }, tab_id: { type: "string" }, frame: { type: "string", description: "Optional frame index or frame URL returned by browser_form_state." } }, additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: "browser_click",
    description: "Click a page element by CSS selector, exact/partial visible text, or viewport coordinates. Selectors/text are searched across embedded frames automatically.",
    inputSchema: { type: "object", properties: { selector: { type: "string" }, text: { type: "string" }, exact: { type: "boolean", default: true }, timeout_ms: { type: "integer", minimum: 250, maximum: 30000 }, x: { type: "number" }, y: { type: "number" }, tab_id: { type: "string" }, frame: { type: "string", description: "Optional frame index or frame URL returned by browser_form_state." } }, additionalProperties: false },
  },
  {
    name: "browser_type",
    description: "Fill a page input by selector or type at the current focus. Selectors are searched across embedded frames automatically.",
    inputSchema: { type: "object", properties: { text: { type: "string" }, selector: { type: "string" }, tab_id: { type: "string" }, frame: { type: "string", description: "Optional frame index or frame URL returned by browser_form_state." } }, required: ["text"], additionalProperties: false },
  },
  {
    name: "browser_press",
    description: "Press a keyboard key in the server browser.",
    inputSchema: { type: "object", properties: { key: { type: "string" }, tab_id: { type: "string" }, frame: { type: "string", description: "Optional frame index or frame URL returned by browser_form_state." } }, required: ["key"], additionalProperties: false },
  },
  {
    name: "browser_resize",
    description: "Set the server-browser viewport resolution for the current tab.",
    inputSchema: { type: "object", properties: { width: { type: "integer", minimum: 320, maximum: 2560 }, height: { type: "integer", minimum: 240, maximum: 1600 }, tab_id: { type: "string" }, frame: { type: "string", description: "Optional frame index or frame URL returned by browser_form_state." } }, required: ["width", "height"], additionalProperties: false },
  },
  {
    name: "browser_scroll",
    description: "Scroll the current server-browser page vertically.",
    inputSchema: { type: "object", properties: { delta_y: { type: "number", default: 600 }, tab_id: { type: "string" }, frame: { type: "string", description: "Optional frame index or frame URL returned by browser_form_state." } }, additionalProperties: false },
  },
  {
    name: "browser_tabs",
    description: "List and select tabs in the current server-browser session.",
    inputSchema: { type: "object", properties: { action: { type: "string", enum: ["list", "new", "close", "select"] }, tab_id: { type: "string" }, frame: { type: "string", description: "Optional frame index or frame URL returned by browser_form_state." } }, additionalProperties: false },
  },
  {
    name: "context7_resolve",
    description: "Resolve a library name to the best Context7 library id before querying documentation.",
    inputSchema: { type: "object", properties: { library_name: { type: "string" }, query: { type: "string" } }, required: ["library_name", "query"], additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  {
    name: "context7_query",
    description: "Retrieve current, version-specific library documentation from Context7.",
    inputSchema: { type: "object", properties: { library_id: { type: "string" }, query: { type: "string" } }, required: ["library_id", "query"], additionalProperties: false },
    annotations: { readOnlyHint: true, openWorldHint: true },
  }
  ];
}

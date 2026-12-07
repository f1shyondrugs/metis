export function browserAccessCatalog() {
  return [
  {
    name: "git_status",
    description: "Return git status for the agent workspace.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: "git_diff",
    description: "Return the current unstaged git diff for the agent workspace.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: "browser_extract_text",
    description: "Extract readable text from the current browser page and all embedded frames. Use this instead of reloading or shell inspection.",
    inputSchema: { type: "object", properties: { tab_id: { type: "string" }, frame: { type: "string", description: "Optional frame index or frame URL returned by browser_form_state." } }, additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name:"browser_request_login",
    description:"Secure website login for password, username and email. Opens the normal protected chat form, or fills only this owner's encrypted credentials for the exact HTTPS origin. fields defaults to ['password']; use ['email'] or ['username'] for an earlier login step without a password field. Never request credentials through ordinary chat/ask_user or put their values in tool arguments. Optional selectors identify the fields, never the secret values. The user controls permanent versus chat storage. Returns status only. If the service returns protected_browser_ready, use individual DOM actions in that protected session and retry the visible fields; legacy protected sessions do not support batch or download. Otherwise complete public school/tenant selection on the same tab before requesting visible fields. An isolation or stale-binding error is not a credential fill; never switch to a different browser. After credential fill, submit the website form, verify the actual authentication outcome and continue the original task; stop on rejection instead of guessing credentials.",
    inputSchema:{type:"object",properties:{tab_id:{type:"string"},selector:{type:"string",description:"Visible password input selector"},username_selector:{type:"string"},email_selector:{type:"string"},fields:{type:"array",items:{type:"string",enum:["password","username","email"]},minItems:1,maxItems:3},credential_id:{type:"string",format:"uuid",description:"Optional stable website entry ID from credential_vault_list; exact origin only"},credential_refs:{type:"array",items:{type:"string",maxLength:220},minItems:1,maxItems:3,description:"Whole-field references from one website entry, one for each requested field. Do not combine with credential_id or replace."},replace:{type:"boolean",description:"Request fresh credentials rather than automatic reuse"}},additionalProperties:false},
  },
  {
    name:"mcp_request_credentials",
    description:"Request protected input for named environment variables of an existing account-owned stdio MCP connection. The user enters values in a protected form; the AI receives status only. Never pass secret values in tool arguments. Saved values are encrypted and bound to this account and exact connection target. Existing calls continue; subsequent calls use the updated configuration.",
    inputSchema:{type:"object",properties:{server:{type:"string"},fields:{type:"array",items:{type:"string"},minItems:1,maxItems:32},credential_refs:{type:"array",items:{type:"string",maxLength:220},minItems:1,maxItems:32,description:"Select existing slots on this MCP connection for protected replacement. Alternative to fields; never returns saved values."}},required:["server"],oneOf:[{required:["fields"]},{required:["credential_refs"]}],additionalProperties:false},
  },
  {
    name:"credential_vault_list",
    description:"List this account’s saved website, SSH, local console and MCP environment credential targets and their supported login tools. Returns routing metadata only, never passwords or tokens. Use browser_request_login for website entries and console_connect for SSH/su/sudo entries within the user’s task. A namedEntries result includes stable IDs and field metadata. Use a listed credential_refs token as a whole field, or credential_id where supported. These are routing references, not interpolated values; custom entries have no login adapter. Never select an entry by a duplicate title alone. Credentials are reused only for their exact saved target.",
    inputSchema:{type:"object",properties:{},additionalProperties:false},
    annotations:{readOnlyHint:true},
  },
  ...["console_connect","console_authenticate","console_request_password","console_command","console_read","console_close"].map(name=>({
    name,
    description: name==="console_connect"?"Open an isolated console using SSH or local su/sudo. A verified password prompt opens the normal secure password form in chat; the user chooses permanent or chat-only storage. Passwords never belong in tool arguments. SSH host-key fingerprint is shown; verify it on first use. Existing OS/SSH/PAM/sudo policy is respected, never bypassed.":name==="console_authenticate"?"Replace a local protected console with a fresh broker-owned su/sudo authentication process. The old console is closed; shell state is not preserved. sudo authenticates the console service account, su authenticates the target account. Existing SSH sessions cannot be elevated: connect directly to the target SSH account instead. Opens secure password UI or reuses a credential bound to the new exact target.":name==="console_request_password"?"Request a replacement password for the current verified protected-console authentication prompt. Use after a wrong saved password; never ask through ordinary chat.":name==="console_command"?"Send an ordinary command to the authenticated protected console. Never include passwords. Use console_authenticate for su/sudo; use console_read to observe completion. Root on the Metis host can bypass local secret isolation.":name==="console_read"?"Read redacted output/status from this chat's protected console. Password fragments are buffered and redacted before output; check authenticated status rather than assuming a password was accepted.":"Close this chat's protected console. Chat-only credentials remain until chat deletion or service restart.",
    inputSchema: name==="console_connect"?{type:"object",properties:{method:{type:"string",enum:["ssh","sudo","su"]},user:{type:"string"},host:{type:"string"},port:{type:"integer",minimum:1,maximum:65535},credential_id:{type:"string",format:"uuid",description:"Optional stable console entry ID from credential_vault_list; exact target and SSH host key only"},credential_refs:{type:"array",items:{type:"string",maxLength:220},minItems:1,maxItems:1,description:"One saved console password reference from credential_vault_list. Do not combine with credential_id or replace."},replace:{type:"boolean"}},required:["method","user"],additionalProperties:false}:name==="console_authenticate"?{type:"object",properties:{method:{type:"string",enum:["sudo","su"]},user:{type:"string"},replace:{type:"boolean"}},required:["method","user"],additionalProperties:false}:name==="console_command"?{type:"object",properties:{command:{type:"string",maxLength:16000}},required:["command"],additionalProperties:false}:name==="console_read"?{type:"object",properties:{wait_ms:{type:"integer",minimum:0,maximum:2000}},additionalProperties:false}:{type:"object",properties:{},additionalProperties:false},
  })),
{
    name: "browser_form_state",
    description: "Return structured form controls plus compact text from the page and embedded frames. Controls include a frame hint and stable selector. Prefer this over screenshots or shell/Playwright inspection for forms.",
    inputSchema: { type: "object", properties: { tab_id: { type: "string" }, frame: { type: "string", description: "Optional frame index or frame URL returned by browser_form_state." } }, additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: "browser_batch",
    description: "Execute up to 100 browser actions in one round-trip, including embedded-frame controls. Use for repetitive form filling/clicking instead of one tool call per field.",
    inputSchema: {
      type: "object",
      properties: {
        tab_id: { type: "string" }, frame: { type: "string", description: "Optional frame index or frame URL returned by browser_form_state." },
        include_snapshot: { type: "boolean", default: false },
        steps: {
          type: "array",
          minItems: 1,
          maxItems: 100,
          items: {
            type: "object",
            properties: {
              action: { type: "string", enum: ["click", "type", "press", "scroll", "select_option", "hover", "wait_for"] },
              selector: { type: "string" },
              text: { type: "string" },
              key: { type: "string" },
              value: { type: "string" },
              delta_y: { type: "number" },
              exact: { type: "boolean" },
              timeout_ms: { type: "integer", minimum: 250, maximum: 30000 },
              frame: { type: "string", description: "Optional embedded-frame index or URL." },
            },
            required: ["action"],
            additionalProperties: false,
          },
        },
      },
      required: ["steps"],
      additionalProperties: false,
    },
  },
  {
    name: "browser_wait_for",
    description: "Wait for a selector or visible text condition. Prefer this over fixed wait/sleep calls.",
    inputSchema: {
      type: "object",
      properties: {
        selector: { type: "string" },
        text: { type: "string" },
        exact: { type: "boolean", default: true },
        timeout_ms: { type: "integer", minimum: 250, maximum: 30000, default: 5000 },
        tab_id: { type: "string" }, frame: { type: "string", description: "Optional frame index or frame URL returned by browser_form_state." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "browser_fill_form",
    description: "Fill a browser form field using a CSS selector.",
    inputSchema: {
      type: "object",
      properties: { selector: { type: "string" }, text: { type: "string" }, tab_id: { type: "string" }, frame: { type: "string", description: "Optional frame index or frame URL returned by browser_form_state." } },
      required: ["selector", "text"],
      additionalProperties: false,
    },
  },
  {
    name: "browser_download",
    description: "Trigger a download from the current browser page by clicking a CSS selector.",
    inputSchema: {
      type: "object",
      properties: { selector: { type: "string" }, tab_id: { type: "string" }, frame: { type: "string", description: "Optional frame index or frame URL returned by browser_form_state." } },
      required: ["selector"],
      additionalProperties: false,
    },
  },
  {
    name: "browser_drag",
    description: "Drag an element to a target element (HTML5 and mouse-based drag & drop).",
    inputSchema: {
      type: "object",
      properties: { selector: { type: "string" }, target_selector: { type: "string" }, tab_id: { type: "string" }, frame: { type: "string", description: "Optional frame index or frame URL returned by browser_form_state." } },
      required: ["selector", "target_selector"],
      additionalProperties: false,
    },
  },
  {
    name: "browser_hover",
    description: "Hover over an element by CSS selector (reveals hover menus and tooltips).",
    inputSchema: {
      type: "object",
      properties: { selector: { type: "string" }, tab_id: { type: "string" }, frame: { type: "string", description: "Optional frame index or frame URL returned by browser_form_state." } },
      required: ["selector"],
      additionalProperties: false,
    },
  },
  {
    name: "browser_select_option",
    description: "Select an option in a <select> dropdown by value.",
    inputSchema: {
      type: "object",
      properties: { selector: { type: "string" }, value: { type: "string" }, tab_id: { type: "string" }, frame: { type: "string", description: "Optional frame index or frame URL returned by browser_form_state." } },
      required: ["selector", "value"],
      additionalProperties: false,
    },
  },
  {
    name: "browser_upload_file",
    description: "Upload a local file into a file input on the current browser page.",
    inputSchema: {
      type: "object",
      properties: { selector: { type: "string" }, file_path: { type: "string" }, download_id: { type: "string", description: "A file returned by browser_download in this same ordinary browser session, instead of file_path." }, tab_id: { type: "string" }, frame: { type: "string", description: "Optional frame index or frame URL returned by browser_form_state." } },
      required: ["selector"],
      oneOf: [{required:["file_path"]},{required:["download_id"]}],
      additionalProperties: false,
    },
  }
  ];
}

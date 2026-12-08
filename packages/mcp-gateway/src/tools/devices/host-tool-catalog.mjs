import { DEVICE_TOOL_DESCRIPTIONS } from "./device-routing.mjs";
import { WORKSPACE_SEARCH_TOOLS } from "../files/workspace-search.mjs";
import { FILE_EDIT_DESCRIPTION, FILE_EDIT_PROPERTIES } from "../../../../../remote-client/file-edit.mjs";
import { DESKTOP_OVERLAY_INPUT_SCHEMA } from "./desktop-overlay.mjs";

export function hostToolCatalog(targetProp) {
  return [
  {
    name: "system_info",
    description: DEVICE_TOOL_DESCRIPTIONS.system_info,
    inputSchema: { type: "object", properties: { target: targetProp }, additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: "execute_command",
    description: DEVICE_TOOL_DESCRIPTIONS.execute_command,
    inputSchema: {
      type: "object",
      properties: {
        target: targetProp,
        command: { type: "string" },
        cwd: { type: "string", description: "Working directory on the selected host. For native Linux agent sessions with a filesystem-root workspace, pass an absolute cwd; use a dedicated directory for generated output." },
        timeout: { type: "integer", default: 60, maximum: 3600 },
        sudo: { type: "boolean", default: false },
      },
      required: ["command"],
      additionalProperties: false,
    },
  },
  {
    name: "remote_client_terminal",
    description: DEVICE_TOOL_DESCRIPTIONS.remote_client_terminal,
    inputSchema: {
      type: "object",
      properties: {
        client_id: { type: "string", description: "Exact id from list_remote_clients for the selected online device; not its name/hostname." },
        action: { type: "string", enum: ["open", "input", "close"] },
        cwd: { type: "string" },
        session_id: { type: "string" },
        data: { type: "string" },
      },
      required: ["client_id", "action"],
      additionalProperties: false,
    },
  },
  {
    name: "list_remote_clients",
    description: DEVICE_TOOL_DESCRIPTIONS.list_remote_clients,
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: "computer_use",
    description: DEVICE_TOOL_DESCRIPTIONS.computer_use,
    inputSchema: {
      type: "object",
      properties: {
        client_id: { type: "string", description: "Exact id of the online Remote Device from list_remote_clients (not its name)." },
        operation: { type: "string", enum: ["status", "list_windows", "observe", "move", "click", "key", "type", "scroll", "drag", "press_element", "set_value"] },
        window_id: { type: "string", description: "ID returned by list_windows." },
        observation_id: { type: "string", description: "ID returned by the latest observe result for this window." },
        element_id: { type: "string", description: "Only for press_element/set_value. Use the supported element ID from the same observation of the locally selected macOS window." },
        x: { type: "integer" }, y: { type: "integer" },
        to_x: { type: "integer" }, to_y: { type: "integer" },
        button: { type: "string", enum: ["left", "right", "middle"] },
        count: { type: "integer", minimum: 1, maximum: 3 },
        delta_y: { type: "integer", minimum: -2400, maximum: 2400 },
        key: { type: "string", description: "Key or chord such as Control+A, Tab, Enter, Escape." },
        text: { type: "string", description: "Literal text sent to the focused field." },
      },
      required: ["client_id", "operation"],
      additionalProperties: false,
    },
  },
  {
    name: "list_directory",
    description: "List a directory on any device.",
    inputSchema: { type: "object", properties: { target: targetProp, path: { type: "string" } }, required: ["path"], additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: "read_file",
    description: "Read a UTF-8 text file from the server or a connected remote client. Prefer offset+limit around the relevant region instead of reading the whole file. For a client use target client:<remote-client-id>.",
    inputSchema: { type: "object", properties: { target: targetProp, path: { type: "string" }, offset: { type: "integer", default: 1 }, limit: { type: "integer", default: 200 } }, required: ["path"], additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  ...WORKSPACE_SEARCH_TOOLS,
  {
    name: "repo_search",
    description: "Search the persistent local repository index for relevant files, symbols, imports, and paths before broad filesystem exploration.",
    inputSchema: {
      type: "object",
      properties: {
        root: { type: "string", description: "Repository root. Defaults to the current agent workspace." },
        query: { type: "string" },
        limit: { type: "integer", default: 20, maximum: 100 },
      },
      required: ["query"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "inspect_codebase",
    description: "Return compact indexed codebase findings for a query without dumping whole files.",
    inputSchema: {
      type: "object",
      properties: {
        root: { type: "string", description: "Repository root. Defaults to the current agent workspace." },
        query: { type: "string" },
        limit: { type: "integer", default: 12, maximum: 50 },
      },
      required: ["query"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "verify_work",
    description:
      "Prove work claims with real command output instead of asserting them. Each claim pairs a short label with a command and expected output markers; every command is executed and the result recorded in a per-job evidence ledger (see ledger_review). Use for 'tests pass', 'server is up', 'config applied' style claims. Max 10 claims per call.",
    inputSchema: {
      type: "object",
      properties: {
        claims: {
          type: "array",
          description: "Claims to verify. Each needs label, command, and expect markers.",
          items: {
            type: "object",
            properties: {
              label: { type: "string", description: "Short claim, e.g. 'build passes'" },
              command: { type: "string", description: "Shell command that proves the claim." },
              expect: {
                type: "array",
                items: { type: "string" },
                description: "Substrings that must appear in combined stdout+stderr.",
              },
              reject: {
                type: "array",
                items: { type: "string" },
                description: "Substrings that must NOT appear (e.g. 'error', 'fail').",
              },
              timeout: { type: "integer", default: 30, maximum: 120 },
              target: { type: "string", default: "server", description: "server | laptop | pc" },
            },
            required: ["label", "command"],
            additionalProperties: false,
          },
        },
      },
      required: ["claims"],
      additionalProperties: false,
    },
  },
  {
    name: "ledger_review",
    description:
      "Read the evidence ledger for the current job: every verify_work claim with verified/failed status. Use before reporting task completion so the summary cites real evidence.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: "audio_fingerprint",
    description:
      "Identify or register audio Shazam-style: spectral landmark hashing against a local reference database. Actions: match (identify an audio file), ingest (register a reference track with title/artist), stats (database overview). Requires ffmpeg. Audio argument may be any file ffmpeg can decode.",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["match", "ingest", "stats"], description: "match = identify, ingest = register reference, stats = db overview." },
        audio: { type: "string", description: "Path or URL of the audio (required for match/ingest)." },
        title: { type: "string", description: "Track title (ingest only)." },
        artist: { type: "string", description: "Track artist (ingest only)." },
        source: { type: "string", description: "Where the reference came from, e.g. a URL (ingest only)." },
      },
      required: ["action"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false },
  },
  {
    name: "find_symbol",
    description: "Find functions, classes, interfaces, types, and exported symbols through the persistent repository index.",
    inputSchema: {
      type: "object",
      properties: {
        root: { type: "string", description: "Repository root. Defaults to the current agent workspace." },
        symbol: { type: "string" },
        limit: { type: "integer", default: 20, maximum: 100 },
      },
      required: ["symbol"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "write_file",
    description: "Create or overwrite a UTF-8 text file on the server or a connected remote client. Use a dedicated task directory for generated files; filesystem-root workspaces require an explicit destination for files directly under the root. For a client use target client:<remote-client-id>.",
    inputSchema: { type: "object", properties: { target: targetProp, path: { type: "string" }, content: { type: "string" } }, required: ["path", "content"], additionalProperties: false },
  },
  {
    name: "edit_file",
    description: FILE_EDIT_DESCRIPTION + " For a client use target client:<remote-client-id>.",
    inputSchema: {
      type: "object",
      properties: { target: targetProp, ...FILE_EDIT_PROPERTIES },
      required: ["path"],
      additionalProperties: false,
    },
  },
  {
    name: "delete_file",
    description: "Delete a file on the server or a connected remote client. For a client use target client:<remote-client-id>.",
    inputSchema: { type: "object", properties: { target: targetProp, path: { type: "string" } }, required: ["path"], additionalProperties: false },
  },
  {
    name: "docker_ps",
    description: "List Docker containers on a Linux device.",
    inputSchema: { type: "object", properties: { target: targetProp, all: { type: "boolean", default: true } }, additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: "service_control",
    description: DEVICE_TOOL_DESCRIPTIONS.service_control,
    inputSchema: {
      type: "object",
      properties: {
        target: targetProp,
        action: { type: "string", enum: ["status", "restart", "start", "stop", "logs"] },
        service: { type: "string" },
        user_service: { type: "boolean", default: false },
        lines: { type: "integer", default: 150 },
      },
      required: ["action", "service"],
      additionalProperties: false,
    },
  },
  {
    name: "desktop_overlay",
    description: DEVICE_TOOL_DESCRIPTIONS.desktop_overlay,
    inputSchema: DESKTOP_OVERLAY_INPUT_SCHEMA,
  },
  {
    name: "windows_ui",
    description: DEVICE_TOOL_DESCRIPTIONS.windows_ui,
    inputSchema: {
      type: "object",
      properties: {
        client_id: { type: "string", description: "Exact id from list_remote_clients for the selected Windows device; not its name/hostname. Pass explicitly for a named device." },
        approval_id: { type: "string", description: "Previously approved remote action ID for an exact retry." },
        action: { type: "string" },
        selector: { type: "string" },
        second: { type: "string", description: "Second positional value, such as set-value value or drag destination." },
        app: { type: "string", description: "Process/app name used with -a." },
        window: { type: "string", description: "Window HWND used with -w." },
        extra_args: { type: "array", items: { type: "string" } },
        timeout: { type: "integer", default: 120, maximum: 3600 },
      },
      required: ["action"],
      additionalProperties: false,
    },
  },
  {
    name: "windows_screenshot",
    description: DEVICE_TOOL_DESCRIPTIONS.windows_screenshot,
    inputSchema: {
      type: "object",
      properties: {
        client_id: { type: "string", description: "Exact id from list_remote_clients for the selected Windows device; not its name/hostname. Pass explicitly for a named device." },
        approval_id: { type: "string", description: "Previously approved remote action ID for an exact retry." },
        selector: { type: "string", default: "window" },
        app: { type: "string" },
        window: { type: "string" },
        share: { type: "boolean", default: false, description: "Save a server copy and attach it for the user; returns gallery-ready markdown." },
        capture_screen: { type: "boolean", default: false },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "electron_test",
    description: DEVICE_TOOL_DESCRIPTIONS.electron_test,
    inputSchema: {
      type: "object",
      properties: {
        client_id: { type: "string", description: "Exact id from list_remote_clients for the selected Windows device; not its name/hostname. Pass explicitly for a named device." },
        approval_id: { type: "string", description: "Previously approved remote action ID for an exact retry." },
        project_path: { type: "string", description: "Absolute Windows project directory, for example C:\\Users\\User\\Documents\\Pointer." },
        action: { type: "string", enum: ["analyze", "install", "audit", "lint", "typecheck", "unit", "e2e", "build", "package", "full", "launch"] },
        command: { type: "string", description: "Optional explicit command override." },
        timeout: { type: "integer", default: 1800, maximum: 3600 },
      },
      required: ["project_path", "action"],
      additionalProperties: false,
    },
  },
  {
    name: "windows_desktop_job",
    description: DEVICE_TOOL_DESCRIPTIONS.windows_desktop_job,
    inputSchema: {
      type: "object",
      properties: {
        client_id: { type: "string", description: "Exact id from list_remote_clients for the selected Windows device; not its name/hostname. Pass explicitly for a named device." },
        approval_id: { type: "string", description: "Previously approved remote action ID for an exact retry." },
        command: { oneOf: [{ type: "string" }, { type: "array", items: { type: "string" } }], description: "Verified device-local command. A string runs via cmd.exe; an array is [executable, ...args]. For PowerShell pass an explicit powershell.exe command/argument array." },
        cwd: { type: "string", description: "Optional existing directory on the selected Windows device; omit to use its default working directory." },
        action: { type: "string", enum: ["run", "spawn"], default: "run" },
        timeout: { type: "integer", default: 600, maximum: 3600 },
        env: { type: "object", additionalProperties: { type: "string" } },
      },
      required: ["command"],
      additionalProperties: false,
    },
  }
  ];
}

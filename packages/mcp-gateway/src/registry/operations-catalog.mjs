import { DEVICE_TOOL_DESCRIPTIONS } from "../tools/devices/device-routing.mjs";

export function operationsCatalog() {
  return [
  {
    name: "workflow_save",
    description: "Save a reusable workflow of allowlisted core gateway tool calls.",
    inputSchema: { type: "object", properties: { name: { type: "string" }, description: { type: "string", default: "" }, steps: { type: "array", minItems: 1, maxItems: 25, items: { type: "object", properties: { tool: { type: "string", enum: ["execute_command", "service_control", "docker_ps", "system_info", "list_directory", "read_file", "write_file", "electron_test", "windows_desktop_job", "windows_ui"] }, arguments: { type: "object" } }, required: ["tool", "arguments"], additionalProperties: false } }, overwrite: { type: "boolean", default: false } }, required: ["name", "description", "steps"], additionalProperties: false },
  },
  { name: "workflow_list", description: "List saved workflows.", inputSchema: { type: "object", properties: {}, additionalProperties: false }, annotations: { readOnlyHint: true } },
  { name: "workflow_get", description: "Get a saved workflow.", inputSchema: { type: "object", properties: { name: { type: "string" } }, required: ["name"], additionalProperties: false }, annotations: { readOnlyHint: true } },
  { name: "workflow_delete", description: "Delete a saved workflow.", inputSchema: { type: "object", properties: { name: { type: "string" } }, required: ["name"], additionalProperties: false } },
  { name: "workflow_run", description: "Run a saved workflow in order, stopping at the first failure. Use dry_run to validate without device side effects.", inputSchema: { type: "object", properties: { name: { type: "string" }, dry_run: { type: "boolean", default: false } }, required: ["name"], additionalProperties: false } },
  { name: "assistant_status", description: DEVICE_TOOL_DESCRIPTIONS.assistant_status, inputSchema: { type: "object", properties: {}, additionalProperties: false }, annotations: { readOnlyHint: true } },
  {
    name: "gateway_bootstrap",
    description: "Return the public bootstrap document with connection URL, transport, and discovery tool names.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: "search_registry",
    description: "Search the complete mirrored official MCP Registry for installable servers. Delegates to the registry-autobroker child.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        limit: { type: "integer", default: 20 },
        installable_only: { type: "boolean", default: false },
      },
      required: ["query"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  {
    name: "registry_status",
    description: "Show official MCP Registry sync state, catalog version, total entries, and knowledge targets.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: "registry_changes",
    description: "Return catalog additions, updates, deletions, and provisioning events after a timestamp.",
    inputSchema: {
      type: "object",
      properties: { since: { type: "string" }, limit: { type: "integer", default: 100 } },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "provision_registry_server",
    description: "Provision a public Streamable HTTP, npm, PyPI, or OCI MCP from the official registry in a restricted Docker runtime.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string" },
        method: { type: "string", enum: ["auto", "remote", "package"], default: "auto" },
        enable: { type: "boolean", default: true },
        probe: { type: "boolean", default: true },
      },
      required: ["name"],
      additionalProperties: false,
    },
  },
  {
    name: "test_mcp_server",
    description: "Run an MCP handshake (initialize + tools/list) against a registered server and return the result without enabling it.",
    inputSchema: {
      type: "object",
      properties: { server: { type: "string" } },
      required: ["server"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "sync_project_rules",
    description: "Register a project path for automatic MCP knowledge synchronization on all configured devices.",
    inputSchema: {
      type: "object",
      properties: {
        device: { type: "string", enum: ["server", "pc", "laptop"], default: "server" },
        project_path: { type: "string" },
        clients: { type: "array", items: { type: "string", enum: ["agents", "claude", "gemini", "copilot", "cursor", "opencode"] } },
      },
      required: ["project_path"],
      additionalProperties: false,
    },
  },
  {
    name: "get_catalog_version",
    description: "Return the current official MCP Registry catalog version, entry count, and last sync time.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: "get_catalog_changes",
    description: "Return recent changes from the official MCP Registry catalog since a given timestamp.",
    inputSchema: {
      type: "object",
      properties: { since: { type: "string" }, limit: { type: "integer", default: 50 } },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "list_recent_errors",
    description: "List recent centralized Metis error logs. Use first when the user reports a UI/UX bug or something feels broken.",
    inputSchema: {
      type: "object",
      properties: {
        hours: { type: "number", default: 24, minimum: 0.01 },
        source: { type: "string", enum: ["frontend", "api", "worker", "ws", "telegram", "browser", "system"] },
        level: { type: "string", enum: ["error", "warn", "info"] },
        limit: { type: "integer", default: 50, minimum: 1, maximum: 500 },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "read_error_log_detail",
    description: "Read one full error log entry, including stack and context JSON.",
    inputSchema: { type: "object", properties: { id: { type: "integer", minimum: 1 } }, required: ["id"], additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: "clear_error_logs",
    description: "Delete error logs older than older_than_hours (default 336 = 14 days). Destructive diagnostic cleanup.",
    inputSchema: { type: "object", properties: { older_than_hours: { type: "number", default: 336, minimum: 1 } }, additionalProperties: false },
  },
  {
    name: "get_connection_instructions",
    description: "Return client-specific MCP connection configuration for Claude Code, Codex, Hermes, Gemini CLI, OpenCode, and Cursor.",
    inputSchema: {
      type: "object",
      properties: { client: { type: "string", description: "Optional client name to filter (claude, codex, hermes, gemini, opencode, cursor)." } },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  }
  ];
}

import { DEVICE_TOOL_DESCRIPTIONS } from "../tools/devices/device-routing.mjs";
import { ASK_USER_DESCRIPTION, ASK_USER_INPUT_SCHEMA } from "../tools/conversation/question-schema.mjs";
import { RUNTIME_PERMISSION_TOOL } from "../policy/runtime-permissions.mjs";
import { AGENT_RUNTIME_SCHEMA } from "../../../../shared/contracts/agent-runtime-policy.mjs";

const subchatModelSelection = {
  modelId: { type: "string", minLength: 1, maxLength: 300, description: "Exact available model from this account's connected providers. Never guess an ID." },
  modelOptions: { type: "object", additionalProperties: true, description: "Complete model-option selection as JSON, as in the composer. Use only declared keys and allowed values for that model (including supported custom generation options). Omit to keep existing choices on the same model; {} resets them. This cannot change permissions or override project/chain locks." },
};
export function integrationCatalog() {
  return [
  {
    name: "gateway_status",
    description: DEVICE_TOOL_DESCRIPTIONS.gateway_status,
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: "list_mcp_servers",
    description: "List the dynamic MCP registry. Disabled entries show integrations that still need authorization.",
    inputSchema: { type: "object", properties: { include_disabled: { type: "boolean", default: true } }, additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: "search_tools",
    description: "Search tools on enabled child MCP servers. Use only when you do not already know the gateway tool name (read_file, edit_file, execute_command, …). Do not call this at the start of ordinary tasks.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        server: { type: "string", description: "Optional child MCP id." },
        limit: { type: "integer", default: 20 },
      },
      required: ["query"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "list_server_tools",
    description: "List full tool schemas from one child MCP server.",
    inputSchema: { type: "object", properties: { server: { type: "string" }, refresh: { type: "boolean", default: false } }, required: ["server"], additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: "call_mcp_tool",
    description: "Call any tool exposed by a registered child MCP server.",
    inputSchema: {
      type: "object",
      properties: {
        server: { type: "string" },
        tool: { type: "string" },
        arguments: { type: "object", additionalProperties: true, default: {} },
      },
      required: ["server", "tool"],
      additionalProperties: false,
    },
  },
  {
    name: "notify",
    description: "Send a custom notification to this account’s selected Remote Client desktop apps, including when the browser is closed. Requires Remote Client notifications enabled globally and for the device. Offline devices queue delivery; the response reports delivery status. No shell command is executed.",
    inputSchema: { type: "object", properties: { title: { type: "string", minLength: 1, maxLength: 160 }, body: { type: "string", maxLength: 2000 } }, required: ["title"], additionalProperties: false },
  },
  {
    name: "ask_user",
    description: ASK_USER_DESCRIPTION,
    inputSchema: ASK_USER_INPUT_SCHEMA,
  },
  {
    name: "request_mode_change",
    description: "Required when the current mode cannot perform the user's requested action. Use the exact mode ID: agent for implementation/file changes, plan for read-only planning, or ask for read-only answers; custom mode IDs are supplied in the chat instructions. Opens a real confirmation prompt for switching this chat to another mode; do not ask the user to change modes manually in text. After confirmation the new policy applies immediately in this same run.",
    inputSchema: {
      type: "object",
      properties: {
        modeId: { type: "string", description: "Target built-in or custom mode id." },
        reason: { type: "string", description: "Why the mode change is needed." },
      },
      required: ["modeId"],
      additionalProperties: false,
    },
  },
  RUNTIME_PERMISSION_TOOL,
  {
    name: "wait",
    description: "Pause this agent for a bounded amount of time. Use this when work is expected to finish asynchronously; the wait always has a server-enforced maximum.",
    inputSchema: {
      type: "object",
      properties: {
        duration: { type: "string", enum: ["10s", "60s", "5m"], default: "60s" },
        durationMs: { type: "integer", minimum: 1000, maximum: 900000 },
        reason: { type: "string" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "wait_for",
    description: "Observe an existing Metis lifecycle event without starting work. subagent.terminal takes a direct child job ID and returns its terminal status (including failure or cancellation). browser.download.completed takes a tab ID and observes the next successful browser_download in this chat; no replay. Returns matched, timed_out, or cancelled; cancelling stops observation only. Interactive leased runs only.",
    inputSchema: {
      type: "object",
      properties: {
        event: { type: "string", enum: ["subagent.terminal", "browser.download.completed"] },
        targetId: { type: "string", pattern: "^[A-Za-z0-9_-]{1,128}$", description: "Child job ID or browser tab ID, depending on the event." },
        timeoutMs: { type: "integer", minimum: 1, maximum: 30000, default: 10000 },
      },
      required: ["event", "targetId"],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "project_handoff",
    description: "Assign a real task to a named agent in the current project; wait for its result, read activity, inspect status, cancel, stop, or retry. cancel/stop with handoffId cancels that assignment and its descendants; with agentId it stops the teammate’s work without archiving them. Runtime uses the owner’s Agent Settings default (30 minutes when unset) and supports custom durations from 15 minutes or Unlimited (timeoutMs: 0), including wait=false. When enabled in project settings and the active mode allows writes, create_agent creates a teammate from agent fields, update_agent edits agentId using an agent patch, and archive_agent archives agentId while preserving history. Team management is disabled by default. Sender identity and permission limits come from the active run. Mirrored chat messages never execute tasks. Status/list are read-only and return immediately; wait only applies to delegate/retry. Your incoming assignment completes when you return your result.",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", enum: ["delegate", "status", "list", "cancel", "stop", "retry", "create_agent", "update_agent", "archive_agent"], default: "delegate" },
        agentId: { type: "string", description: "Existing teammate ID for update_agent, archive_agent, cancel or stop." },
        agent: {
          type: "object",
          description: "Teammate fields for create_agent (name and role required) or an update_agent patch. Model and permissions are inherited from the active run.",
          properties: {
            name: { type: "string", maxLength: 120 },
            role: { type: "string", maxLength: 120 },
            systemPrompt: { type: "string", maxLength: 20000 },
            color: { type: "string", pattern: "^#[0-9a-fA-F]{6}$" },
            supervisorId: { type: ["string", "null"] },
          },
          additionalProperties: false,
        },
        recipientAgentId: { type: "string" },
        task: { type: "string" },
        context: { type: "string" },
        handoffId: { type: "string" },
        idempotencyKey: { type: "string" },
        wait: { type: "boolean", default: true },
        timeoutMs: AGENT_RUNTIME_SCHEMA,
      },
      additionalProperties: false,
    },
  },
  {
    name: "delegate_subagent",
    description: "Delegate a task to a reusable Metis Sub-chat. The chatId persists across parent runs; use subchat_search and subchat_send later. Use wait=false to launch independent workstreams in parallel, then subagent_status to collect them before final synthesis. Use subagent_cancel with agentId to stop a child and its descendants. Runtime uses the owner’s Agent Settings default (30 minutes when unset) and supports custom durations from 15 minutes or Unlimited (timeoutMs: 0), even with wait=false. The child inherits the parent mode policy, so delegation cannot bypass read-only restrictions.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "Short human-readable subagent name." },
        prompt: { type: "string", description: "Tight, self-contained delegated task. Avoid overlapping file ownership with sibling agents." },
        ...subchatModelSelection,
        modelId: { ...subchatModelSelection.modelId, description: "Exact available model from this account's connected providers. Never guess an ID. Omitting it runs the sub-chat on YOUR OWN model, often the most expensive one, which uses up the user's quota: for simple, read-only or mechanical work choose a smaller available model." },
        modeId: { type: "string", description: "Optional narrower child mode when the parent is in Agent mode." },
        wait: { type: "boolean", default: true, description: "Wait for the child result. Set false when launching several independent subagents in parallel." },
        timeoutMs: AGENT_RUNTIME_SCHEMA,
      },
      required: ["prompt"],
      additionalProperties: false,
    },
  },
  {
    name: "subchat_search",
    description: "Find reusable Sub-chats directly delegated from this chat, including earlier runs. Searches titles and recent message text. To read or search earlier pages in a specific Sub-chat, pass its chatId and the returned nextBefore. Use nextOffset to continue listing chats. Results contain bounded excerpts, not tool logs.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", maxLength: 240 },
        chatId: { type: "string", minLength: 1, maxLength: 160 },
        before: { type: "integer", minimum: 1 },
        offset: { type: "integer", minimum: 0, maximum: 50000 },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "subchat_send",
    description: "Send a follow-up to an existing Sub-chat from this parent chat. Keeps its chat ID, transcript and saved permissions. Optionally select a connected model and its options for the new run. The same requestId makes retries safe within this run. An active Sub-chat is not interrupted. Set wait=false to collect later with subagent_status using the new agentId.",
    inputSchema: {
      type: "object",
      properties: {
        chatId: { type: "string", minLength: 1, maxLength: 160 },
        prompt: { type: "string", minLength: 1, maxLength: 100000 },
        ...subchatModelSelection,
        requestId: { type: "string", minLength: 1, maxLength: 120 },
        wait: { type: "boolean", default: true },
        timeoutMs: AGENT_RUNTIME_SCHEMA,
      },
      required: ["chatId", "prompt", "requestId"],
      additionalProperties: false,
    },
  },
  {
    name: "subchat_configure",
    description: "Change a directly delegated idle Sub-chat's model or model options without starting a run. Use subchat_search with its chatId to inspect saved settings and current model contract. Active runs and project/model-chain locks are not overridden.",
    inputSchema: {type:"object", properties:{chatId:{type:"string", minLength:1,maxLength:160}, ...subchatModelSelection}, required:["chatId"], additionalProperties:false},
  },
  {
    name: "subagent_cancel",
    description: "Stop one delegated Metis subagent and all of its descendants by agentId. Only children of the active run can be stopped; siblings and completed runs stay intact. History is preserved. Repeated cancellation is safe.",
    inputSchema: {
      type: "object",
      properties: { agentId: { type: "string", minLength: 1 } },
      required: ["agentId"],
      additionalProperties: false,
    },
  },
  {
    name: "subagent_status",
    description: "Inspect delegated subagents for this chat and optionally wait for a status change. Returns compact status data while preserving full tool logs in the chat.",
    inputSchema: {
      type: "object",
      properties: {
        agentId: { type: "string" },
        waitMs: { type: "integer", minimum: 0, maximum: 300000, default: 0 },
        afterEventId: { type: "integer", minimum: 0, default: 0 },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: "ensure_capability",
    description: "Find an existing matching tool, or autonomously search the complete official MCP Registry, provision and probe the best supported MCP, then return its available tools. Use this when a requested capability is not already visible.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Concrete capability needed, for example PostgreSQL schema inspection, Jira issues, or PDF processing." },
        auto_provision: { type: "boolean", default: false },
        registry_limit: { type: "integer", default: 8, minimum: 1, maximum: 25 },
        method: { type: "string", enum: ["auto", "remote", "package"], default: "auto" },
      },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    name: "sync_agent_knowledge",
    description: "Write or update managed MCP instructions for AGENTS.md, CLAUDE.md, GEMINI.md, Copilot, Cursor, and OpenCode on the server, Windows PC, or laptop.",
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
    name: "upsert_mcp_server",
    description: "Add or update a remote URL or stdio MCP server in the dynamic registry. The server remains centrally available through this gateway URL.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", pattern: "^[a-z0-9][a-z0-9._-]{1,63}$" },
        name: { type: "string" },
        kind: { type: "string", enum: ["remote", "stdio"] },
        url: { type: "string" },
        command: { type: "string" },
        args: { type: "array", items: { type: "string" } },
        env: { type: "object", additionalProperties: { type: "string" } },
        headers: { type: "object", additionalProperties: { type: "string" } },
        enabled: { type: "boolean", default: true },
        create_only: { type: "boolean", description: "Do not replace an existing registry entry." },
        tags: { type: "array", items: { type: "string" } },
        note: { type: "string" },
      },
      required: ["id", "name", "kind"],
      additionalProperties: false,
    },
  },
  {
    name: "set_mcp_server_enabled",
    description: "Enable or disable one child MCP server.",
    inputSchema: { type: "object", properties: { server: { type: "string" }, enabled: { type: "boolean" } }, required: ["server", "enabled"], additionalProperties: false },
  }
  ];
}

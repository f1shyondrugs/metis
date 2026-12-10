import { ISSUE_TOOL_CATEGORIES } from "../tools/notebooks/issue-tools.mjs";
import { CALENDAR_TOOL_CATEGORIES } from "../tools/calendar/calendar-tools.mjs";
import { RESEARCH_TOOLS } from "../tools/research/research-tools.mjs";

// Keep authorization metadata separate from tool names. A name-based fallback
// makes a newly added or child-MCP tool inherit a permission accidentally.
// Unknown tools are therefore denied whenever a run has a capability manifest
// unless the manifest grants that exact tool explicitly.
const TOOL_CATEGORIES = new Map([
  ...ISSUE_TOOL_CATEGORIES,
  ...CALENDAR_TOOL_CATEGORIES,
  ["inspect_image", "read"],
  ["provide_file", "write"],
  ["create_automation", "write"],
  ["list_automations", "read"],
  ["update_automation", "write"],
  ["run_automation", "write"],
  ["pause_automation", "write"],
  ["resume_automation", "write"],
  ["delete_automation", "write"],
  ["write_todos", "plan"],
  ["complete_goal", "write"],
  ["create_plan", "plan"],
  ["create_canvas", "plan"],
  ["edit_plan", "plan"],
  ["edit_canvas", "plan"],
  ["update_chat_title", "write"],
  ["update_chat_keywords", "write"],
  ["search_chats", "read"],
  ["list_projects", "read"],
  ["list_chat_titles", "read"],
  ["move_chat_to_project", "write"],
  ["list_project_rules", "read"],
  ["save_project_rule", "write"],
  ["context_search", "read"],
  ["context_profile", "read"],
  ["context_remember", "memory"],
  ["list_notes", "read"],
  ["search_notes", "read"],
  ["create_note", "memory"],
  ["update_note", "memory"],
  ["list_memories", "read"],
  ["add_memory", "memory"],
  ["edit_memory", "memory"],
  ["delete_memory", "memory"],
  ["list_workspaces", "read"],
  ["delete_plan", "plan"],
  ["delete_canvas", "plan"],
  ["git_status", "read"],
  ["git_diff", "read"],
  ["browser_extract_text", "browser"],
  ["browser_form_state", "browser"],
  ["browser_request_login", "browser"],
  ["credential_vault_list", "read"],
  ["mcp_request_credentials", "write"],
  ["console_connect", "terminal"],
  ["console_authenticate", "terminal"],
  ["console_request_password", "terminal"],
  ["console_command", "terminal"],
  ["console_read", "read"],
  ["console_close", "terminal"],
  ["browser_batch", "browser"],
  ["browser_wait_for", "browser"],
  ["browser_fill_form", "browser"],
  ["browser_download", "browser"],
  ["browser_drag", "browser"],
  ["browser_hover", "browser"],
  ["browser_select_option", "browser"],
  ["browser_upload_file", "browser"],
  ["gateway_status", "read"],
  ["list_mcp_servers", "read"],
  ["search_tools", "read"],
  ["list_server_tools", "read"],
  ["call_mcp_tool", "read"],
  ["notify", "write"],
  ["ask_user", "read"],
  ["request_mode_change", "read"],
  ["request_runtime_mode_change", "read"],
  ["wait", "read"],
  ["wait_for", "read"],
  ["delegate_subagent", "subagent"],
  ["subchat_search", "read"],
  ["subchat_send", "subagent"],
  ["subchat_configure", "subagent"],
  ["project_handoff", "subagent"],
  ["subagent_status", "read"],
  ["subagent_cancel", "subagent"],
  ["ensure_capability", "write"],
  ["sync_agent_knowledge", "write"],
  ["upsert_mcp_server", "write"],
  ["set_mcp_server_enabled", "write"],
  ...RESEARCH_TOOLS.map(tool => [tool.name, "read"]),
  ["research_plan", "plan"],
  ["research_report", "write"],
  ["research_progress", "plan"],
  ["web_search", "read"],
  ["web_fetch", "read"],
  ["browser_navigate", "browser"],
  ["browser_snapshot", "browser"],
  ["browser_screenshot", "browser"],
  ["browser_click", "browser"],
  ["browser_type", "browser"],
  ["browser_press", "browser"],
  ["browser_resize", "browser"],
  ["browser_scroll", "browser"],
  ["browser_tabs", "browser"],
  ["context7_resolve", "read"],
  ["context7_query", "read"],
  ["system_info", "read"],
  ["execute_command", "terminal"],
  ["remote_client_terminal", "remote"],
  ["list_remote_clients", "remote"],
  ["computer_use", "remote"],
  ["desktop_overlay", "remote"],
  ["list_directory", "read"],
  ["read_file", "read"],
  ["repo_search", "read"],
  ["grep_search", "read"],
  ["file_search", "read"],
  ["inspect_codebase", "read"],
  ["find_symbol", "read"],
  ["write_file", "write"],
  ["edit_file", "write"],
  ["delete_file", "write"],
  ["docker_ps", "terminal"],
  ["service_control", "terminal"],
  ["windows_ui", "remote"],
  ["windows_screenshot", "remote"],
  ["electron_test", "remote"],
  ["windows_desktop_job", "remote"],
  ["workflow_save", "write"],
  ["workflow_list", "read"],
  ["workflow_get", "read"],
  ["workflow_delete", "write"],
  ["workflow_run", "write"],
  ["assistant_status", "read"],
  ["gateway_bootstrap", "write"],
  ["search_registry", "read"],
  ["registry_status", "read"],
  ["registry_changes", "read"],
  ["provision_registry_server", "write"],
  ["test_mcp_server", "read"],
  ["sync_project_rules", "write"],
  ["get_catalog_version", "read"],
  ["get_catalog_changes", "read"],
  ["list_recent_errors", "read"],
  ["read_error_log_detail", "read"],
  ["clear_error_logs", "write"],
  ["get_connection_instructions", "read"],
  ["verify_work", "terminal"],
  ["ledger_review", "read"],
  ["audio_fingerprint", "read"],
]);

// Older runs may still call the former name; expose only notify in discovery.
export function canonicalToolName(name) {
  return name === "customnotify" ? "notify" : name;
}

export function toolPolicyKey(overrides, name) {
  return name === "notify" && !Object.prototype.hasOwnProperty.call(overrides || {}, "notify") ? "customnotify" : name;
}

export function modeToolCategory(name) {
  return TOOL_CATEGORIES.get(canonicalToolName(String(name).toLowerCase())) || "unknown";
}

export function runtimeModeRequiresApproval(runtimeMode, toolCategory) {
  const mode = String(runtimeMode || process.env.AI_CHAT_RUNTIME_MODE || "").trim();
  return mode === "approval-required"
    ? toolCategory === "terminal" || toolCategory === "write"
    : mode === "auto-accept-edits" && toolCategory === "terminal";
}

export function runtimeApprovalRequiredForTool(name, context = {}) {
  const runtimeMode = String(context.runtimeMode || process.env.AI_CHAT_RUNTIME_MODE || "").trim();
  const required = runtimeModeRequiresApproval(runtimeMode, modeToolCategory(name));
  if (required && context.automation) {
    throw new Error(`${name} requires interactive approval and is unavailable during an automation run.`);
  }
  return required;
}

export function approvalPatternFor(toolName, input) {
  const name = String(toolName || "").trim();
  const rawInput = String(typeof input === "string" ? input : JSON.stringify(input ?? {})).trim();
  return `${name}:${rawInput}`.slice(0, 2000);
}

export function shouldAutoApprove(patterns, toolName, input) {
  if (!Array.isArray(patterns) || !patterns.length) return false;
  const target = approvalPatternFor(toolName, input);
  return patterns.some((pattern) => target.startsWith(String(pattern || "").trim().slice(0, 2000)));
}

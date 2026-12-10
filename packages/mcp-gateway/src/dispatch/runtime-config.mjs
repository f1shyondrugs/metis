import { Agent } from "undici";
import { ISSUE_ACTIONS } from "../tools/notebooks/issue-tools.mjs";
import { CALENDAR_ACTIONS } from "../tools/calendar/calendar-tools.mjs";
import { WorkflowStore } from "./workflow-store.mjs";
import path from "node:path";
import os from "node:os";
import { isDockerEnv, rewriteDockerServiceUrl } from "../../../../shared/contracts/docker-urls.mjs";

export const env = (name, fallback = "") => process.env[name]?.trim() || fallback;
const boolEnv = (name, fallback = false) => {
  const value = env(name).toLowerCase();
  return value ? ["1", "true", "yes", "on"].includes(value) : fallback;
};
export const APP_NAME = env("APP_NAME", "Metis AI");
export const PORT = Number.parseInt(env("MCP_PORT", "8787"), 10);
export const LISTEN_HOST = env("MCP_HOST", isDockerEnv() ? "0.0.0.0" : "127.0.0.1");
export const ROOT = env("AI_CHAT_ROOT", process.cwd());
export const STATE_DIR = env("AI_CHAT_MCP_STATE_DIR", path.join(ROOT, "data", "mcp-state"));

export const PUBLIC_URL = env("MCP_PUBLIC_URL", `http://127.0.0.1:${PORT}`);
// Internal calls must stay on the local app, never go out through the public
// URL: behind a proxy (e.g. Cloudflare) long waits for sub-chats hit its ~100 s
// limit and fail with an HTML 504 page. Native installs configure the question
// endpoint on loopback; its origin is the app's internal origin.
function originOf(value) {
  try { return value ? new URL(value).origin : ""; } catch { return ""; }
}
export const INTERNAL_ORIGIN = isDockerEnv()
  ? rewriteDockerServiceUrl(env("AI_CHAT_INTERNAL_ORIGIN") || "http://app:3100", "app", 3100)
  : env("AI_CHAT_INTERNAL_ORIGIN") || originOf(env("AI_CHAT_INTERNAL_URL")) || env("AI_CHAT_PUBLIC_URL");

/** A proxy's HTML error page is useless to the model; keep its title only. */
export function readableErrorBody(body, max = 500) {
  const text = String(body || "");
  if (/^\s*(<!doctype html|<html)/i.test(text)) {
    const title = text.match(/<title>([\s\S]*?)<\/title>/i)?.[1]?.replace(/\s+/g, " ").trim();
    return `${title || "HTML error page"} (returned by a proxy in front of the app, not by Metis)`;
  }
  return text.slice(0, max);
}
function configuredInternalUrl(name, route) {
  const configured = env(name);
  if (configured) return rewriteDockerServiceUrl(configured, "app", 3100);
  if (!INTERNAL_ORIGIN) {
    throw new Error(`${name} is not configured; set the explicit Metis internal runtime URL`);
  }
  return rewriteDockerServiceUrl(`${INTERNAL_ORIGIN.replace(/\/+$/, "")}${route}`, "app", 3100);
}
export const INTERNAL_URL = configuredInternalUrl("AI_CHAT_INTERNAL_URL", "/api/internal/mcp-question");
export const INTERNAL_APPROVAL_URL = configuredInternalUrl("AI_CHAT_MCP_APPROVAL_URL", "/api/internal/mcp-approval");
export const INTERNAL_WORKSPACE_URL = configuredInternalUrl("AI_CHAT_WORKSPACE_URL", "/api/internal/mcp-workspace");
export const INTERNAL_CHAT_URL = configuredInternalUrl("AI_CHAT_CHAT_URL", "/api/internal/mcp-chat");
export const INTERNAL_NOTES_URL = configuredInternalUrl("AI_CHAT_NOTES_URL", "/api/internal/mcp-notes");
export const INTERNAL_ISSUES_URL = configuredInternalUrl("AI_CHAT_ISSUES_URL", "/api/internal/mcp-issues");
export const INTERNAL_CALENDAR_URL = configuredInternalUrl("AI_CHAT_CALENDAR_URL", "/api/internal/mcp-calendar");
export const INTERNAL_MEMORY_URL = configuredInternalUrl("AI_CHAT_MEMORY_URL", "/api/internal/mcp-memory");

export const INTERNAL_BROWSER_URL = configuredInternalUrl("AI_CHAT_BROWSER_URL", "/api/internal/browser");
export const INTERNAL_AGENT_STATE_URL = configuredInternalUrl("AI_CHAT_AGENT_STATE_URL", "/api/internal/mcp-agent-state");
export const INTERNAL_SUBAGENT_URL = configuredInternalUrl("AI_CHAT_SUBAGENT_URL", "/api/internal/mcp-subagent");
export const INTERNAL_PROJECT_HANDOFF_URL = configuredInternalUrl("AI_CHAT_PROJECT_HANDOFF_URL", "/api/internal/project-handoff");
export const INTERNAL_REMOTE_CLIENT_URL = configuredInternalUrl("AI_CHAT_REMOTE_CLIENT_URL", "/api/internal/remote-client");
export const INTERNAL_AUTOMATION_URL = configuredInternalUrl("AI_CHAT_AUTOMATION_URL", "/api/internal/mcp-automation");
export const INTERNAL_FILE_URL = configuredInternalUrl("AI_CHAT_FILE_URL", "/api/internal/mcp-file");
// The run owns its timeout. Waiting for its result must not hit fetch's default five-minute header limit.
export const agentRuntimeDispatcher = new Agent({ headersTimeout: 0, bodyTimeout: 0 });

export function requestSignal(signal, timeoutMs) {
  const timeout = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

export function internalLeaseHeaders(context = {}) {
  return {
    "X-AI-Chat-Worker-Id": String(context.workerId || process.env.AI_CHAT_WORKER_ID || ""),
    "X-AI-Chat-Lease-Token": String(context.leaseToken || process.env.AI_CHAT_JOB_LEASE_TOKEN || ""),
  };
}
export const ENABLE_OPTIONAL_MCP = boolEnv("MCP_ENABLE_OPTIONAL_SERVERS");
export const ENABLE_REMOTE_MCP = boolEnv("MCP_ENABLE_REMOTE_SERVERS");
export const REGISTRY_PATH = path.join(STATE_DIR, "registry.json");
export const AUDIT_PATH = path.join(STATE_DIR, "audit.jsonl");
const WORKFLOW_PATH = path.join(STATE_DIR, "workflows.json");
export const workflowStore = new WorkflowStore(WORKFLOW_PATH);
export const ARTIFACT_DIR = path.join(STATE_DIR, "artifacts");

export const MAX_OUTPUT_BYTES = 2 * 1024 * 1024;
export const CHILD_IDLE_MS = 10 * 60 * 1000;
export const PRIVILEGED_TOOLS = new Set([
  "clear_error_logs",
  "execute_command",
  "write_file",
  "docker_ps",
  "service_control",
  "windows_ui",
  "desktop_overlay",
  "computer_use",
  "windows_screenshot",
  "windows_desktop_job",
  "electron_test",
  "upsert_mcp_server",
  "set_mcp_server_enabled",
  "provision_registry_server",
]);
export const OWNER_SCOPED_MCP_TOOLS = new Set([
  ...Object.keys(ISSUE_ACTIONS),
  ...Object.keys(CALENDAR_ACTIONS),
  "list_projects", "list_chat_titles", "move_chat_to_project",
  "list_project_rules", "save_project_rule",
  "notify",
  "desktop_overlay",
  "upsert_mcp_server",
  "set_mcp_server_enabled",
  "provision_registry_server",
]);

export const HOSTS = {
  server: {
    os: process.env.MCP_SERVER_OS || "linux",
    mode: "local",
    user: process.env.MCP_SERVER_USER || os.userInfo().username,
    host: "localhost",
    home: process.env.MCP_SERVER_HOME || os.homedir(),
    label: process.env.MCP_SERVER_LABEL || "Local server",
  },
};
if (process.env.MCP_LAPTOP_HOST) {
  HOSTS.laptop = {
    os: "linux",
    mode: "ssh",
    user: process.env.MCP_LAPTOP_USER || os.userInfo().username,
    host: process.env.MCP_LAPTOP_HOST,
    home: process.env.MCP_LAPTOP_HOME || `/home/${process.env.MCP_LAPTOP_USER || os.userInfo().username}`,
    label: process.env.MCP_LAPTOP_LABEL || `Linux laptop (${process.env.MCP_LAPTOP_HOST})`,
  };
}
if (process.env.MCP_PC_HOST) {
  HOSTS.pc = {
    os: "windows",
    mode: "ssh",
    user: process.env.MCP_PC_USER || "User",
    host: process.env.MCP_PC_HOST,
    home: process.env.MCP_PC_HOME || `C:\\Users\\${process.env.MCP_PC_USER || "User"}`,
    label: process.env.MCP_PC_LABEL || `Windows PC (${process.env.MCP_PC_HOST})`,
  };
}

export const HOST_ONLY_MCP_IDS = new Set(["github", "filesystem"]);
export const LOCAL_FILE_TOOLS = new Set(["execute_command", "list_directory", "read_file", "write_file", "edit_file", "delete_file", "grep_search", "file_search"]);

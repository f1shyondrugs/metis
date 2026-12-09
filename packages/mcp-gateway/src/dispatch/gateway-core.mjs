import { startGatewayHttp } from "../transport/http-server.mjs";
import { createToolCatalog } from "./tool-catalog.mjs";
import { Agent } from "undici";
import {resolveMcpEnv, preservedMcpEnv, encryptMcpEnv,validEnvName} from "../registry/env-credentials.mjs";
import {mutateRegistry} from "../registry/registry-store.mjs";
import { buildFileEditProgram, buildFileWriteProgram, normalizeFileEdit, FILE_EDIT_DESCRIPTION, FILE_EDIT_PROPERTIES } from "../../../../remote-client/file-edit.mjs";
import { storeFileEditSnapshot } from "../tools/files/file-edit-snapshots.mjs";
import { requiresProtectedCredentials, CREDENTIAL_QUESTION_ERROR } from "../policy/credential-question-policy.mjs";
import { MEMORY_SCOPES } from "../../../../shared/contracts/memory-scopes.mjs";
import { ISSUE_ACTIONS, ISSUE_TOOL_CATEGORIES, ISSUE_TOOLS } from "../tools/notebooks/issue-tools.mjs";
import { CALENDAR_ACTIONS, CALENDAR_TOOL_CATEGORIES, CALENDAR_TOOLS } from "../tools/calendar/calendar-tools.mjs";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { AGENT_RUNTIME_SCHEMA, normalizeAgentRuntimeMs } from "../../../../shared/contracts/agent-runtime-policy.mjs";
import { awaitUserQuestionGate, withUserQuestionBarrier } from "../policy/user-question-gate.mjs";
import { hostRuleForTool, HOST_TOOL_GROUPS } from "../policy/host-tool-policy.mjs";
import { hostApprovalScope } from "../policy/host-tool-approval.mjs";
import { ASK_USER_INPUT_SCHEMA, ASK_USER_DESCRIPTION } from "../tools/conversation/question-schema.mjs";
import { RUNTIME_MODES, RUNTIME_PERMISSION_TOOL, RUNTIME_PERMISSION_PROMPT } from "../policy/runtime-permissions.mjs";
import { assertOrdinaryQuestionSafe } from "../policy/credential-question-policy.mjs";
import { WorkflowStore, runWorkflow } from "./workflow-store.mjs";
import { toolExecutionEnv } from "./execution-env.mjs";
import { resourceScopePlan, signalResourceScope } from "./resource-scope.mjs";
import { WORKSPACE_SEARCH_TOOLS, normalizeWorkspaceSearch, buildWorkspaceSearchProgram } from "../tools/files/workspace-search.mjs";
import { saveScreenshot } from "../tools/devices/screenshot-artifacts.mjs";
import { DEVICE_ROUTING_PROMPT, DEVICE_TOOL_DESCRIPTIONS } from "../tools/devices/device-routing.mjs";
import { DESKTOP_OVERLAY_INPUT_SCHEMA, normalizeDesktopOverlay, summarizeDesktopOverlay } from "../tools/devices/desktop-overlay.mjs";
import { selectWindowsClient, windowsClientCommand, windowsClientJobResult, windowsScreenshotScript } from "../tools/devices/windows-client-bridge.mjs";
import {
  CHILD_CONNECT_TIMEOUT_MS,
  SEARCH_OVERALL_TIMEOUT_MS,
  SEARCH_REMOTE_CONCURRENCY,
  SEARCH_STDIO_CONCURRENCY,
  compactToolMatch,
  mapWithConcurrency,
  rankToolMatches,
  scoreToolHaystack,
  toolSearchHaystack,
  withOverallBudget,
  withTimeout as withChildTimeout,
} from "./tool-search.mjs";
import { spawn } from "node:child_process";
import { AsyncLocalStorage } from "node:async_hooks";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { loadMcpSdk } from "../transport/sdk-runtime.mjs";
import { isDirectExecution } from "../transport/entrypoint.mjs";
import { findSymbol, inspectCodebase, searchRepository } from "../../../../server/workspaces/repo-index.mjs";
import { localWebSearch } from "../tools/research/local-search.mjs";
import { localWebFetch } from "../tools/research/local-scraper.mjs";
import { RESEARCH_TOOLS, createResearchTools } from "../tools/research/research-tools.mjs";
import { RESEARCH_WORKFLOW_TOOLS, createResearchWorkflow } from "../tools/research/research-workflow.mjs";
import { researchCanvasArtifact } from "../tools/research/research-canvas-artifact.mjs";
import { MEMORY_SCOPE_GUIDANCE } from "../tools/conversation/memory-instructions.mjs";
import { researchSearchResults, researchFetchResults } from "../tools/research/research-web-results.mjs";
import { captureCommandOutput } from "./command-output.mjs";
import { normalizeClaims, evaluateClaim, recordVerified, ledgerSummary, compactReport } from "./work-ledger.mjs";
import { isDockerEnv, rewriteDockerServiceUrl } from "../../../../shared/contracts/docker-urls.mjs";
import { localServiceUrl } from "../../../../shared/contracts/local-service-ports.mjs";
import { usesMappedLinuxFileAccess } from "../../../../shared/contracts/os-file-access.mjs";

const {
  Client,
  StdioClientTransport,
  StreamableHTTPClientTransport,
  Server,
  StdioServerTransport,
  StreamableHTTPServerTransport,
  isInitializeRequest,
  ListToolsRequestSchema,
  CallToolRequestSchema,
} = await loadMcpSdk();

const env = (name, fallback = "") => process.env[name]?.trim() || fallback;
const boolEnv = (name, fallback = false) => {
  const value = env(name).toLowerCase();
  return value ? ["1", "true", "yes", "on"].includes(value) : fallback;
};
const APP_NAME = env("APP_NAME", "Metis AI");
const PORT = Number.parseInt(env("MCP_PORT", "8787"), 10);
const LISTEN_HOST = env("MCP_HOST", isDockerEnv() ? "0.0.0.0" : "127.0.0.1");
const ROOT = env("AI_CHAT_ROOT", process.cwd());
const STATE_DIR = env("AI_CHAT_MCP_STATE_DIR", path.join(ROOT, "data", "mcp-state"));
const dispatchResearch = createResearchTools({
  stateDir: STATE_DIR,
  search: async (options, context) => researchSearchResults(await dispatchGatewayTool("web_search", {
    query: options.query, num_results: options.numResults,
  }, { context, auditCall: false })),
  fetchPages: async (options, context) => researchFetchResults(await dispatchGatewayTool("web_fetch", {
    urls: options.urls, maxChars: options.maxChars,
  }, { context, auditCall: false }), options.urls[0]),
});
const researchWorkflow = createResearchWorkflow({
  stateDir: STATE_DIR,
  ask: async (form, context, options) => {
    const result = await dispatchGatewayTool("ask_user", form, { context, signal: options.signal, auditCall: false });
    if (result.isError) throw new Error(result.content?.[0]?.text || "Research plan approval failed");
    return JSON.parse(result.content[0].text);
  },
  attachReport: async (report, context) => {
    const canvas = await writeWorkspace({ type: "canvas", action: "research_report", title: report.title, content: report.content,
      idempotencyKey: `${String(context.jobId || "").trim()}:research_report` }, context);
    return researchCanvasArtifact(canvas);
  },
  evidence: context => dispatchResearch("research_sources", {}, context),
});
const PUBLIC_URL = env("MCP_PUBLIC_URL", `http://127.0.0.1:${PORT}`);
// Internal calls must stay on the local app, never go out through the public
// URL: behind a proxy (e.g. Cloudflare) long waits for sub-chats hit its ~100 s
// limit and fail with an HTML 504 page. Native installs configure the question
// endpoint on loopback; its origin is the app's internal origin.
function originOf(value) {
  try { return value ? new URL(value).origin : ""; } catch { return ""; }
}
const INTERNAL_ORIGIN = isDockerEnv()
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
const INTERNAL_URL = configuredInternalUrl("AI_CHAT_INTERNAL_URL", "/api/internal/mcp-question");
const INTERNAL_APPROVAL_URL = configuredInternalUrl("AI_CHAT_MCP_APPROVAL_URL", "/api/internal/mcp-approval");
const INTERNAL_WORKSPACE_URL = configuredInternalUrl("AI_CHAT_WORKSPACE_URL", "/api/internal/mcp-workspace");
const INTERNAL_CHAT_URL = configuredInternalUrl("AI_CHAT_CHAT_URL", "/api/internal/mcp-chat");
const INTERNAL_NOTES_URL = configuredInternalUrl("AI_CHAT_NOTES_URL", "/api/internal/mcp-notes");
const INTERNAL_ISSUES_URL = configuredInternalUrl("AI_CHAT_ISSUES_URL", "/api/internal/mcp-issues");
const INTERNAL_CALENDAR_URL = configuredInternalUrl("AI_CHAT_CALENDAR_URL", "/api/internal/mcp-calendar");
const INTERNAL_MEMORY_URL = configuredInternalUrl("AI_CHAT_MEMORY_URL", "/api/internal/mcp-memory");

/** Connection-level failures only; an HTTP error from a running hub is reported as before. */
export function contextHubUnreachable(error) {
  const code = error?.cause?.code || error?.code;
  return ["ECONNREFUSED", "ENOTFOUND", "EHOSTUNREACH", "ECONNRESET", "EAI_AGAIN"].includes(code)
    || (error instanceof TypeError && /fetch failed/i.test(String(error.message)));
}

const CONTEXT_FALLBACK_NOTE = "The personal context hub is not running; answered from the owner's global Note Brain (account memory).";

/** Request body for the global Note Brain that replaces an unreachable context hub. */
export function noteBrainFallbackRequest(name, args = {}, payload = {}) {
  if (name === "context_search") return { action: "list", scope: "global", query: String(payload?.query || args.query || "") };
  if (name === "context_profile") return { action: "list", scope: "global" };
  if (name === "context_remember") {
    const tags = Array.isArray(args.tags) ? args.tags.map(tag => String(tag)) : [];
    const category = typeof args.category === "string" && args.category ? [args.category] : [];
    return { action: "add", scope: "global", content: String(payload?.text || args.text || "").trim(), tags: [...new Set([...category, ...tags])] };
  }
  throw new Error("Unknown context hub tool");
}

/** Bound the fallback answer like the hub's max_chars budget. */
export function boundedMemoryAnswer(memories, maxChars) {
  const out = [];
  let used = 0;
  for (const memory of Array.isArray(memories) ? memories : []) {
    const content = String(memory?.content || "");
    if (!content) continue;
    const room = maxChars - used;
    if (room <= 80) break;
    const text = content.length > room ? content.slice(0, room - 1) + "…" : content;
    out.push({ id: memory.id, content: text, ...(memory.tags?.length ? { tags: memory.tags } : {}), ...(memory.updatedAt ? { updatedAt: memory.updatedAt } : {}) });
    used += text.length;
  }
  return out;
}

async function noteBrainGlobalFallback(name, args, payload, context) {
  const response = await fetch(INTERNAL_MEMORY_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${String(process.env.MCP_BEARER_TOKEN || "").trim()}`,
      "X-AI-Chat-Id": String(context.chatId || ""),
      "X-AI-Chat-User-Id": String(context.userId || ""),
      "X-AI-Chat-Job-Id": String(context.jobId || ""),
      ...internalLeaseHeaders(context),
      "X-AI-Chat-Incognito": context.incognito ? "1" : "0",
    },
    body: JSON.stringify(noteBrainFallbackRequest(name, args, payload)),
    signal: AbortSignal.timeout(30_000),
  });
  const body = await response.text();
  if (!response.ok) throw new Error(`Global memory unavailable (HTTP ${response.status}): ${body.slice(0, 300)}`);
  const result = JSON.parse(body);
  if (name === "context_remember") {
    const output = asText({ source: "note_brain_global", note: CONTEXT_FALLBACK_NOTE, ...result });
    return result.status === "review_required" ? { ...output, isError: true } : output;
  }
  const limit = name === "context_search" && Number.isFinite(args?.max_chars)
    ? Math.min(Math.max(Number(args.max_chars), 500), 12000) : name === "context_search" ? 4000 : 8000;
  const memories = [...(result.memories || [])]
    .sort((a, b) => name === "context_profile" ? String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")) : 0);
  return asText({ source: "note_brain_global", note: CONTEXT_FALLBACK_NOTE, memories: boundedMemoryAnswer(memories, limit) });
}
const INTERNAL_BROWSER_URL = configuredInternalUrl("AI_CHAT_BROWSER_URL", "/api/internal/browser");
const INTERNAL_AGENT_STATE_URL = configuredInternalUrl("AI_CHAT_AGENT_STATE_URL", "/api/internal/mcp-agent-state");
const INTERNAL_SUBAGENT_URL = configuredInternalUrl("AI_CHAT_SUBAGENT_URL", "/api/internal/mcp-subagent");
const INTERNAL_PROJECT_HANDOFF_URL = configuredInternalUrl("AI_CHAT_PROJECT_HANDOFF_URL", "/api/internal/project-handoff");
const INTERNAL_REMOTE_CLIENT_URL = configuredInternalUrl("AI_CHAT_REMOTE_CLIENT_URL", "/api/internal/remote-client");
const INTERNAL_AUTOMATION_URL = configuredInternalUrl("AI_CHAT_AUTOMATION_URL", "/api/internal/mcp-automation");
const INTERNAL_FILE_URL = configuredInternalUrl("AI_CHAT_FILE_URL", "/api/internal/mcp-file");
// The run owns its timeout. Waiting for its result must not hit fetch's default five-minute header limit.
const agentRuntimeDispatcher = new Agent({ headersTimeout: 0, bodyTimeout: 0 });

function requestSignal(signal, timeoutMs) {
  const timeout = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

function internalLeaseHeaders(context = {}) {
  return {
    "X-AI-Chat-Worker-Id": String(context.workerId || process.env.AI_CHAT_WORKER_ID || ""),
    "X-AI-Chat-Lease-Token": String(context.leaseToken || process.env.AI_CHAT_JOB_LEASE_TOKEN || ""),
  };
}
const ENABLE_OPTIONAL_MCP = boolEnv("MCP_ENABLE_OPTIONAL_SERVERS");
const ENABLE_REMOTE_MCP = boolEnv("MCP_ENABLE_REMOTE_SERVERS");
const REGISTRY_PATH = path.join(STATE_DIR, "registry.json");
const AUDIT_PATH = path.join(STATE_DIR, "audit.jsonl");
const WORKFLOW_PATH = path.join(STATE_DIR, "workflows.json");
const workflowStore = new WorkflowStore(WORKFLOW_PATH);
const ARTIFACT_DIR = path.join(STATE_DIR, "artifacts");
// ── Error-log core tools ────────────────────────────────────────────────────
// The gateway runs in its own process, so anchor the SQLite DatabaseSync on
// globalThis to avoid opening duplicate handles when modules are re-imported.
const errorLogDbGlobal = globalThis;
async function errorLogDb() {
  const { DatabaseSync } = await import("node:sqlite");
  const key = "__metisErrorLogDb";
  const holder = errorLogDbGlobal;
  if (!holder[key]) {
    holder[key] = new DatabaseSync(path.join(ROOT, "data", "chat.sqlite"), { timeout: 10_000 });
    holder[key].exec(`
      CREATE TABLE IF NOT EXISTS error_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ts INTEGER NOT NULL,
        level TEXT NOT NULL CHECK (level IN ('error', 'warn', 'info')),
        source TEXT NOT NULL CHECK (source IN ('frontend', 'api', 'worker', 'ws', 'telegram', 'browser', 'system')),
        chat_id TEXT,
        user_id TEXT,
        session_label TEXT,
        message TEXT NOT NULL,
        stack TEXT,
        context TEXT
      );
      CREATE INDEX IF NOT EXISTS error_logs_ts ON error_logs(ts);
      CREATE INDEX IF NOT EXISTS error_logs_source ON error_logs(source, ts);
    `);
  }
  return holder[key];
}

const MAX_OUTPUT_BYTES = 2 * 1024 * 1024;
const CHILD_IDLE_MS = 10 * 60 * 1000;
const PRIVILEGED_TOOLS = new Set([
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
const OWNER_SCOPED_MCP_TOOLS = new Set([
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

const HOSTS = {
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

const DEFAULT_REGISTRY = [
  {
    id: "registry-autobroker",
    name: "Official MCP Registry Autobroker",
    kind: "stdio",
    command: "node",
    args: [path.join(ROOT, "packages", "mcp-gateway", "src", "registry", "registry-manager.mjs")],
    enabled: true,
    tags: ["core", "registry", "provisioning"],
  },
  {
    id: "context7",
    name: "Context7 current library documentation",
    kind: "remote",
    url: "https://mcp.context7.com/mcp",
    enabled: ENABLE_REMOTE_MCP,
    tags: ["core", "coding", "docs"],
  },
  {
    id: "exa",
    name: "Exa web search and fetch",
    kind: "remote",
    url: "https://mcp.exa.ai/mcp",
    enabled: ENABLE_REMOTE_MCP,
    tags: ["core", "web", "research"],
  },
  {
    id: "mcp-docs",
    name: "Official Model Context Protocol documentation",
    kind: "remote",
    url: "https://modelcontextprotocol.io/mcp",
    enabled: ENABLE_REMOTE_MCP,
    tags: ["docs", "mcp"],
  },
  {
    id: "github",
    name: "Official GitHub MCP server",
    kind: "stdio",
    command: "bash",
    args: [
      "-lc",
      "token=$(gh auth token 2>/dev/null); exec env GITHUB_PERSONAL_ACCESS_TOKEN=\"$token\" GITHUB_DYNAMIC_TOOLSETS=1 GITHUB_TOOLSETS=\"context,repos,issues,pull_requests,actions,code_security,dependabot,secret_protection\" docker run -i --rm -e GITHUB_PERSONAL_ACCESS_TOKEN -e GITHUB_DYNAMIC_TOOLSETS -e GITHUB_TOOLSETS ghcr.io/github/github-mcp-server",
    ],
    enabled: ENABLE_OPTIONAL_MCP,
    tags: ["core", "git", "github", "ci"],
  },
  {
    id: "playwright",
    name: "Microsoft Playwright browser automation",
    kind: "stdio",
    command: "npx",
    args: [
      "-y",
      "@playwright/mcp@latest",
      "--headless",
      "--browser",
      "chromium",
      "--isolated",
      "--output-dir",
      path.join(ARTIFACT_DIR, "playwright"),
    ],
    env: {
      PLAYWRIGHT_BROWSERS_PATH: path.join(os.homedir(), ".cache", "ms-playwright"),
      TMPDIR: path.join(os.homedir(), ".cache", "mcp-tmp"),
    },
    enabled: ENABLE_OPTIONAL_MCP,
    tags: ["browser", "testing", "web", "e2e"],
  },
  {
    id: "chrome-devtools",
    name: "Google Chrome DevTools MCP",
    kind: "stdio",
    command: "npx",
    args: ["-y", "chrome-devtools-mcp@latest", "--headless", "--isolated", "--no-performance-crux", "--no-usage-statistics"],
    enabled: ENABLE_OPTIONAL_MCP,
    tags: ["browser", "debugging", "performance", "lighthouse"],
  },
  {
    id: "filesystem",
    name: "Official sandboxed filesystem server",
    kind: "stdio",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-filesystem@latest", "${MCP_AGENT_CWD}"],
    enabled: ENABLE_OPTIONAL_MCP,
    tags: ["files", "server"],
  },
  {
    id: "memory",
    name: "Official persistent knowledge graph memory",
    kind: "stdio",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-memory@latest"],
    env: { MEMORY_FILE_PATH: path.join(STATE_DIR, "memory.jsonl") },
    enabled: ENABLE_OPTIONAL_MCP,
    tags: ["memory", "knowledge"],
  },
  {
    id: "sequential-thinking",
    name: "Official structured planning server",
    kind: "stdio",
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-sequential-thinking@latest"],
    enabled: ENABLE_OPTIONAL_MCP,
    tags: ["planning", "reasoning"],
  },
  {
    id: "sentry",
    name: "Sentry debugging and observability",
    kind: "remote",
    url: "https://mcp.sentry.dev/mcp",
    enabled: false,
    tags: ["errors", "observability"],
    note: "Enable after Sentry OAuth or token setup.",
  },
  {
    id: "cloudflare",
    name: "Cloudflare API MCP",
    kind: "remote",
    url: "https://mcp.cloudflare.com/mcp",
    enabled: false,
    tags: ["dns", "workers", "cloud"],
    note: "Enable after Cloudflare authorization is configured.",
  },
  {
    id: "figma",
    name: "Figma design MCP",
    kind: "remote",
    url: "https://mcp.figma.com/mcp",
    enabled: false,
    tags: ["design", "ui"],
    note: "Figma restricts remote clients and requires OAuth.",
  },
  {
    id: "vercel",
    name: "Vercel projects and deployments",
    kind: "remote",
    url: "https://mcp.vercel.com/mcp",
    enabled: false,
    tags: ["deploy", "web"],
    note: "Enable after Vercel authorization is configured.",
  },
];

const childCache = new Map();
const connectingChildren = new Map();
let registryCache = null;
let registryMtime = 0;

const executionContext = new AsyncLocalStorage();
const HOST_ONLY_MCP_IDS = new Set(["github", "filesystem"]);
const LOCAL_FILE_TOOLS = new Set(["execute_command", "list_directory", "read_file", "write_file", "edit_file", "delete_file", "grep_search", "file_search"]);

function isInsideWorkspace(root, candidate) {
  if (!root?.trim()) return false;
  const resolvedRoot = path.resolve(root);
  const resolvedCandidate = path.isAbsolute(String(candidate || ""))
    ? path.resolve(String(candidate))
    : path.resolve(resolvedRoot, String(candidate || "."));
  const relative = path.relative(resolvedRoot, resolvedCandidate);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

function isRootWorkspace(workspace, home = "/root") {
  const root = path.resolve(home || "/root");
  const candidate = path.resolve(workspace || "");
  return candidate === path.parse(candidate).root || candidate === root || candidate.startsWith(`${root}${path.sep}`);
}

function resolveExecutionIdentity(context = {}) {
  const uid = Number(context.uid ?? process.env.MCP_OS_UID);
  const gid = Number(context.gid ?? process.env.MCP_OS_GID);
  const username = String(context.osUsername || context.username || process.env.MCP_OS_USERNAME || "").trim();
  const workspace = String(context.workspaceRoot || process.env.MCP_AGENT_CWD || "").trim();
  const home = String(context.home || process.env.HOME || "").trim();
  const allowRoot = context.userId ? context.allowRoot === true
    : context.allowRoot === true || process.env.MCP_ALLOW_ROOT_AGENTS === "1";
  if (!Number.isInteger(uid) || uid < 0 || !Number.isInteger(gid)) return null;
  if (uid === 0 && (!allowRoot || !isRootWorkspace(workspace, home) ||
    (context.userId && context.rootMappingAuthorized !== true && context.isHostAdmin !== true))) return null;
  return { uid, gid, username, workspace, home };
}

function currentExecution() {
  return executionContext.getStore() || { identity: resolveExecutionIdentity(), context: {} };
}

function currentIdentity() {
  const execution = executionContext.getStore();
  return execution ? execution.identity : resolveExecutionIdentity();
}

function currentWorkspace() {
  return currentIdentity()?.workspace || process.env.MCP_AGENT_CWD?.trim() || "";
}

// Make an ambiguous root destination explicit without changing the configured
// workspace, Linux file permissions, or existing tool approvals.
async function assertExplicitRootOutput(name, args, context) {
  const target = String(args.target || "server");
  if (!context.userId || !["server", "local"].includes(target) ||
      !["execute_command", "write_file"].includes(name) ||
      !usesMappedLinuxFileAccess(currentIdentity())) return;
  const workspace = currentWorkspace();
  if (!workspace) return;
  const directory = await fs.realpath(workspace).catch(() => path.resolve(workspace));
  if (directory !== path.parse(directory).root) return;
  if (name === "execute_command" && (typeof args.cwd !== "string" || !path.isAbsolute(args.cwd))) {
    throw new Error("The agent workspace is the filesystem root. Set an absolute cwd for execute_command. Use a dedicated task directory for generated files.");
  }
  if (name === "write_file" && typeof args.path === "string" && !path.isAbsolute(args.path) &&
      path.dirname(path.resolve(directory, args.path)) === directory) {
    throw new Error("This relative path resolves directly into the filesystem root. Save generated files in a dedicated task directory and use its absolute path.");
  }
}

async function provideFile(args, context) {
  const chatId = String(context.chatId || "").trim();
  const jobId = String(context.jobId || "").trim();
  if (!chatId || !jobId) throw new Error("provide_file requires a chat session context");
  const response = await fetch(INTERNAL_FILE_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${String(process.env.MCP_BEARER_TOKEN || "").trim()}`,
      "X-AI-Chat-Id": chatId,
      "X-AI-Chat-User-Id": String(context.userId || ""),
      "X-AI-Chat-Job-Id": jobId,
      "X-AI-Chat-Incognito": context.incognito ? "1" : "0",
      ...internalLeaseHeaders(context),
    },
    body: JSON.stringify({
      ...(args.researchReport ? { researchReport: args.researchReport } : { path: String(args.path || "") }),
      ...(args.name ? { name: String(args.name) } : {}),
      ...(args.mimeType ? { mimeType: String(args.mimeType) } : {}),
    }),
    signal: AbortSignal.timeout(30_000),
  });
  return await readInternalJson(response, "File");
}

async function screenshotArtifact(data, mimeType, args, context) {
  return saveScreenshot({ data, mimeType, workspace: currentWorkspace(), chatId: context.chatId, share: args.share === true, provideFile: (file) => provideFile(file, context) });
}

function isHostAdminContext(context = {}) {
  return context.userId ? context.isHostAdmin === true
    : context.isHostAdmin === true || process.env.MCP_IS_HOST_ADMIN === "1";
}

function q(value) {
  return "'" + String(value).replaceAll("'", "'\\''") + "'";
}

function psq(value) {
  return "'" + String(value).replaceAll("'", "''") + "'";
}

function psEncoded(script) {
  return Buffer.from(String(script), "utf16le").toString("base64");
}

function clampTimeout(value, max = 3600) {
  const n = Number(value || 60);
  return Math.max(1, Math.min(Number.isFinite(n) ? n : 60, max));
}

function targetInfo(target = "server") {
  const t = HOSTS[target || "server"];
  if (!t) throw new Error(`Unknown target ${target}. Use server, laptop, or pc.`);
  return t;
}

function cleanOutput(text) {
  const s = String(text ?? "");
  if (Buffer.byteLength(s, "utf8") <= MAX_OUTPUT_BYTES) return s;
  return s.slice(0, MAX_OUTPUT_BYTES) + "\n...[truncated]";
}

async function readInternalJson(response, label) {
  const body = await response.text();
  const contentType = String(response.headers.get("content-type") || "");
  const html = /^text\/html\b/i.test(contentType) || /^\s*<!doctype html/i.test(body);
  if (!response.ok) {
    throw new Error(`${label} endpoint failed (HTTP ${response.status}): ${body.slice(0, 500)}`);
  }
  if (html) {
    throw new Error(`${label} endpoint returned HTML instead of JSON (HTTP ${response.status}); check its explicit runtime URL`);
  }
  try {
    return JSON.parse(body || "{}");
  } catch {
    throw new Error(`${label} endpoint returned invalid JSON (HTTP ${response.status})`);
  }
}

/** Shared internal workspace writer; public tool permissions are enforced by dispatch. */
async function writeWorkspace(body, context = {}) {
  const chatId = String(context.chatId || "").trim();
  const jobId = String(context.jobId || "").trim();
  if (!chatId || !jobId) throw new Error("Workspace creation requires a chat session context");
  const response = await fetch(INTERNAL_WORKSPACE_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${String(process.env.MCP_BEARER_TOKEN || "").trim()}`,
      "X-AI-Chat-Id": chatId,
      "X-AI-Chat-User-Id": String(context.userId || ""),
      "X-AI-Chat-Job-Id": jobId,
      "X-AI-Chat-Incognito": context.incognito ? "1" : "0",
      ...internalLeaseHeaders(context),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(30_000),
  });
  return readInternalJson(response, "Workspace");
}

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
function canonicalToolName(name) {
  return name === "customnotify" ? "notify" : name;
}

function toolPolicyKey(overrides, name) {
  return name === "notify" && !Object.prototype.hasOwnProperty.call(overrides || {}, "notify") ? "customnotify" : name;
}

function modeToolCategory(name) {
  return TOOL_CATEGORIES.get(canonicalToolName(String(name).toLowerCase())) || "unknown";
}

function runtimeModeRequiresApproval(runtimeMode, toolCategory) {
  const mode = String(runtimeMode || process.env.AI_CHAT_RUNTIME_MODE || "").trim();
  return mode === "approval-required"
    ? toolCategory === "terminal" || toolCategory === "write"
    : mode === "auto-accept-edits" && toolCategory === "terminal";
}

function runtimeApprovalRequiredForTool(name, context = {}) {
  const runtimeMode = String(context.runtimeMode || process.env.AI_CHAT_RUNTIME_MODE || "").trim();
  const required = runtimeModeRequiresApproval(runtimeMode, modeToolCategory(name));
  if (required && context.automation) {
    throw new Error(`${name} requires interactive approval and is unavailable during an automation run.`);
  }
  return required;
}

function approvalPatternFor(toolName, input) {
  const name = String(toolName || "").trim();
  const rawInput = String(typeof input === "string" ? input : JSON.stringify(input ?? {})).trim();
  return `${name}:${rawInput}`.slice(0, 2000);
}

function shouldAutoApprove(patterns, toolName, input) {
  if (!Array.isArray(patterns) || !patterns.length) return false;
  const target = approvalPatternFor(toolName, input);
  return patterns.some((pattern) => target.startsWith(String(pattern || "").trim().slice(0, 2000)));
}

function asApprovalError(message) {
  return {
    content: [{ type: "text", text: message }],
    isError: true,
  };
}

async function postRuntimeApproval(token, payload, headers, signal) {
  const response = await fetch(INTERNAL_APPROVAL_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      ...headers,
    },
    body: JSON.stringify(payload),
    signal: requestSignal(signal, 30_000),
  });
  const body = await response.json().catch(() => ({}));
  return { response, body };
}

async function ensureRuntimeApproval(name, args, context = {}, signal, policy) {
  const forced = hostRuleForTool(policy, name) === "confirm";
  if (forced && context.automation) throw new Error(`${name} requires interactive host approval and is unavailable during automation.`);
  if (!forced && !runtimeApprovalRequiredForTool(name, context)) return false;
  const chatId = String(context.chatId || "").trim();
  const jobId = String(context.jobId || "").trim();
  if (!chatId || !jobId) throw new Error(`${name} requires a session context before runtime approval`);
  const token = String(process.env.MCP_BEARER_TOKEN || "").trim();
  const headers = {
    "X-AI-Chat-Id": chatId,
    "X-AI-Chat-User-Id": String(context.userId || ""),
    "X-AI-Chat-Job-Id": jobId,
    ...internalLeaseHeaders(context),
  };
  const sessionScope = forced ? hostApprovalScope(policy.revision, name, args) : approvalPatternFor(name, args);

  // The internal endpoint returns the chat's durable session allowlist. This
  // avoids a second HTTP gateway process silently missing an earlier decision.
  const status = await fetch(`${INTERNAL_APPROVAL_URL}?chatId=${encodeURIComponent(chatId)}&sessionScope=${encodeURIComponent(sessionScope)}`, {
    headers: {
      Authorization: `Bearer ${token}`,
      "X-AI-Chat-User-Id": String(context.userId || ""),
      "X-AI-Chat-Job-Id": jobId,
      "X-AI-Chat-Lease-Token": headers["X-AI-Chat-Lease-Token"],
      "X-AI-Chat-Worker-Id": headers["X-AI-Chat-Worker-Id"],
    },
    signal: requestSignal(signal, 15_000),
  });
  const statusBody = await status.json().catch(() => ({}));
  if (!status.ok) throw new Error(`Runtime approval session lookup failed (HTTP ${status.status})`);
  if (
    statusBody.approvedOnce === true ||
    (!forced && shouldAutoApprove(Array.isArray(statusBody.approvedPatterns) ? statusBody.approvedPatterns : [], name, args))
  ) return true;

  const { response: created, body: createdBody } = await postRuntimeApproval(token, {
    action: "create",
    jobId,
    chatId,
    title: name === "execute_command" ? "Command approval required" : `${name} approval required`,
    toolName: name,
    args,
    command: typeof args.command === "string" && args.command.trim()
      ? args.command
      : JSON.stringify(args ?? {}),
    ...(typeof args.path === "string" && args.path.trim() ? { files: [{ path: args.path, status: "pending" }] } : {}),
    sessionScope,
  }, headers, signal);
  const approvalId = String(createdBody.approvalId || "");
  if (!created.ok || !approvalId) {
    throw new Error(`Runtime approval endpoint failed (HTTP ${created.status})`);
  }

  for (;;) {
    const poll = await fetch(`${INTERNAL_APPROVAL_URL}?id=${encodeURIComponent(approvalId)}`, {
      headers: {
        Authorization: `Bearer ${token}`,
        ...headers,
      },
      signal: requestSignal(signal, 15_000),
    });
    const pollBody = await poll.json().catch(() => ({}));
    if (!poll.ok) throw new Error(`Runtime approval status failed (HTTP ${poll.status})`);
    if (pollBody.status === "resolved") {
      if (pollBody.decision === "deny") throw new Error("User denied this action");
      if (pollBody.decision === "allow-session") {
        if (forced) throw new Error("A host-required approval cannot be granted for a session.");
        return true;
      }
      if (pollBody.decision === "allow") {
        const consumed = await fetch(
          `${INTERNAL_APPROVAL_URL}?chatId=${encodeURIComponent(chatId)}&sessionScope=${encodeURIComponent(sessionScope)}`,
          {
            headers: {
              Authorization: `Bearer ${token}`,
              ...headers,
            },
            signal: requestSignal(signal, 15_000),
          },
        );
        const consumedBody = await consumed.json().catch(() => ({}));
        if (!consumed.ok || consumedBody.approvedOnce !== true) {
          throw new Error("The one-time runtime approval could not be consumed safely.");
        }
        return true;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
}

function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, item]) => [key, stableValue(item)]),
    );
  }
  return value;
}

function capabilityHash(manifest) {
  return createHash("sha256").update(JSON.stringify(stableValue(manifest))).digest("hex");
}

function readCapabilityManifest(context = {}) {
  const raw = context.capabilityManifest || process.env.MCP_CAPABILITY_MANIFEST;
  if (!raw) return null;
  let manifest;
  try { manifest = typeof raw === "string" ? JSON.parse(raw) : raw; }
  catch { throw new Error("Invalid capability manifest"); }
  if (!manifest || manifest.version !== 1 || typeof manifest.ownerId !== "string" ||
      typeof manifest.workspaceId !== "string" || typeof manifest.runId !== "string" ||
      typeof manifest.attemptId !== "string" || typeof manifest.policyVersion !== "string" ||
      !Array.isArray(manifest.allowedCategories) || !manifest.toolOverrides ||
      typeof manifest.toolOverrides !== "object" ||
      !manifest.childMcpGrants || typeof manifest.childMcpGrants !== "object" ||
      Array.isArray(manifest.childMcpGrants)) {
    throw new Error("Malformed capability manifest");
  }
  const validCategories = new Set(["read", "write", "terminal", "browser", "memory", "remote", "plan", "subagent"]);
  if (manifest.allowedCategories.some((category) => !validCategories.has(category))) {
    throw new Error("Malformed capability manifest categories");
  }
  if (Object.entries(manifest.toolOverrides).some(([name, allowed]) => !name.trim() || typeof allowed !== "boolean")) {
    throw new Error("Malformed capability manifest overrides");
  }
  if (manifest.childMcpGrants && Object.entries(manifest.childMcpGrants).some(([server, grantedTools]) =>
    !server.trim() || !Array.isArray(grantedTools) ||
    grantedTools.some((tool) => typeof tool !== "string" || !tool.trim()))) {
    throw new Error("Malformed child MCP grants");
  }
  const expectedHash = String(context.capabilityHash || process.env.MCP_CAPABILITY_HASH || "");
  if (!expectedHash || expectedHash !== capabilityHash(manifest)) {
    throw new Error("Capability manifest hash mismatch");
  }
  if (context.userId && manifest.ownerId !== context.userId) throw new Error("Capability manifest owner mismatch");
  if (context.jobId && manifest.runId !== context.jobId) throw new Error("Capability manifest run mismatch");
  return manifest;
}

function childCacheKey(serverId, context = {}) {
  return `${String(context.userId || "anonymous")}:${serverId}`;
}

function childMcpAllows(serverId, toolName, context = {}) {
  const manifest = readCapabilityManifest(context);
  if (!manifest) return true;
  const grants = manifest.childMcpGrants[serverId] || manifest.childMcpGrants["*"];
  return Array.isArray(grants) &&
    (toolName === "*" ? grants.length > 0 : grants.includes("*") || grants.includes(toolName));
}

function assertChildMcpGrant(serverId, toolName, context = {}) {
  if (!childMcpAllows(serverId, toolName, context)) {
    throw new Error(`Child MCP capability ${serverId}/${toolName} is not granted by the run capability manifest.`);
  }
}

function capabilityAllowsTool(name, context = {}) {
  const manifest = readCapabilityManifest(context);
  if (!manifest) return true;
  const key = toolPolicyKey(manifest.toolOverrides, name);
  if (Object.prototype.hasOwnProperty.call(manifest.toolOverrides, key)) {
    return manifest.toolOverrides[key] === true;
  }
  const category = modeToolCategory(name);
  return category !== "unknown" && manifest.allowedCategories.includes(category);
}

function assertCapabilityPolicy(name, context = {}) {
  if (!capabilityAllowsTool(name, context)) {
    throw new Error(`Tool ${name} is not granted by the run capability manifest.`);
  }
}

function assertModePolicy(name, context = {}) {
  if (!context.modePolicy) return;
  let policy;
  try { policy = JSON.parse(String(context.modePolicy)); } catch { throw new Error("Invalid agent mode policy"); }
  const key = toolPolicyKey(policy?.toolOverrides, name);
  if (policy?.toolOverrides && Object.prototype.hasOwnProperty.call(policy.toolOverrides, key)) {
    if (policy.toolOverrides[key] !== true) throw new Error(`Tool ${name} is not allowed in mode ${context.modeId || "custom"}.`);
    return;
  }
  const category = modeToolCategory(name);
  if (!Array.isArray(policy?.allowedCategories) || !policy.allowedCategories.includes(category)) {
    throw new Error(`Tool ${name} (${category}) is not allowed in mode ${context.modeId || "custom"}.`);
  }
}

function modeAllowsBrowser(context = {}) {
  if (!context.modePolicy) return false;
  try {
    const policy = JSON.parse(String(context.modePolicy));
    return Array.isArray(policy?.allowedCategories) && policy.allowedCategories.includes("browser");
  } catch {
    return false;
  }
}

const EXTERNAL_BROWSER_AUTOMATION_RE = /(?:\bplaywright\b|\bpuppeteer\b|\bselenium\b|\bwebdriver\b|chromium\s*\.\s*(?:launch|connect)|launchPersistentContext|connectOverCDP|chrome-headless-shell)/i;

async function assertSharedBrowserCommand(args = {}, context = {}) {
  if (!context.chatId || !modeAllowsBrowser(context)) return;
  const target = String(args.target || "server").toLowerCase();
  if (target !== "server" && target !== "local") return;
  const command = String(args.command || "");
  let probe = command;
  // Agents sometimes hide Playwright in a temporary script and then run `node file.cjs`.
  // Inspect small local JS/TS entrypoints referenced by the command as well.
  const scriptMatches = [...command.matchAll(/(?:^|[;&|\s])(?:node|tsx|bun)\s+(?:--?[^\s]+\s+)*([^\s;&|]+\.(?:[cm]?js|ts))(?=\s|$|[;&|])/gi)];
  for (const match of scriptMatches.slice(0, 4)) {
    try {
      const raw = String(match[1] || "").replace(/^['"]|['"]$/g, "");
      const resolved = path.isAbsolute(raw) ? raw : path.resolve(String(args.cwd || currentWorkspace() || ROOT), raw);
      const stat = await fs.stat(resolved);
      if (!stat.isFile() || stat.size > 256 * 1024) continue;
      probe += `\n${await fs.readFile(resolved, "utf8")}`;
    } catch {
      // Missing/unreadable script: normal shell execution will report it later.
    }
  }
  if (EXTERNAL_BROWSER_AUTOMATION_RE.test(probe)) {
    throw new Error(
      "Detached Playwright/Puppeteer/Selenium/Chromium automation is disabled for chat browser tasks because it bypasses the shared Metis browser and sidebar. Use browser_form_state, browser_batch, browser_wait_for, and the other browser_* tools so the user can follow the same session live.",
    );
  }
}

function assertToolPolicy(name, context = {}, args = {}) {
  assertCapabilityPolicy(name, context);
  assertModePolicy(name, context);
  if (context.automation && new Set([
    "ask_user",
    "request_confirmation",
    "request_mode_change",
    "request_runtime_mode_change",
    "wait",
    "wait_for",
    "complete_goal",
    "subagent_status",
    "save_project_rule",
  ]).has(name)) {
    throw new Error(`${name} is unavailable during an automation run because no user interaction is possible.`);
  }
  if (name === "wait_for") {
    const sourceTool = args.event === "browser.download.completed" ? "browser_download"
      : args.event === "subagent.terminal" ? "subagent_status" : null;
    if (sourceTool) {
      assertCapabilityPolicy(sourceTool, context);
      assertModePolicy(sourceTool, context);
    }
  }
  if (context.incognito && new Set([
    "wait_for",
    "complete_goal",
    ...Object.keys(ISSUE_ACTIONS),
  ...Object.keys(CALENDAR_ACTIONS),
    "list_memories", "add_memory", "edit_memory", "delete_memory",
    "context_search", "context_profile", "context_remember",
    "list_notes", "search_notes", "create_note", "update_note",
    "list_workspaces", "create_plan", "edit_plan", "delete_plan",
    "create_canvas", "edit_canvas", "delete_canvas",
    "update_chat_title", "update_chat_keywords", "search_chats",
    "list_projects", "list_chat_titles", "move_chat_to_project",
  "list_project_rules", "save_project_rule",
  ]).has(name)) {
    throw new Error(`${name} is unavailable in Incognito.`);
  }
  if (OWNER_SCOPED_MCP_TOOLS.has(name) && !String(context.userId || "").trim()) {
    throw new Error(`${name} requires an authenticated account`);
  }
  if (
    PRIVILEGED_TOOLS.has(name) &&
    context.transport === "http" &&
    context.trustedInternal !== true &&
    !String(args.target || "").startsWith("client:") &&
    process.env.MCP_ALLOW_REMOTE_ADMIN !== "true"
  ) {
    throw new Error(
      `${name} is disabled for remote MCP clients. Set MCP_ALLOW_REMOTE_ADMIN=true only in a trusted deployment.`,
    );
  }
}

function runSpawn(cmd, args, timeoutSec, input = "", cwd = undefined, env = undefined, outputLimit = MAX_OUTPUT_BYTES) {
  return new Promise((resolve) => {
    const started = Date.now();
    const output = captureCommandOutput(outputLimit);
    const identity = currentIdentity();
    if (process.env.METIS_VAULT_ADMIN_SOCKET || process.env.METIS_VAULT_RUNTIME_SOCKET) {
      // Fail closed before any launcher/native shell can inherit service rights.
      // A root gateway must use a reviewed launcher that clears supplementary
      // groups/capabilities; the existing development launcher is not that proof.
      if (!identity || identity.uid === 0 || identity.uid !== process.getuid?.() ||
          process.env.METIS_DEVELOPMENT_EXEC || isHostAdminContext(currentExecution().context)) {
        return resolve({stdout:"",stderr:"Vault deployment requires an isolated tool gateway identity",exit_code:1,duration_ms:Date.now()-started,truncated:false});
      }
    }
    // A Metis promotion alone must not export service credentials to an isolated UID.
    const spawnEnv = toolExecutionEnv(env || process.env, identity,
      identity?.uid === 0 && isHostAdminContext(currentExecution().context));
    const spawnOpts = {
      stdio: ["pipe", "pipe", "pipe"],
      cwd,
      env: spawnEnv,
    };
    if (process.getuid?.() === 0 && identity?.uid > 0) {
      spawnOpts.uid = identity.uid;
      spawnOpts.gid = identity.gid;
    }
    // Local development commands enter a root-owned filesystem/PID sandbox.
    // The launcher clears all inherited deployment and provider credentials.
    const launcher = process.env.METIS_DEVELOPMENT_EXEC;
    const plan = resourceScopePlan(launcher || cmd, launcher ? [cmd, ...args] : args,
      launcher ? { ...spawnOpts, cwd: "/srv/metis/dev" } : spawnOpts, timeoutSec);
    const child = spawn(plan.command, plan.args, plan.options);
    let forceKill;
    const timer = setTimeout(() => {
      signalResourceScope(plan, "SIGTERM");
      child.kill("SIGTERM");
      forceKill = setTimeout(() => {
        signalResourceScope(plan, "SIGKILL");
        child.kill("SIGKILL");
      }, 1500);
      forceKill.unref();
    }, timeoutSec * 1000);
    // Decode across chunk boundaries; snapshots must retain exact UTF-8 text.
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (data) => output.append("stdout", data));
    child.stderr.on("data", (data) => output.append("stderr", data));
    child.on("error", (err) => {
      clearTimeout(timer);
      output.append("stderr", err.message);
      resolve({ ...output.result(), exit_code: -1, duration_ms: Date.now() - started });
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      clearTimeout(forceKill);
      signalResourceScope(plan, "SIGKILL"); // Reap detached descendants from this invocation only.
      resolve({ ...output.result(), exit_code: code ?? -1, signal, duration_ms: Date.now() - started });
    });
    child.stdin.on("error", () => {}); // Startup rejection/timeout can close the pipe before input is written.
    if (input) child.stdin.write(input);
    child.stdin.end();
  });
}

async function runWindowsPowerShell(script, timeout = 60) {
  return runSpawn(
    "ssh",
    [
      "-o", "BatchMode=yes",
      "-o", "StrictHostKeyChecking=no",
      "-o", "ConnectTimeout=8",
      "-o", "ServerAliveInterval=15",
      "-o", "ServerAliveCountMax=2",
      `${HOSTS.pc.user}@${HOSTS.pc.host}`,
      "powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-EncodedCommand", psEncoded(script),
    ],
    clampTimeout(timeout, 3600) + 15,
  );
}

async function runShell({ target = "server", command, timeout = 60, cwd, sudo = false }) {
  const t = targetInfo(target);
  const timeoutSec = clampTimeout(timeout, 3600);
  if (!command || typeof command !== "string") throw new Error("command is required");
  if (t.os === "windows") {
    const dir = cwd || t.home;
    const script = `$ErrorActionPreference='Continue'; Set-Location -LiteralPath ${psq(dir)}; ${command}`;
    return runWindowsPowerShell(script, timeoutSec);
  }
  const identity = currentIdentity();
  const workspace = currentWorkspace();
  const workingDir =
    target === "server" && t.mode === "local"
      ? path.resolve(workspace || t.home, cwd || ".")
      : cwd || (target === "server" ? workspace : "") || t.home;
  if (target === "server" && workspace &&
      !(t.mode === "local" && usesMappedLinuxFileAccess(identity)) &&
      !isInsideWorkspace(workspace, workingDir)) {
    throw new Error("Path must be inside the agent workspace.");
  }
  if (target === "server" && !identity &&
      (process.getuid?.() === 0 || currentExecution().context.userId)) {
    throw new Error("Local shell tools require a non-root OS user mapping.");
  }
  const inner = `cd -- ${q(workingDir)} && ${command}`;
  const allowSudo = sudo && !(identity && identity.uid > 0);
  const finalCmd = allowSudo ? `sudo -n bash -lc ${q(inner)}` : inner;
  if (t.mode === "local") return runSpawn("bash", ["-lc", finalCmd], timeoutSec);
  return runSpawn(
    "ssh",
    [
      "-o", "BatchMode=yes",
      "-o", "StrictHostKeyChecking=no",
      "-o", "ConnectTimeout=8",
      "-o", "ServerAliveInterval=15",
      "-o", "ServerAliveCountMax=2",
      `${t.user}@${t.host}`,
      finalCmd,
    ],
    timeoutSec + 15,
  );
}

async function runWindowsJob(job, waitSeconds = undefined) {
  const id = `job-${Date.now()}-${randomBytes(4).toString("hex")}`;
  const payload = Buffer.from(JSON.stringify(job), "utf8").toString("base64");
  const pcHome = HOSTS.pc.home;
  const base = `${pcHome}\\.metis-ai-mcp-runner`;
  const jobPath = `${base}\\jobs\\${id}.json`;
  const resultPath = `${base}\\results\\${id}.json`;
  const write = await runWindowsPowerShell(
    `[IO.File]::WriteAllBytes(${psq(jobPath)},[Convert]::FromBase64String(${psq(payload)})); 'QUEUED'`,
    30,
  );
  if (write.exit_code !== 0) throw new Error(`Unable to queue Windows desktop job: ${write.stderr || write.stdout}`);
  const wait = clampTimeout(waitSeconds || (Number(job.timeout || 600) + 30), 3700);
  const poll = await runWindowsPowerShell(
    `$deadline=(Get-Date).AddSeconds(${wait}); while((Get-Date)-lt $deadline -and -not (Test-Path -LiteralPath ${psq(resultPath)})){Start-Sleep -Milliseconds 350}; if(Test-Path -LiteralPath ${psq(resultPath)}){Get-Content -Raw -LiteralPath ${psq(resultPath)}; Remove-Item -Force -LiteralPath ${psq(resultPath)}}else{Write-Error 'Desktop runner timeout'; exit 124}`,
    wait + 10,
  );
  if (poll.exit_code !== 0) throw new Error(`Windows desktop job failed to return: ${poll.stderr || poll.stdout}`);
  try {
    return JSON.parse(poll.stdout.trim());
  } catch {
    return { ok: false, error: "Invalid runner response", raw: poll.stdout, stderr: poll.stderr };
  }
}

async function ensureState() {
  await fs.mkdir(STATE_DIR, { recursive: true });
  await fs.mkdir(ARTIFACT_DIR, { recursive: true });
  try {
    await fs.access(REGISTRY_PATH);
  } catch {
    await fs.writeFile(REGISTRY_PATH, JSON.stringify({ version: 1, servers: DEFAULT_REGISTRY }, null, 2) + "\n", { mode: 0o600 });
    return;
  }
  const parsed = JSON.parse(await fs.readFile(REGISTRY_PATH, "utf8"));
  const servers = Array.isArray(parsed) ? parsed : parsed.servers || [];
  const existingIds = new Set(servers.map((server) => server.id));
  const missingDefaults = DEFAULT_REGISTRY.filter((server) => !existingIds.has(server.id));
  if (missingDefaults.length) {
    await fs.writeFile(
      REGISTRY_PATH,
      JSON.stringify({ version: 1, servers: [...servers, ...missingDefaults] }, null, 2) + "\n",
      { mode: 0o600 },
    );
  }
}

async function loadRegistry(force = false) {
  await ensureState();
  const stat = await fs.stat(REGISTRY_PATH);
  if (!force && registryCache && stat.mtimeMs === registryMtime) return registryCache;
  const parsed = JSON.parse(await fs.readFile(REGISTRY_PATH, "utf8"));
  registryCache = Array.isArray(parsed) ? parsed : parsed.servers || [];
  registryMtime = stat.mtimeMs;
  return registryCache;
}

function visibleRegistry(registry, context = {}) {
  let servers = context.userId
    ? registry.filter((entry) => !entry.ownerId || entry.ownerId === context.userId)
    : registry;
  if (context.userId && !isHostAdminContext(context)) {
    servers = servers.filter((entry) => !HOST_ONLY_MCP_IDS.has(entry.id) || entry.ownerId === context.userId);
  }
  return servers;
}

async function saveRegistry(servers) {
  await fs.writeFile(REGISTRY_PATH, JSON.stringify({ version: 1, servers }, null, 2) + "\n", { mode: 0o600 });
  registryCache = servers;
  registryMtime = (await fs.stat(REGISTRY_PATH)).mtimeMs;
}

export async function removeMcpServer(id, context = {}) {
  await loadRegistry();
  const removed=mutateRegistry(REGISTRY_PATH,registry=>{
    const index=registry.findIndex(entry=>entry.id===id&&(!context.userId||entry.ownerId===context.userId));
    if(index<0)return false;
    registry.splice(index,1);return true;
  });
  if(removed)await closeChild(id);
  await loadRegistry(true);
  return removed;
}

export async function listMcpCredentialTargets(owner) {
  if(!owner)throw Error("An authenticated account is required.");
  return (await loadRegistry(true)).filter(entry=>entry.ownerId===owner && Object.keys(entry.env||{}).length).map(entry=>({kind:"mcp",origin:entry.id,server:entry.id,fields:Object.keys(entry.env),usage:"mcp_request_credentials"}));
}

export async function getMcpEnvironment(id, context = {}) {
  if(!context.userId)throw Error("An authenticated account is required.");
  const entry = (await loadRegistry(true)).find(item => item.id === id && item.ownerId === context.userId);
  if (!entry || entry.kind !== "stdio") throw Error("Account-owned stdio MCP connection not found.");
  return {server:entry.id, name:entry.name, keys:Object.keys(entry.env||{}),
    revision:createHash("sha256").update(JSON.stringify(entry)).digest("hex")};
}

export async function updateMcpEnvironment(id, {set = {}, remove = [], revision}, context = {}) {
  if(!context.userId)throw Error("An authenticated account is required.");
  if (!Array.isArray(remove) || remove.some(name=>!validEnvName(name)) || !set || typeof set!=="object" || Array.isArray(set)) throw Error("Invalid MCP environment changes.");
  await loadRegistry(true);
  const result=mutateRegistry(REGISTRY_PATH,registry=>{
    const index = registry.findIndex(item => item.id === id && item.ownerId === context.userId);
    if (index < 0 || registry[index].kind !== "stdio") throw Error("Account-owned stdio MCP connection not found.");
    const entry = registry[index];
    const current = createHash("sha256").update(JSON.stringify(entry)).digest("hex");
    if (!revision || revision !== current) throw Error("The connection changed. Reload its settings before saving.");
    const env = preservedMcpEnv(entry);
    for (const name of remove) delete env[name];
    const next = {...entry,env:encryptMcpEnv(entry,{...env,...set})};
    registry[index] = next;
    return {server:id,keys:Object.keys(next.env),revision:createHash("sha256").update(JSON.stringify(next)).digest("hex")};
  });
  await loadRegistry(true);
  return result;
}

function expandEnv(value) {
  if (typeof value !== "string") return value;
  return value.replace(/\$\{([A-Z0-9_]+)\}/g, (_, key) => process.env[key] || "");
}

function resolvedEnv(entry) {
  const env = toolExecutionEnv(process.env,{home:process.env.HOME},false);
  for (const [key, value] of Object.entries(resolveMcpEnv(entry))) env[key] = String(entry.env[key]).startsWith("metis-mcp-env:v1:") ? value : expandEnv(String(value));
  return env;
}

async function closeChild(id) {
  const keys = [...childCache.keys()].filter((key) => key.endsWith(`:${id}`));
  await Promise.all(keys.map(async (key) => {
    const cached = childCache.get(key);
    if (!cached) return;
    childCache.delete(key);
    try { await cached.client.close(); } catch {}
    try { await cached.transport.close(); } catch {}
  }));
}

async function connectChild(entry, serverId, cacheKey) {
  if (process.env.METIS_VAULT_ADMIN_SOCKET || process.env.METIS_VAULT_RUNTIME_SOCKET) {
    throw new Error("External MCP processes require a separately verified isolation boundary in a Vault deployment");
  }
  const client = new Client({ name: "mcp-gateway", version: "4.0.0" }, { capabilities: {} });
  let transport;
  try {
    if (entry.kind === "remote") {
      const headers = {};
      for (const [key, value] of Object.entries(entry.headers || {})) headers[key] = expandEnv(String(value));
      transport = new StreamableHTTPClientTransport(new URL(entry.url), { requestInit: { headers } });
    } else if (entry.kind === "stdio") {
      transport = new StdioClientTransport({
        command: entry.command,
        args: (entry.args || []).map(expandEnv),
        env: resolvedEnv(entry),
        cwd: entry.cwd || ROOT,
        stderr: "pipe",
      });
      // Child stderr may echo passwords or tokens. Never retain raw child output.
      if (transport.stderr) transport.stderr.on("data", () => {});
    } else {
      throw new Error(`Unsupported child MCP kind: ${entry.kind}`);
    }
    await withChildTimeout(
      client.connect(transport),
      CHILD_CONNECT_TIMEOUT_MS,
      `Timed out connecting to MCP server ${serverId}`,
    );
    const item = { entry, client, transport, active: 0, lastUsed: Date.now(), tools: null, toolsAt: 0 };
    childCache.set(cacheKey, item);
    return item;
  } catch (error) {
    try { await client.close(); } catch {}
    try { if (transport) await transport.close(); } catch {}
    throw error;
  }
}

async function getChild(serverId, context = {}) {
  if (!childMcpAllows(serverId, "*", context)) {
    throw new Error(`Child MCP server ${serverId} is not granted by the run capability manifest.`);
  }
  const registry = visibleRegistry(await loadRegistry(), context);
  const entry = registry.find((s) => s.id === serverId);
  if (!entry) throw new Error(`Unknown MCP server: ${serverId}`);
  if (!entry.enabled) throw new Error(`MCP server ${serverId} is disabled. ${entry.note || ""}`.trim());
  if (entry.kind === "stdio" && context.userId && !isHostAdminContext(context)) {
    throw new Error("Shared stdio MCP servers require a Host-Admin; per-user process isolation is not available.");
  }
  // New configuration gets a new child; in-flight calls keep their original transport.
  const cacheKey = `${createHash("sha256").update(JSON.stringify(entry)).digest("hex")}:${childCacheKey(serverId, context)}`;
  const cached = childCache.get(cacheKey);
  if (cached) {
    cached.lastUsed = Date.now();
    return cached;
  }
  const inflight = connectingChildren.get(cacheKey);
  if (inflight) return inflight;
  const pending = connectChild(entry, serverId, cacheKey).finally(() => connectingChildren.delete(cacheKey));
  connectingChildren.set(cacheKey, pending);
  return pending;
}

async function childTools(serverId, force = false, context = {}) {
  const child = await getChild(serverId, context);
  if (!force && child.tools && Date.now() - child.toolsAt < 5 * 60 * 1000) return child.tools;
  const response = await withChildTimeout(
    child.client.listTools(),
    CHILD_CONNECT_TIMEOUT_MS,
    `Timed out listing tools from MCP server ${serverId}`,
  );
  child.tools = response.tools || [];
  child.toolsAt = Date.now();
  return child.tools.filter((tool) => childMcpAllows(serverId, tool.name, context));
}

async function collectServerToolMatches(entry, query, context) {
  const serverTools = await childTools(entry.id, false, context);
  const matches = [];
  for (const tool of serverTools) {
    const score = scoreToolHaystack(query, toolSearchHaystack(entry, tool));
    if (score > 0) matches.push(compactToolMatch(entry, tool, score));
  }
  return matches;
}

async function searchEnabledChildTools(registry, query, limit, context) {
  const remotes = registry.filter((entry) => entry.kind === "remote");
  const stdio = registry.filter((entry) => entry.kind !== "remote");
  const found = [];
  const errors = [];
  const scan = async (entries, concurrency) => {
    const rows = await mapWithConcurrency(entries, concurrency, async (entry) => {
      try {
        return { matches: await collectServerToolMatches(entry, query, context), error: null };
      } catch (err) {
        return { matches: [], error: { server: entry.id, error: err.message } };
      }
    });
    for (const row of rows) {
      found.push(...row.matches);
      if (row.error) errors.push(row.error);
    }
  };
  await withOverallBudget(
    (async () => {
      await scan(remotes, SEARCH_REMOTE_CONCURRENCY);
      await scan(stdio, SEARCH_STDIO_CONCURRENCY);
      return true;
    })(),
    SEARCH_OVERALL_TIMEOUT_MS,
    () => {
      errors.push({ server: "*", error: "search_budget_exceeded" });
      return false;
    },
  );
  return { tools: rankToolMatches(found, limit), errors };
}

async function callChild(serverId, toolName, args = {}, context = {}) {
  if (process.env.METIS_VAULT_ADMIN_SOCKET || process.env.METIS_VAULT_RUNTIME_SOCKET) {
    throw new Error("External MCP tools are unavailable in this Vault deployment");
  }
  assertChildMcpGrant(serverId, toolName, context);
  const child = await getChild(serverId, context);
  child.lastUsed = Date.now();
  child.active++;
  try { return await child.client.callTool({ name: toolName, arguments: args || {} }); }
  finally { child.active--; child.lastUsed = Date.now(); }
}

setInterval(async () => {
  const now = Date.now();
  for (const [id, child] of childCache.entries()) {
    if (!child.active && now - child.lastUsed > CHILD_IDLE_MS) {
      childCache.delete(id);
      try { await child.client.close(); } catch {}
      try { await child.transport.close(); } catch {}
    }
  }
}, 60_000).unref();

async function audit(tool, args, outcome = "called") {
  try {
    const clean = tool==="mcp_request_credentials"?{server:args.server,fields:args.fields}:JSON.parse(JSON.stringify(args || {}));
    for(const name of ["env","headers","configuration","values"]) if(clean[name]) clean[name]="[redacted]";
    if (clean.content) clean.content = `[redacted ${String(clean.content).length} chars]`;
    if (tool === "list_memories" && clean.query) clean.query = "[redacted]";
    if (clean.token) clean.token = "[redacted]";
    await fs.appendFile(AUDIT_PATH, JSON.stringify({ at: new Date().toISOString(), tool, outcome, args: clean }) + "\n", "utf8");
  } catch {}
}

function asText(data) {
  return { content: [{ type: "text", text: typeof data === "string" ? data : JSON.stringify(data) }] };
}

function returnChildResult(result) {
  if (!result || !Array.isArray(result.content)) return asText(result);
  return result;
}

function childResultText(result) {
  return (result?.content || []).filter((item) => item.type === "text").map((item) => item.text).join("\n");
}

function childResultJson(result) {
  const text = childResultText(result);
  try { return JSON.parse(text); }
  catch { throw new Error(`Child MCP did not return JSON: ${text.slice(0, 1000)}`); }
}

const tools = createToolCatalog(HOSTS);

function createServerForSession(context = {}) {
  const server = new Server(
    { name: `${APP_NAME} Universal MCP Gateway`, version: "4.0.0" },
    {
      capabilities: { tools: {} },
      instructions: `This single remote MCP endpoint is the universal tool gateway. Call known tools directly (read_file, edit_file, execute_command, …). Do not start ordinary tasks with gateway_status or search_tools. search_tools is only for unknown child-MCP capabilities. If a needed child capability is missing, call ensure_capability: it searches the complete mirrored official MCP Registry, provisions a supported server in a restricted runtime, probes its MCP handshake and tools, and makes it available without changing the client URL. Then use call_mcp_tool. Core tools handle current web search, Context7 docs, server/laptop/Windows administration, and interactive Windows/Electron testing. Use workflow_save/list/get/delete to manage durable multi-step routines and workflow_run with dry_run first to validate them; workflows run only allowlisted core tools and stop on failure. Device and Remote Control routing:\n${DEVICE_ROUTING_PROMPT}\nUse assistant_status only for Metis infrastructure diagnostics. If the active agent mode does not allow an action the user requested, you MUST call request_mode_change to open a user confirmation prompt; never tell the user to switch modes manually without making that tool call. ${RUNTIME_PERMISSION_PROMPT} File rule: whenever the user asks to attach, send, share, export, or provide a file, you MUST call provide_file for every file; writing a file, mentioning its path, or placing it in the workspace does not attach it. Static gateway host mapping (not the account Remote Devices list): ${Object.entries(HOSTS).map(([k,v]) => `${k} = ${v.label}`).join("; ")}. For an Electron app, run electron_test action full, launch it, inspect every window and feature with windows_ui, capture screenshots, and iterate on failures. Never invent missing third-party credentials and do not claim complete coverage without reporting which scripts, windows, and flows were actually exercised.`,
    },
  );
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: visibleToolsForContext(context) }));
  server.setRequestHandler(
    CallToolRequestSchema,
    async (request, extra) =>
      dispatchNativeRunTool(request.params.name, request.params.arguments || {}, {
        context,
        signal: extra?.signal,
      }),
  );
  return server;
}

const SHARED_BROWSER_TOOLS = new Set([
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

function sharedBrowserArgs(tool, args = {}) {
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

async function callRemoteClientFromGateway(clientId, action, params, context, options = {}) {
  const token = String(process.env.MCP_BEARER_TOKEN || "").trim();
  const response = await fetch(INTERNAL_REMOTE_CLIENT_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      "X-AI-Chat-User-Id": String(context.userId || ""),
      "X-AI-Chat-Job-Id": String(context.jobId || ""),
      ...internalLeaseHeaders(context),
    },
    body: JSON.stringify({
      clientId,
      action,
      params,
      runId: context.jobId,
      toolCallId: context.toolCallId,
      source: context.source === "agent" ? "agent" : "user",
      ...(options.approvalId ? { approvalId: options.approvalId } : {}),
      ...(options.timeoutMs ? { timeoutMs: options.timeoutMs } : {}),
    }),
    signal: AbortSignal.timeout(300_000),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = body.error || `Remote client request failed (HTTP ${response.status})`;
    if (body.approvalId) throw new Error(`${message} (approval ID: ${body.approvalId})`);
    throw new Error(message);
  }
  return body.events ? { result: body.result, events: body.events } : body.result;
}

async function runWindowsJobForContext(job, context, clientId, approvalId) {
  if (HOSTS.pc && !clientId) return runWindowsJob(job);
  if (!context.userId) throw new Error("Windows client tools require an authenticated account");
  const response = await fetch(INTERNAL_REMOTE_CLIENT_URL, {
    headers: {
      Authorization: `Bearer ${String(process.env.MCP_BEARER_TOKEN || "").trim()}`,
      "X-AI-Chat-User-Id": String(context.userId),
    },
    signal: AbortSignal.timeout(15_000),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || "Failed to list Windows clients");
  const client = selectWindowsClient(body.clients, clientId);
  const timeoutMs = Math.min(Math.max(1_000, Number(job.timeout || 120) * 1_000), 270_000);
  const result = await callRemoteClientFromGateway(client.id, "execute_command", {
    command: windowsClientCommand(job),
    ...(job.cwd ? { cwd: job.cwd } : {}),
    timeout: timeoutMs,
  }, context, { approvalId, timeoutMs: Math.min(timeoutMs + 15_000, 285_000) });
  return windowsClientJobResult(job, result);
}

function visibleToolsForContext(context = {}) {
  // Discovery must use the same manifest gate as execution. A malformed or
  // tampered manifest fails closed instead of silently widening the catalog.
  return tools.filter((tool) => capabilityAllowsTool(tool.name, context));
}

async function dispatchGatewayTool(name, args = {}, options = {}) {
  name = canonicalToolName(name);
  if (!executionContext.getStore()) {
    const context = options.context || {};
    return executionContext.run(
      { identity: resolveExecutionIdentity(context), context },
      () => dispatchGatewayTool(name, args, options),
    );
  }
  const { auditCall = true, context = {} } = options;
  if (!options.questionGuarded) {
    return withUserQuestionBarrier(name, context, () => dispatchGatewayTool(name, args, { ...options, questionGuarded: true }), options.signal);
  }
    if (name === "desktop_overlay") normalizeDesktopOverlay(args, { tool: true });
    if (auditCall) await audit(name, name === "desktop_overlay" ? summarizeDesktopOverlay(args) : args);
    try {
      assertToolPolicy(name, context, args);
      if (name === "ask_user" && requiresProtectedCredentials(args)) throw new Error(CREDENTIAL_QUESTION_ERROR);
      await researchWorkflow.assertAllowed(name, context);
      const gate = () => awaitUserQuestionGate({ context, url: INTERNAL_URL, token: String(process.env.MCP_BEARER_TOKEN || "").trim(), leaseHeaders: internalLeaseHeaders(context), signal: options.signal, dispatcher: agentRuntimeDispatcher });
      const policy = await gate();
      if (hostRuleForTool(policy, name) === "block") throw new Error(`${name} is blocked by the host tool policy.`);
      await assertExplicitRootOutput(name, args, context);
      const approved = await ensureRuntimeApproval(name, args, context, options.signal, policy);
      if (approved && Object.values(HOST_TOOL_GROUPS).some(names => names.includes(name))) {
        const current = await gate();
        if (hostRuleForTool(current, name) === "block" || (current?.revision ?? 0) !== (policy?.revision ?? 0)) {
          throw new Error("Host tool policy changed while awaiting approval. Retry under the current policy.");
        }
      }
      if (
        LOCAL_FILE_TOOLS.has(name) &&
        !String(args.target || "server").startsWith("client:") &&
        String(args.target || "server") === "server" &&
        !(targetInfo("server").mode === "local" && usesMappedLinuxFileAccess(currentIdentity()))
      ) {
        const workspace = currentWorkspace();
        const filePath = typeof args.path === "string" ? args.path : "";
        const cwd = typeof args.cwd === "string" ? args.cwd : workspace;
        if (workspace && filePath && !isInsideWorkspace(workspace, filePath)) {
          throw new Error("Path must be inside the agent workspace.");
        }
        if (workspace && cwd && !isInsideWorkspace(workspace, cwd)) {
          throw new Error("Path must be inside the agent workspace.");
        }
      }
      if (name === "desktop_overlay") {
        if (!context.userId) throw new Error("desktop_overlay requires an authenticated account");
        const params = normalizeDesktopOverlay(args, { tool: true });
        return asText(await callRemoteClientFromGateway(args.client_id, "desktop_overlay", params, context));
      }
      if (name === "list_remote_clients") {
        if (!context.userId) throw new Error("Remote Devices discovery requires an authenticated account; device availability is unknown.");
        const response = await fetch(INTERNAL_REMOTE_CLIENT_URL, {
          headers: {
            Authorization: `Bearer ${String(process.env.MCP_BEARER_TOKEN || "").trim()}`,
            "X-AI-Chat-User-Id": String(context.userId || ""),
          },
          signal: AbortSignal.timeout(15_000),
        });
        const body = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(body.error || "Failed to list remote clients");
        if (!Array.isArray(body.clients)) throw new Error("Remote Devices discovery returned invalid data; device availability is unknown.");
        return asText(body.clients);
      }
      if (name === "computer_use") {
        const clientId = String(args.client_id || "").trim();
        if (!clientId || !context.userId) throw new Error("A connected client and authenticated account are required");
        const params = {
          operation: args.operation,
          windowId: args.window_id,
          observationId: args.observation_id,
          elementId: args.element_id,
          x: args.x, y: args.y, toX: args.to_x, toY: args.to_y,
          button: args.button, count: args.count, deltaY: args.delta_y,
          key: args.key, text: args.text,
        };
        const result = await callRemoteClientFromGateway(clientId, "computer_use", params, context);
        if (args.operation === "observe" && result?.png) {
          const { png, ...metadata } = result;
          return { content: [
            { type: "text", text: JSON.stringify(metadata) },
            { type: "image", data: png, mimeType: "image/png" },
          ] };
        }
        return asText(result);
      }
      if (name === "remote_client_terminal") {
        const clientId = String(args.client_id || "").trim();
        const action = String(args.action || "");
        if (!clientId || !["open", "input", "close"].includes(action)) {
          throw new Error("client_id and a valid terminal action are required");
        }
        const remoteAction = action === "open" ? "pty_open" : action === "input" ? "pty_input" : "pty_close";
        const result = await callRemoteClientFromGateway(clientId, remoteAction, {
          ...(typeof args.cwd === "string" ? { cwd: args.cwd } : {}),
          ...(typeof args.session_id === "string" ? { sessionId: args.session_id } : {}),
          ...(typeof args.data === "string" ? { data: args.data } : {}),
        }, context);
        return asText(result);
      }
      if (typeof args.target === "string" && args.target.startsWith("client:")) {
        const clientId = args.target.slice("client:".length).trim();
        if (!clientId || !context.userId) throw new Error("A client target and authenticated account are required");
        const remoteAction =
          name === "system_info" ? "get_info" :
          name === "execute_command" ? "execute_command" :
          name === "list_directory" ? "list_directory" :
          name === "read_file" ? "read_file" :
          name === "write_file" ? "write_file" :
          name === "edit_file" ? "edit_file" :
          name === "delete_file" ? "delete_file" : null;
        if (!remoteAction) throw new Error(`Tool ${name} is not supported for remote clients`);
        const result = await callRemoteClientFromGateway(clientId, remoteAction, name === "system_info"
          ? {}
          : name === "read_file"
            ? { path: args.path, offset: args.offset, limit: args.limit }
            : args, context);
        return asText(["write_file", "edit_file"].includes(name)
          ? storeFileEditSnapshot(result, context, args.target) : result);
      }
      if (name === "write_todos") {
        const todos = Array.isArray(args.todos) ? args.todos.slice(0, 40).map((item, index) => {
          const entry = item && typeof item === "object" ? item : { content: String(item || "") };
          const content = String(entry.content || "").trim().slice(0, 300);
          if (!content) return null;
          const status = ["pending", "in_progress", "completed"].includes(String(entry.status || ""))
            ? String(entry.status)
            : "pending";
          return {
            id: String(entry.id || `todo-${index + 1}`).slice(0, 80),
            content,
            status,
          };
        }).filter(Boolean) : [];
        if (!todos.length) throw new Error("write_todos requires at least one todo with content");
        return asText({ todos });
      }
      if (name === "research_plan") return asText(await researchWorkflow.plan(args, context, options));
      if (name === "research_report") return asText(await researchWorkflow.report(args, context));
      if (name === "research_progress") return asText(await researchWorkflow.progress(args, context));
      if (name === "inspect_image") {
        if(!context.userId||!context.chatId||!context.jobId)throw Error("Image inspection requires an authenticated chat run.");
        const response=await fetch(INTERNAL_FILE_URL,{method:"POST",headers:{
          "Content-Type":"application/json",Authorization:`Bearer ${String(process.env.MCP_BEARER_TOKEN||"").trim()}`,
          "X-AI-Chat-Id":context.chatId,"X-AI-Chat-User-Id":context.userId,"X-AI-Chat-Job-Id":context.jobId,...internalLeaseHeaders(context)
        },body:JSON.stringify({action:"inspect_image",attachment_id:args.attachment_id,...(args.crop!==undefined?{crop:args.crop}:{})}),signal:AbortSignal.timeout(30_000)});
        return await readInternalJson(response,"Image inspection");
      }
      if (name === "provide_file") {
        return asText(await provideFile(args, context));
      }
      if ([
        "create_automation", "list_automations", "update_automation", "run_automation",
        "pause_automation", "resume_automation", "delete_automation",
      ].includes(name)) {
        const action = name === "create_automation"
          ? "create"
          : name === "list_automations"
            ? "list"
            : name === "update_automation"
              ? "update"
              : name.replace("_automation", "");
        const response = await fetch(INTERNAL_AUTOMATION_URL, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${String(process.env.MCP_BEARER_TOKEN || "").trim()}`,
            "X-AI-Chat-Id": String(context.chatId || ""),
            "X-AI-Chat-User-Id": String(context.userId || ""),
            "X-AI-Chat-Job-Id": String(context.jobId || ""),
            ...internalLeaseHeaders(context),
          },
          body: JSON.stringify({ ...args, action }),
          signal: AbortSignal.timeout(30_000),
        });
        return asText(await readInternalJson(response, "Automation"));
      }
      if (name === "list_workspaces" || name === "delete_plan" || name === "delete_canvas") {
        const chatId = String(context.chatId || "").trim();
        const jobId = String(context.jobId || "").trim();
        if (!chatId || !jobId) throw new Error(`${name} requires a chat session context`);
        const type = name === "delete_plan" ? "plan" : name === "delete_canvas" ? "canvas" : args.type;
        const action = name === "list_workspaces" ? "list" : "delete";
        const response = await fetch(INTERNAL_WORKSPACE_URL, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${String(process.env.MCP_BEARER_TOKEN || "").trim()}`,
            "X-AI-Chat-Id": chatId,
            "X-AI-Chat-User-Id": String(context.userId || ""),
            "X-AI-Chat-Job-Id": jobId,
            ...internalLeaseHeaders(context),
            "X-AI-Chat-Incognito": context.incognito ? "1" : "0",
          },
          body: JSON.stringify({ action, type, ...(action === "delete" ? { id: String(args.id || "") } : {}) }),
          signal: AbortSignal.timeout(30_000),
        });
        return asText(await readInternalJson(response, "Workspace"));
      }
      if (name === "create_plan" || name === "create_canvas" || name === "edit_plan" || name === "edit_canvas") {
        const type = name.endsWith("plan") ? "plan" : "canvas";
        const title = String(args.title || (type === "plan" ? "Plan" : "Canvas")).trim().slice(0, 200);
        const content = typeof args.content === "string" ? args.content : "";
        const chatId = String(context.chatId || "").trim();
        const jobId = String(context.jobId || "").trim();
        if (!chatId || !jobId) throw new Error(`${name} requires a chat session context`);
        return asText(await writeWorkspace({
          type,
          title,
          content,
          idempotencyKey: String(args.idempotencyKey || `${jobId}:${name}:${title}`).slice(0, 200),
          ...(name.startsWith("edit_") ? { action: "edit", id: String(args.id || "") } : {}),
        }, context));
      }
      if (name === "list_project_rules" || name === "save_project_rule") {
        if (!context.chatId || !context.jobId || !context.userId) {
          throw new Error("Project rules require an account-bound active chat run.");
        }
        const response = await fetch(INTERNAL_CHAT_URL, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${String(process.env.MCP_BEARER_TOKEN || "").trim()}`,
            "X-AI-Chat-Id": context.chatId,
            "X-AI-Chat-User-Id": context.userId,
            "X-AI-Chat-Job-Id": context.jobId,
            ...internalLeaseHeaders(context),
          },
          body: JSON.stringify({ ...args, action: name === "save_project_rule" ? "save-project-rule" : "list-project-rules" }),
          signal: AbortSignal.timeout(30_000),
        });
        return asText(await readInternalJson(response, "Project rules"));
      }
      if (name === "update_chat_title" || name === "update_chat_keywords" || name === "search_chats" || name === "list_chat_titles" || name === "list_projects" || name === "move_chat_to_project") {
        const chatId = String(context.chatId || "").trim();
        const jobId = String(context.jobId || "").trim();
        if (!chatId || !jobId) throw new Error(`${name} requires a chat session context`);
        if (name === "update_chat_title") {
          const title = String(args.title || "").trim().slice(0, 80);
          if (!title) throw new Error("title is required");
          const answer = await fetch(INTERNAL_CHAT_URL, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${String(process.env.MCP_BEARER_TOKEN || "").trim()}`,
              "X-AI-Chat-Id": chatId,
              "X-AI-Chat-User-Id": String(context.userId || ""),
              "X-AI-Chat-Job-Id": jobId,
              ...internalLeaseHeaders(context),
            },
            body: JSON.stringify({ action: "title", title }),
            signal: AbortSignal.timeout(30_000),
          });
          const body = await answer.text();
          if (!answer.ok) throw new Error(`Chat title update failed (HTTP ${answer.status}): ${body.slice(0, 500)}`);
          try { return asText(JSON.parse(body)); } catch { return asText({ result: body }); }
        }
        const response = await fetch(INTERNAL_CHAT_URL, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${String(process.env.MCP_BEARER_TOKEN || "").trim()}`,
            "X-AI-Chat-Id": chatId,
            "X-AI-Chat-User-Id": String(context.userId || ""),
            "X-AI-Chat-Job-Id": jobId,
            "X-AI-Chat-Incognito": context.incognito ? "1" : "0",
            ...internalLeaseHeaders(context),
          },
          body: JSON.stringify({
            ...args,
            action: name === "search_chats" ? "search" : name === "list_chat_titles" ? "list-titles" : name === "list_projects" ? "projects" : name === "move_chat_to_project" ? "move-project" : "update",
          }),
          signal: AbortSignal.timeout(30_000),
        });
        const body = await response.text();
        if (!response.ok) throw new Error(`Chat metadata endpoint failed (HTTP ${response.status}): ${body.slice(0, 500)}`);
        return asText(JSON.parse(body));
      }
      if (Object.hasOwn(CALENDAR_ACTIONS, name)) {
        if(!context.userId||!context.chatId||!context.jobId)throw Error("Calendar tools require an account-bound active chat run.");
        const response=await fetch(INTERNAL_CALENDAR_URL,{method:"POST",headers:{"Content-Type":"application/json",Authorization:`Bearer ${String(process.env.MCP_BEARER_TOKEN||"").trim()}`,"X-AI-Chat-Id":context.chatId,"X-AI-Chat-User-Id":context.userId,"X-AI-Chat-Job-Id":context.jobId,...internalLeaseHeaders(context),"X-AI-Chat-Incognito":context.incognito?"1":"0"},body:JSON.stringify({...args,action:CALENDAR_ACTIONS[name]}),signal:AbortSignal.timeout(30000)});
        const body=await response.json();if(!response.ok)throw Error(body.error||"Calendar request failed.");return asText(body);
      }
      if (Object.hasOwn(ISSUE_ACTIONS, name)) {
        const chatId = String(context.chatId || "").trim();
        const jobId = String(context.jobId || "").trim();
        if (!chatId || !jobId) throw new Error(`${name} requires a chat session context`);
        const response = await fetch(INTERNAL_ISSUES_URL, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${String(process.env.MCP_BEARER_TOKEN || "").trim()}`,
            "X-AI-Chat-Id": chatId,
            "X-AI-Chat-User-Id": String(context.userId || ""),
            "X-AI-Chat-Job-Id": jobId,
            ...internalLeaseHeaders(context),
            "X-AI-Chat-Incognito": context.incognito ? "1" : "0",
          },
          body: JSON.stringify({ ...args, action: ISSUE_ACTIONS[name] }),
          signal: AbortSignal.timeout(30_000),
        });
        const body = await response.text();
        if (!response.ok) throw new Error(`Issues endpoint failed (HTTP ${response.status}): ${body.slice(0, 500)}`);
        return asText(JSON.parse(body));
      }
      if (name === "list_notes" || name === "search_notes" || name === "create_note" || name === "update_note") {
        const chatId = String(context.chatId || "").trim();
        const jobId = String(context.jobId || "").trim();
        if (!chatId || !jobId) throw new Error(`${name} requires a chat session context`);
        const action = name === "list_notes"
          ? "list"
          : name === "search_notes"
            ? "search"
            : name === "create_note"
              ? "create"
              : "update";
        const response = await fetch(INTERNAL_NOTES_URL, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${String(process.env.MCP_BEARER_TOKEN || "").trim()}`,
            "X-AI-Chat-Id": chatId,
            "X-AI-Chat-User-Id": String(context.userId || ""),
            "X-AI-Chat-Job-Id": jobId,
            ...internalLeaseHeaders(context),
            "X-AI-Chat-Incognito": context.incognito ? "1" : "0",
          },
          body: JSON.stringify({ ...args, action }),
          signal: AbortSignal.timeout(30_000),
        });
        const body = await response.text();
        if (!response.ok) throw new Error(`Notes endpoint failed (HTTP ${response.status}): ${body.slice(0, 500)}`);
        return asText(JSON.parse(body));
      }
      if (name === "context_search" || name === "context_profile" || name === "context_remember") {
        if (name === "context_remember" && context.incognito) {
          throw new Error("context_remember is unavailable in Incognito.");
        }
        // Personal context is global memory too. Check the live project policy
        // through the same leased endpoint before reading or writing the hub.
        const policyResponse = await fetch(INTERNAL_MEMORY_URL, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${process.env.MCP_BEARER_TOKEN || ""}`,
            "X-AI-Chat-Id": String(context.chatId || ""),
            "X-AI-Chat-User-Id": String(context.userId || ""),
            "X-AI-Chat-Job-Id": String(context.jobId || ""),
            ...internalLeaseHeaders(context),
            "X-AI-Chat-Incognito": context.incognito ? "1" : "0",
          },
          body: JSON.stringify({ action: "access", scope: "global" }),
          signal: AbortSignal.timeout(30_000),
        });
        if (!policyResponse.ok) {
          throw new Error(`Global memory access denied (HTTP ${policyResponse.status}): ${(await policyResponse.text()).slice(0, 300)}`);
        }
        const hubBase = localServiceUrl("context").replace(/\/+$/, "");
        const hubPath = name === "context_search" ? "/v1/context" : name === "context_profile" ? "/v1/profile" : "/v1/facts";
        const payload = name === "context_search"
          ? {
              query: String(args.query || ""),
              project_name: typeof args.project_name === "string" ? args.project_name : "",
              max_chars: Number.isFinite(args.max_chars) ? Math.min(Math.max(Number(args.max_chars), 500), 12000) : 4000,
            }
          : name === "context_profile"
            ? undefined
            : {
                id: String(args.fact_id || ""),
                text: String(args.text || ""),
                category: typeof args.category === "string" && args.category ? args.category : "general",
                scope: typeof args.scope === "string" && args.scope ? args.scope : "global",
                tags: Array.isArray(args.tags) ? args.tags.map((tag) => String(tag)) : [],
                priority: Number.isFinite(args.priority) ? Number(args.priority) : 60,
                source: "metis",
              };
        if (!hubPath) throw new Error("Unknown context hub tool");
        if (name === "context_search" && !payload.query) throw new Error("query is required");
        if (name === "context_remember" && (!payload.id || !payload.text)) throw new Error("fact_id and text are required");
        let response;
        try {
          response = await fetch(hubBase + hubPath, {
            method: payload ? "POST" : "GET",
            headers: { "Content-Type": "application/json" },
            body: payload ? JSON.stringify(payload) : undefined,
            signal: AbortSignal.timeout(30_000),
          });
        } catch (error) {
          // The context hub is an optional external service. Without it, the
          // owner's global Note Brain is the account-wide memory: answer from
          // it through the same leased, policy-checked memory endpoint.
          if (!contextHubUnreachable(error)) throw error;
          return noteBrainGlobalFallback(name, args, payload, context);
        }
        const body = await response.text();
        if (!response.ok) throw new Error(`Context hub failed (HTTP ${response.status}): ${body.slice(0, 300)}`);
        return asText((() => { try { return JSON.parse(body); } catch { return { raw: body.slice(0, 2000) }; } })());
      }
      if (name === "list_memories" || name === "add_memory" || name === "edit_memory" || name === "delete_memory") {
        const chatId = String(context.chatId || "").trim();
        const jobId = String(context.jobId || "").trim();
        if (!chatId || !jobId) throw new Error(`${name} requires a chat session context`);
        const action = name === "list_memories" ? "list" : name === "add_memory" ? "add" : name === "edit_memory" ? "edit" : "delete";
        const response = await fetch(INTERNAL_MEMORY_URL, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${String(process.env.MCP_BEARER_TOKEN || "").trim()}`,
            "X-AI-Chat-Id": chatId,
            "X-AI-Chat-User-Id": String(context.userId || ""),
            "X-AI-Chat-Job-Id": jobId,
            ...internalLeaseHeaders(context),
          },
          body: JSON.stringify({ ...args, action }),
          signal: AbortSignal.timeout(30_000),
        });
        const body = await response.text();
        if (!response.ok) throw new Error(`Memory endpoint failed (HTTP ${response.status}): ${body.slice(0, 500)}`);
        const result = JSON.parse(body);
        const output = asText(result);
        return result.status === "review_required" ? { ...output, isError: true } : output;
      }
      if (name === "list_recent_errors") {
        const db = await errorLogDb();
        const hours = Math.max(0.01, Number(args.hours || 24));
        const limit = Math.max(1, Math.min(Number(args.limit || 50), 500));
        const since = Date.now() - hours * 3600_000;
        const conditions = ["ts >= ?"];
        const params = [since];
        if (args.source) { conditions.push("source = ?"); params.push(String(args.source)); }
        if (args.level) { conditions.push("level = ?"); params.push(String(args.level)); }
        if (context.chatId) { conditions.push("chat_id = ?"); params.push(String(context.chatId)); }
        const rows = db.prepare(`SELECT id, ts, level, source, chat_id, message FROM error_logs WHERE ${conditions.join(" AND ")} ORDER BY ts DESC LIMIT ${limit}`).all(...params);
        return asText(rows.map((row) => ({
          id: row.id,
          at: new Date(row.ts).toISOString(),
          level: row.level,
          source: row.source,
          chatId: row.chat_id,
          message: String(row.message).slice(0, 500),
        })));
      }
      if (name === "read_error_log_detail") {
        const db = await errorLogDb();
        const row = db.prepare("SELECT * FROM error_logs WHERE id = ?").get(Number(args.id));
        if (!row) return asText({ error: `No error log entry with id ${args.id}` });
        let parsedContext = null;
        try { parsedContext = row.context ? JSON.parse(row.context) : null; } catch { parsedContext = { raw: String(row.context).slice(0, 2000) }; }
        return asText({
          id: row.id, at: new Date(row.ts).toISOString(), level: row.level, source: row.source,
          chatId: row.chat_id, userId: row.user_id, sessionLabel: row.session_label,
          message: row.message, stack: row.stack || undefined, context: parsedContext,
        });
      }
      if (name === "clear_error_logs") {
        const db = await errorLogDb();
        const hours = Math.max(1, Number(args.older_than_hours || 336));
        const cutoff = Date.now() - hours * 3600_000;
        const result = db.prepare("DELETE FROM error_logs WHERE ts < ?").run(cutoff);
        return asText({ ok: true, deleted: result.changes, olderThanHours: hours, cutoff: new Date(cutoff).toISOString() });
      }
      if (name === "gateway_status") {
        const registry = visibleRegistry(await loadRegistry(), context);
        return asText({
          name: `${APP_NAME} Universal MCP Gateway`,
          version: "4.0.0",
          endpoint: `${PUBLIC_URL}/all`,
          devices: HOSTS,
          enabled_servers: registry.filter((s) => s.enabled).map((s) => s.id),
          active_children: [...childCache.values()].map((child) => child.entry.id),
        });
      }
      if (name === "list_mcp_servers") {
        const registry = visibleRegistry(await loadRegistry(), context)
          .filter((server) => childMcpAllows(server.id, "*", context));
        const selected = args.include_disabled === false ? registry.filter((s) => s.enabled) : registry;
        return asText(selected.map(({ env, headers, ...s }) => ({ ...s, configured_env_keys: Object.keys(env || {}), configured_header_keys: Object.keys(headers || {}) })));
      }
      if (name === "search_tools") {
        const registry = visibleRegistry(await loadRegistry(), context)
          .filter((s) => childMcpAllows(s.id, "*", context))
          .filter((s) => s.enabled && (!args.server || s.id === args.server));
        const query = String(args.query || "").trim();
        const limit = Math.max(1, Math.min(Number(args.limit || 20), 100));
        if (!query) return asText({ tools: [], errors: [{ server: "*", error: "query is required" }] });
        return asText(await searchEnabledChildTools(registry, query, limit, context));
      }
      if (name === "list_server_tools") {
        const serverId = String(args.server || "").trim();
        if (!serverId) throw new Error("server is required");
        if (!childMcpAllows(serverId, "*", context)) {
          throw new Error(`Child MCP server ${serverId} is not granted by the run capability manifest.`);
        }
        return asText(await childTools(serverId, Boolean(args.refresh), context));
      }
      if (name === "call_mcp_tool") {
        const childToolName = String(args.tool || "").trim();
        const childServerName = String(args.server || "").trim();
        if (!childServerName || !childToolName) throw new Error("server and tool are required");
        assertChildMcpGrant(childServerName, childToolName, context);
        const childToolCatalog = await childTools(childServerName, false, context);
        if (!childToolCatalog.some((tool) => tool && tool.name === childToolName)) {
          throw new Error(`MCP tool ${childServerName}/${childToolName} was not found in the server tool catalog`);
        }
        // Playwright is exposed as a compatibility MCP server, but browser
        // actions must use the same chat-scoped session as the workspace.
        if (args.server === "playwright" && SHARED_BROWSER_TOOLS.has(args.tool)) {
          return await dispatchGatewayTool(
            args.tool === "browser_take_screenshot"
              ? "browser_screenshot"
              : args.tool === "browser_press_key"
                ? "browser_press"
                : args.tool === "browser_wait_for"
                  ? "browser_wait_for"
                  : args.tool,
            sharedBrowserArgs(args.tool, args.arguments || {}),
            { context, auditCall: false },
          );
        }
        return returnChildResult(await callChild(args.server, args.tool, args.arguments || {}, context));
      }
      if (name === "notify") {
        const chatId = String(context.chatId || "").trim();
        const jobId = String(context.jobId || "").trim();
        if (!chatId || !jobId || !context.userId) throw new Error("notify requires an owner/run/chat context");
        const response = await fetch(INTERNAL_URL.replace("/api/internal/mcp-question", "/api/internal/mcp-notifications"), {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${String(process.env.MCP_BEARER_TOKEN || "").trim()}`,
            "X-AI-Chat-Id": chatId, "X-AI-Chat-User-Id": String(context.userId), "X-AI-Chat-Job-Id": jobId, ...internalLeaseHeaders(context) },
          body: JSON.stringify(args), signal: options.signal,
        });
        if (!response.ok) throw new Error(`Notification endpoint failed (HTTP ${response.status})`);
        return asText(await response.json());
      }
      if(name==="credential_vault_list"){
        if(Object.keys(args).length)throw Error("Credential vault listing takes no arguments");
        if(!context.chatId||!context.jobId||!context.userId)throw Error("Credential vault listing requires an owner/run/chat context");
        const response=await fetch(INTERNAL_URL.replace("/api/internal/mcp-question","/api/internal/mcp-credentials"),{method:"POST",headers:{"Content-Type":"application/json",Authorization:`Bearer ${String(process.env.MCP_BEARER_TOKEN||"").trim()}`,"X-AI-Chat-Id":String(context.chatId),"X-AI-Chat-User-Id":String(context.userId),"X-AI-Chat-Job-Id":String(context.jobId),...internalLeaseHeaders(context)},body:"{}",signal:options.signal,dispatcher:agentRuntimeDispatcher});
        if(!response.ok)throw Error("Credential vault listing unavailable");
        return asText(await response.json());
      }
      if(["console_command","console_read","console_close"].includes(name)){
        const operation=name==="console_command"?"console_input":name;
        const response=await fetch(INTERNAL_URL.replace("/api/internal/mcp-question","/api/internal/mcp-console"),{method:"POST",headers:{"Content-Type":"application/json",Authorization:`Bearer ${String(process.env.MCP_BEARER_TOKEN||"").trim()}`,"X-AI-Chat-Id":String(context.chatId||""),"X-AI-Chat-User-Id":String(context.userId||""),"X-AI-Chat-Job-Id":String(context.jobId||""),...internalLeaseHeaders(context)},body:JSON.stringify({operation,...(name==="console_command"?{command:args.command}:{}),...(name==="console_read"?{waitMs:args.wait_ms}:{})}),signal:options.signal,dispatcher:agentRuntimeDispatcher});
        if(!response.ok)throw Error("Secure console operation denied");return asText(await response.json());
      }
      if (name === "ask_user" || name === "request_runtime_mode_change" || name === "mcp_request_credentials" || name === "browser_request_login" || ["console_connect","console_authenticate","console_request_password"].includes(name)) {
        if (name === "ask_user") assertOrdinaryQuestionSafe(args);
        if (name === "request_runtime_mode_change" && (!RUNTIME_MODES.includes(args.runtimeMode) || Object.keys(args).some(key => !["runtimeMode", "reason"].includes(key)) || (args.reason !== undefined && (typeof args.reason !== "string" || args.reason.length > 1000)))) throw new Error("Invalid runtime permission request");
        const chatId = String(context.chatId || "").trim();
        const jobId = String(context.jobId || "").trim();
        if (!chatId || !jobId) throw new Error(`ask_user requires a ${APP_NAME} session context`);
        const baseUrl = INTERNAL_URL;
        const token = String(process.env.MCP_BEARER_TOKEN || "").trim();
        const response = await fetch(baseUrl, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
            "X-AI-Chat-Id": chatId,
            "X-AI-Chat-User-Id": String(context.userId || ""),
            "X-AI-Chat-Job-Id": jobId,
            ...internalLeaseHeaders(context),
            "X-AI-Chat-Automation": context.automation ? "1" : "0",
            ...(name === "request_runtime_mode_change" || options.modeChangeQuestion
              ? { "X-AI-Chat-Control-Tool": options.modeChangeQuestion ? "request_mode_change" : name } : {}),
          },
          body: JSON.stringify(name==="request_runtime_mode_change"?{runtimeModeChange:args}:name==="mcp_request_credentials"?{mcpInput:args}:name.startsWith("console_")?{consoleLogin:{...args,action:name==="console_connect"?"connect":name==="console_authenticate"?"authenticate":"request_password",...(name==="console_request_password"?{replace:true}:{})}}:name === "browser_request_login" ? {browserLogin:{tabId:args.tab_id,selector:args.selector,usernameSelector:args.username_selector,emailSelector:args.email_selector,fields:args.fields,replace:args.replace,credentialId:args.credential_id}} : args),
          signal: options.signal,
          dispatcher: agentRuntimeDispatcher,
        });
        const body = await response.text();
        if (!response.ok) throw new Error(`${APP_NAME} question endpoint failed (HTTP ${response.status}): ${body.slice(0, 500)}`);
        let result;
        try { result = JSON.parse(body); }
        catch {
          if (name === "request_runtime_mode_change") throw new Error("Invalid runtime permission response");
          return asText(body);
        }
        if (name === "request_runtime_mode_change" && result.switched === true && RUNTIME_MODES.includes(result.runtimeMode)) context.runtimeMode = result.runtimeMode;
        return asText(result);
      }
      if (name === "request_mode_change") {
        const modeId = String(args.modeId || "").trim();
        if (!modeId) throw new Error("modeId is required");
        const answer = await dispatchGatewayTool("ask_user", {
          questions: [{
            question: `Switch this chat to mode "${modeId}"?${args.reason ? `\n\nReason: ${String(args.reason).slice(0, 1_000)}` : ""}`,
            options: ["Accept", "Cancel"],
          }],
        }, { context, auditCall: false, signal: options.signal, modeChangeQuestion: true });
        const answerText = childResultText(answer);
        if (!/\baccept\b/i.test(answerText) || /\bcancel\b/i.test(answerText)) return asText({ switched: false, modeId });
        const response = await fetch(INTERNAL_URL.replace("/api/internal/mcp-question", "/api/internal/mcp-mode"), {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${String(process.env.MCP_BEARER_TOKEN || "").trim()}`,
            "X-AI-Chat-Id": String(context.chatId || ""),
            "X-AI-Chat-User-Id": String(context.userId || ""),
            "X-AI-Chat-Job-Id": String(context.jobId || ""),
            ...internalLeaseHeaders(context),
          },
          body: JSON.stringify({ modeId }),
          signal: AbortSignal.timeout(30_000),
        });
        if (!response.ok) throw new Error(`Mode switch failed (HTTP ${response.status})`);
        const switched = await response.json().catch(() => ({}));
        const switchedMode = switched?.mode;
        if (switchedMode && typeof switchedMode === "object") {
          context.modeId = String(switchedMode.id || modeId);
          context.modePolicy = JSON.stringify({
            allowedCategories: Array.isArray(switchedMode.allowedCategories) ? switchedMode.allowedCategories : [],
            toolOverrides: switchedMode.toolOverrides || {},
          });
        }
        return asText({ switched: true, modeId, currentRun: true, instruction: "Continue the original request now using the newly allowed tools." });
      }
      if (name === "delegate_subagent" || name === "subchat_search" || name === "subchat_send" || name === "subchat_configure") {
        if (name === "subchat_send" || name === "subchat_configure") assertModePolicy("delegate_subagent", context);
        const chatId = String(context.chatId || "").trim();
        const jobId = String(context.jobId || "").trim();
        if (!chatId || !jobId) throw new Error(`${name} requires a ${APP_NAME} session context`);
        const token = String(process.env.MCP_BEARER_TOKEN || "").trim();
        const timeoutMs = args.timeoutMs == null ? undefined : normalizeAgentRuntimeMs(args.timeoutMs);
        const response = await fetch(INTERNAL_SUBAGENT_URL, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${token}`,
            "X-AI-Chat-Id": chatId,
            "X-AI-Chat-User-Id": String(context.userId || ""),
            "X-AI-Chat-Job-Id": jobId,
            ...internalLeaseHeaders(context),
          },
          body: JSON.stringify({
            ...(name === "subchat_search"
              ? { action: "search", query: args.query, chatId: args.chatId, before: args.before, offset: args.offset }
              : name === "subchat_configure" ? { action:"configure", chatId:args.chatId, modelId:args.modelId, modelOptions:args.modelOptions }
              : name === "subchat_send"
                ? { action: "send", modelId:args.modelId, modelOptions:args.modelOptions, chatId: args.chatId, requestId: args.requestId, prompt: args.prompt, wait: args.wait, timeoutMs }
                : { title: args.title, prompt: args.prompt, modelId: args.modelId, modelOptions:args.modelOptions, modeId: args.modeId, wait: args.wait, timeoutMs }),
          }),
          dispatcher: agentRuntimeDispatcher,
          signal: name === "subchat_search" || name === "subchat_configure" || args.wait === false ? requestSignal(context.signal, 30_000) : context.signal,
        });
        const responseBody = await response.text();
        if (!response.ok) throw new Error(`${APP_NAME} subagent endpoint failed (HTTP ${response.status}): ${readableErrorBody(responseBody, 1000)}`);
        try { return asText(JSON.parse(responseBody)); }
        catch { return asText(responseBody); }
      }
      if (name === "project_handoff") {
        const chatId = String(context.chatId || "").trim();
        const jobId = String(context.jobId || "").trim();
        if (!chatId || !jobId) throw new Error("project_handoff requires a Metis session context");
        const response = await fetch(INTERNAL_PROJECT_HANDOFF_URL, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${String(process.env.MCP_BEARER_TOKEN || "").trim()}`,
            "X-AI-Chat-Id": chatId,
            "X-AI-Chat-User-Id": String(context.userId || ""),
            "X-AI-Chat-Job-Id": jobId,
            ...internalLeaseHeaders(context),
          },
          body: JSON.stringify(args),
          dispatcher: agentRuntimeDispatcher,
          signal: args.wait === false || ![undefined, "delegate", "retry"].includes(args.action) ? requestSignal(context.signal, 30_000) : context.signal,
        });
        const responseBody = await response.text();
        if (!response.ok) throw new Error(`Project handoff failed (HTTP ${response.status}): ${responseBody.slice(0, 1000)}`);
        try { return asText(JSON.parse(responseBody)); } catch { return asText(responseBody); }
      }
      if (name === "wait" || name === "wait_for" || name === "subagent_status" || name === "subagent_cancel" || name === "complete_goal") {
        const chatId = String(context.chatId || "").trim();
        const jobId = String(context.jobId || "").trim();
        if (!chatId || !jobId) throw new Error(`${name} requires a ${APP_NAME} session context`);
        const token = String(process.env.MCP_BEARER_TOKEN || "").trim();
        const headers = {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
          "X-AI-Chat-Id": chatId,
          "X-AI-Chat-User-Id": String(context.userId || ""),
          "X-AI-Chat-Job-Id": jobId,
          ...internalLeaseHeaders(context),
        };
        const body = name === "complete_goal"
          ? { action: "complete_goal", token: args.token, verification: args.verification }
          : name === "wait_for"
          ? { ...args, action: "wait_for" }
          : name === "wait"
          ? {
              action: "wait",
              duration: args.duration,
              durationMs: args.durationMs,
              reason: args.reason,
            }
          : {
              action: name === "subagent_cancel" ? "cancel" : "status",
              agentId: args.agentId,
              waitMs: args.waitMs,
              afterEventId: args.afterEventId,
            };
        const response = await fetch(INTERNAL_AGENT_STATE_URL, {
          method: "POST",
          headers,
          body: JSON.stringify(body),
          // A status long-poll may legitimately take its full waitMs (up to 5 min):
          // allow that plus headroom, and no undici header timeout on the way.
          dispatcher: agentRuntimeDispatcher,
          signal: name === "complete_goal" || name === "wait_for"
            ? requestSignal(options.signal, 35_000)
            : AbortSignal.timeout(name === "wait" ? 16 * 60 * 1000 : Math.min(Math.max(Number(args.waitMs) || 0, 0), 300_000) + 60_000),
        });
        const responseBody = await response.text();
        if (!response.ok) throw new Error(`${APP_NAME} agent state endpoint failed (HTTP ${response.status}): ${readableErrorBody(responseBody)}`);
        try { return asText(JSON.parse(responseBody)); }
        catch { return asText(responseBody); }
      }
      if (name === "git_status" || name === "git_diff") {
        const command = name === "git_status" ? "git status --short --branch" : "git diff --no-ext-diff";
        return asText(await runShell({
          target: "server",
          cwd: currentWorkspace() || ROOT,
          timeout: 60,
          command,
        }));
      }
      if (name === "grep_search" || name === "file_search") {
        const identity = currentIdentity();
        if (!identity && (process.getuid?.() === 0 || context.userId) && !(process.platform === "win32" && isHostAdminContext(context))) {
          throw new Error("Workspace search requires a valid OS user mapping.");
        }
        const workspace = currentWorkspace() || ROOT;
        const request = normalizeWorkspaceSearch(name, args);
        request.path = path.resolve(workspace, request.path);
        if (!usesMappedLinuxFileAccess(identity)) request.workspace = workspace;
        const result = await runSpawn(process.execPath, ["-"], 10, buildWorkspaceSearchProgram(request), workspace);
        if (result.exit_code !== 0) throw new Error(result.stderr || "Search exceeded its time budget. Narrow the path or pattern.");
        if (result.truncated) throw new Error("Search output exceeded its limit. Narrow the path or lower limit.");
        return asText(JSON.parse(result.stdout));
      }
      if (name === "repo_search" || name === "inspect_codebase" || name === "find_symbol") {
        if (context.userId && !isHostAdminContext(context)) {
          throw new Error("Shared repository indexing requires a Host-Admin. Use workspace shell tools under your isolated OS identity.");
        }
        const root = path.resolve(String(args.root || currentWorkspace() || ROOT));
        if (name === "find_symbol") {
          return asText(await findSymbol(root, String(args.symbol || ""), { limit: args.limit }));
        }
        const query = String(args.query || "").trim();
        if (!query) throw new Error("query is required");
        const result = name === "repo_search"
          ? await searchRepository(root, query, { limit: args.limit })
          : await inspectCodebase(root, query, { limit: args.limit });
        return asText(result);
      }
      if (name === "ensure_capability") {
        const query = String(args.query || "").trim();
        if (!query) throw new Error("query is required");
        const existingSearch = await searchEnabledChildTools(
          visibleRegistry(await loadRegistry(), context).filter((server) => server.enabled && server.id !== "registry-autobroker"),
          query,
          20,
          context,
        );
        if (existingSearch.tools.length) return asText({ ok: true, source: "existing", query, tools: existingSearch.tools, errors: existingSearch.errors });

        const searchResult = await callChild("registry-autobroker", "search_registry", {
          query,
          limit: Math.max(1, Math.min(Number(args.registry_limit || 8), 25)),
          installable_only: true,
        });
        const search = childResultJson(searchResult);
        const candidates = (search.results || []).filter((candidate) => !["deleted", "deprecated"].includes(String(candidate.status || "").toLowerCase()));
        if (!candidates.length) return asText({ ok: false, source: "official-registry", query, reason: "No supported official registry candidate found", search });
        if (args.auto_provision !== true) return asText({ ok: true, source: "official-registry", query, provisioned: false, candidates });

        const attempts = [];
        for (const candidate of candidates) {
          const provisionResult = await callChild("registry-autobroker", "provision_registry_server", {
            name: candidate.name,
            method: args.method || "auto",
            enable: true,
            probe: true,
          });
          const provision = childResultJson(provisionResult);
          attempts.push({ candidate: candidate.name, provision });
          if (provision.enabled && provision.gatewayId) {
            await loadRegistry(true);
            const installedTools = await childTools(provision.gatewayId, true).catch(() => []);
            return asText({ ok: true, source: "official-registry", query, selected: candidate, provision, tools: installedTools, attempts });
          }
          if ((provision.missingRequiredSecrets || []).length) {
            return asText({ ok: false, source: "official-registry", query, selected: candidate, provision, reason: "Required third-party credentials are missing", attempts });
          }
        }
        return asText({ ok: false, source: "official-registry", query, reason: "Candidates were found but none passed provisioning and MCP probing", attempts });
      }
      if (name === "sync_agent_knowledge") return returnChildResult(await callChild("registry-autobroker", "sync_agent_knowledge", {
        device: args.device || "server",
        project_path: args.project_path,
        clients: args.clients,
      }));
      if (name === "upsert_mcp_server") {
        if (!String(context.userId || "").trim()) throw new Error("upsert_mcp_server requires an authenticated account");
        if (args.kind === "remote" && !args.url) throw new Error("url is required for remote MCP servers");
        if (args.kind === "stdio" && !args.command) throw new Error("command is required for stdio MCP servers");
        await loadRegistry();
        const entry=mutateRegistry(REGISTRY_PATH,registry=>{
          const existing = registry.findIndex(s => s.id === args.id && (!s.ownerId || s.ownerId === context.userId));
          if (args.create_only && registry.some(server => server.id === args.id)) return null;
          const previous = existing >= 0 ? registry[existing] : null;
          const { create_only, ...serverArgs } = args;
          const entry = { ...previous, ...serverArgs, ownerId: context.userId };
          // Rebind preserved credentials when a connection target is edited.
          if (entry.env) entry.env = encryptMcpEnv(entry, args.env ?? preservedMcpEnv(previous || entry));
          if (existing >= 0) registry[existing] = entry; else registry.push(entry);
          return entry;
        });
        if (!entry) return asText({ ok: true, exists: true });
        await loadRegistry(true);
        const {env: _env, headers: _headers, ...safe} = entry;
        return asText({ ok: true, server: {...safe, configured_env_keys:Object.keys(entry.env||{}), configured_header_keys:Object.keys(entry.headers||{})} });
      }
      if (name === "set_mcp_server_enabled") {
        if (!String(context.userId || "").trim()) throw new Error("set_mcp_server_enabled requires an authenticated account");
        await loadRegistry();
        const entry=mutateRegistry(REGISTRY_PATH,registry=>{
          const entry = registry.find(s => s.id === args.server && (!s.ownerId || s.ownerId === context.userId));
          if (!entry) throw new Error(`Unknown MCP server: ${args.server}`);
          entry.enabled = Boolean(args.enabled);
          return entry;
        });
        await closeChild(args.server);
        await loadRegistry(true);
        return asText({ ok: true, server: entry.id, enabled: entry.enabled });
      }
      if (RESEARCH_TOOLS.some(tool => tool.name === name)) {
        const result = await dispatchResearch(name, args, context);
        return asText({ ...result, research: await researchWorkflow.snapshot(context) });
      }
      if (name === "web_search") {
        const toolArgs = { query: args.query, numResults: Number(args.num_results || 10) };
        try {
          return asText(await localWebSearch({ query: args.query, numResults: toolArgs.numResults }));
        } catch (localError) {
          try {
            return returnChildResult(await callChild("exa", "web_search_exa", toolArgs));
          } catch (remoteError) {
            return asText({
              ok: false,
              query: args.query,
              source: "none",
              errors: [
                { source: "local-searxng", error: localError.message },
                { source: "exa", error: remoteError.message },
              ],
            });
          }
        }
      }
      if (name === "web_fetch") {
        const toolArgs = { urls: args.urls || [args.url] };
        try {
          const local = await localWebFetch({ urls: toolArgs.urls, ...(args.maxChars ? { maxChars: args.maxChars } : {}) });
          const successful = local.results?.filter((item) => item.ok) || [];
          const browserRequired = local.results?.filter((item) => item.requiresBrowser) || [];
          // A protected/login result is not an excuse to try stealth bypasses.
          // Surface the routing hint so the agent moves to the owner's persistent
          // Metis browser, where real authenticated state and user-visible actions live.
          if (browserRequired.length) return asText(local);
          if (successful.length === toolArgs.urls.length) return asText(local);
          // Partial static extraction: keep successful local pages and ask Exa only
          // as a public-content fallback for failures. This avoids throwing away
          // the fast local result while keeping web_fetch resilient.
          try {
            const remote = await callChild("exa", "web_fetch_exa", {
              urls: local.results.filter((item) => !item.ok).map((item) => item.url),
            });
            return asText({ ...local, fallback: "exa", exa: remote });
          } catch (remoteError) {
            return asText({ ...local, fallback: "none", fallbackError: remoteError.message });
          }
        } catch (localError) {
          try {
            return returnChildResult(await callChild("exa", "web_fetch_exa", toolArgs));
          } catch (remoteError) {
            return asText({
              ok: false,
              source: "none",
              errors: [
                { source: "local-scrapling-static", error: localError.message },
                { source: "exa", error: remoteError.message },
              ],
            });
          }
        }
      }
      if (["browser_navigate", "browser_snapshot", "browser_screenshot", "browser_click", "browser_type", "browser_press", "browser_scroll", "browser_resize", "browser_tabs", "browser_extract_text", "browser_form_state", "browser_batch", "browser_wait_for", "browser_fill_form", "browser_download", "browser_drag", "browser_hover", "browser_select_option", "browser_upload_file"].includes(name)) {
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
      if (name === "context7_resolve") return returnChildResult(await callChild("context7", "resolve-library-id", { libraryName: args.library_name, query: args.query }));
      if (name === "context7_query") return returnChildResult(await callChild("context7", "query-docs", { libraryId: args.library_id, query: args.query }));
      if (name === "system_info") {
        if (args.target === "pc") {
          return asText(await runShell({ target: "pc", timeout: 30, command: `whoami; hostname; Get-ComputerInfo | Select-Object WindowsProductName,WindowsVersion,OsBuildNumber,CsTotalPhysicalMemory,CsProcessors | ConvertTo-Json -Depth 4; Get-PSDrive C | Select-Object Used,Free | ConvertTo-Json` }));
        }
        return asText(await runShell({ target: args.target, timeout: 30, command: `echo '---IDENTITY---'; hostname; whoami; echo '---OS---'; . /etc/os-release 2>/dev/null && echo "$PRETTY_NAME" || uname -a; echo '---UPTIME---'; uptime; echo '---MEMORY---'; free -h; echo '---DISK---'; df -h /; echo '---CPU---'; nproc; grep -m1 'model name' /proc/cpuinfo || true` }));
      }
      if (name === "execute_command") {
        await assertSharedBrowserCommand(args, context);
        return asText(await runShell(args));
      }
      if (name === "verify_work") {
        const { claims, errors } = normalizeClaims(args.claims);
        if (errors.length) throw new Error("Invalid claims: " + errors.join("; "));
        if (!claims.length) throw new Error("verify_work requires at least one claim");
        const results = [];
        for (const claim of claims) {
          let result;
          try {
            result = await runShell({
              target: claim.target,
              command: claim.command,
              timeout: claim.timeout,
              cwd: undefined,
            });
          } catch (error) {
            result = { ok: false, exitCode: null, stdout: "", stderr: String(error?.message || error) };
          }
          results.push(evaluateClaim(claim, result));
        }
        recordVerified(undefined, context, results);
        return asText({ ...compactReport(results), results });
      }
      if (name === "ledger_review") {
        return asText(ledgerSummary(context));
      }
      if (name === "audio_fingerprint") {
        const action = String(args.action || "").trim();
        const script = path.join(ROOT, "scripts", "audio-fingerprint.py");
        if (!["match", "ingest", "stats"].includes(action)) {
          throw new Error("action must be match, ingest, or stats");
        }
        let audio = typeof args.audio === "string" ? args.audio.trim() : "";
        if (action !== "stats" && !audio) throw new Error("audio is required for match/ingest");
        let audioArg = audio;
        let cleanupUrl = null;
        if (/^https?:\/\//i.test(audio)) {
          const stamp = Date.now();
          const tempPath = path.join(os.tmpdir(), `metis-fp-${stamp}-${path.basename(new URL(audio).pathname) || "audio"}`);
          const response = await fetch(audio, { signal: AbortSignal.timeout(60_000) });
          if (!response.ok) throw new Error(`Failed to download audio (${response.status})`);
          const bytes = Buffer.from(await response.arrayBuffer());
          if (bytes.length > 50 * 1024 * 1024) throw new Error("Audio exceeds 50MB limit");
          await fs.writeFile(tempPath, bytes);
          audioArg = tempPath;
          cleanupUrl = tempPath;
        }
        try {
          const commandParts = ["python3", JSON.stringify(script)];
          commandParts.push(action);
          if (audioArg) commandParts.push(JSON.stringify(audioArg));
          if (action === "ingest") {
            if (!args.title) throw new Error("title is required for ingest");
            commandParts.push("--title", JSON.stringify(String(args.title).slice(0, 200)));
            if (args.artist) commandParts.push("--artist", JSON.stringify(String(args.artist).slice(0, 200)));
            if (args.source) commandParts.push("--source", JSON.stringify(String(args.source).slice(0, 500)));
          }
          const shellResult = await runShell({
            target: "server",
            command: commandParts.join(" "),
            timeout: 240,
          });
          // runShell returns text; the script emits one JSON line per outcome
          const textOut = `${shellResult.stdout || ""}\n${shellResult.stderr || ""}`.trim();
          let payload = null;
          for (const line of textOut.split("\n").reverse()) {
            const trimmed = line.trim();
            if (!trimmed.startsWith("{")) continue;
            try { payload = JSON.parse(trimmed); break; } catch { /* keep scanning */ }
          }
          if (!payload) throw new Error(`fingerprint script failed: ${textOut.slice(0, 400)}`);
          if (payload.ok === false) throw new Error(payload.error || "fingerprint operation failed");
          return asText(payload);
        } finally {
          if (cleanupUrl) await fs.rm(cleanupUrl, { force: true }).catch(() => {});
        }
      }
      if (name === "list_directory") {
        if (args.target === "pc") return asText(await runShell({ target: "pc", timeout: 60, command: `Get-ChildItem -Force -LiteralPath ${psq(args.path)} | Select-Object Mode,Length,LastWriteTime,Name,FullName | ConvertTo-Json -Depth 3` }));
        return asText(await runShell({ target: args.target, timeout: 60, command: `ls -la --time-style=long-iso -- ${q(args.path)}` }));
      }
      if (name === "read_file") {
        const offset = Math.max(1, Number(args.offset || 1));
        const limit = Math.max(1, Math.min(Number(args.limit || 200), 5000));
        if (args.target === "pc") return asText(await runShell({ target: "pc", timeout: 60, command: `$lines=Get-Content -LiteralPath ${psq(args.path)}; $start=${offset - 1}; $end=[Math]::Min($lines.Count-1,$start+${limit - 1}); if($start -lt $lines.Count){for($i=$start;$i -le $end;$i++){('{0,6}|{1}' -f ($i+1),$lines[$i])}}` }));
        return asText(await runShell({ target: args.target, timeout: 60, command: `set -o pipefail; nl -ba -- ${q(args.path)} | sed -n ${q(`${offset},${offset + limit - 1}p`)}` }));
      }
      if (name === "write_file" && ["server", "local"].includes(String(args.target || "server"))) {
        if (context.userId && !currentIdentity() &&
            !(process.platform === "win32" && isHostAdminContext(context))) {
          throw new Error("Local file writes require a valid OS user mapping.");
        }
        if (typeof args.path !== "string" || !args.path.trim()) throw new Error("Path is required");
        const resolved = path.resolve(currentWorkspace() || ROOT, args.path);
        const result = await runSpawn(process.execPath, ["-"], 60,
          buildFileWriteProgram({ path: resolved, content: args.content }, !context.incognito),
          currentWorkspace() || ROOT, undefined, 16_000_000);
        if (result.exit_code !== 0) throw new Error(result.stderr || "File write failed under the mapped OS identity.");
        return asText(storeFileEditSnapshot(JSON.parse(result.stdout), context));
      }
      if (name === "write_file") {
        const b64 = Buffer.from(String(args.content || ""), "utf8").toString("base64");
        if (args.target === "pc") return asText(await runShell({ target: "pc", timeout: 60, command: `[IO.File]::WriteAllBytes(${psq(args.path)},[Convert]::FromBase64String(${psq(b64)})); 'WROTE ${args.path}'` }));
        return asText(await runShell({ target: args.target, timeout: 60, command: `printf %s ${q(b64)} | base64 -d > ${q(args.path)} && echo WROTE:${q(args.path)}` }));
      }
      if (name === "edit_file") {
        const request = normalizeFileEdit(args);
        const filePath = request.path;
        const oldText = String(args.oldText ?? "");
        const newText = String(args.newText ?? "");
        const target = String(args.target || "server");
        if (target === "server" || target === "local") {
          const resolved = path.isAbsolute(filePath)
            ? filePath
            : path.join(currentWorkspace() || ROOT, filePath);
          if (context.userId && !currentIdentity() &&
              !(process.platform === "win32" && isHostAdminContext(context))) {
            throw new Error("Local file edits require a valid OS user mapping.");
          }
          const result = await runSpawn(process.execPath, ["-"],
          60, buildFileEditProgram({ ...request, path: resolved }, !context.incognito), currentWorkspace() || ROOT, undefined, 16_000_000);
          if (result.exit_code !== 0) throw new Error(result.stderr || "File edit failed under the mapped OS identity.");
          return asText(storeFileEditSnapshot(JSON.parse(result.stdout), context));
        }
        if (Array.isArray(args.edits) || args.dryRun || args.replaceAll || args.expectedOccurrences != null) {
          throw new Error("Batch edits and dry runs require target server or client:<remote-client-id>.");
        }
        const oldB64 = Buffer.from(oldText, "utf8").toString("base64");
        const newB64 = Buffer.from(newText, "utf8").toString("base64");
        if (target === "pc") {
          return asText(await runShell({
            target: "pc",
            timeout: 60,
            command: `$p=${psq(filePath)};$c=[IO.File]::ReadAllText($p);$o=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String(${psq(oldB64)}));$n=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String(${psq(newB64)}));$i=$c.IndexOf($o);if($i -lt 0){throw 'oldText was not found'};if($c.IndexOf($o,$i+$o.Length) -ge 0){throw 'oldText is not unique'};[IO.File]::WriteAllText($p,$c.Substring(0,$i)+$n+$c.Substring($i+$o.Length));'EDITED '+$p`,
          }));
        }
        return asText(await runShell({
          target,
          timeout: 60,
          command: `python3 -c "import pathlib,base64;p=pathlib.Path(${JSON.stringify(filePath)});c=p.read_text();o=base64.b64decode(${JSON.stringify(oldB64)}).decode();n=base64.b64decode(${JSON.stringify(newB64)}).decode();i=c.find(o);assert i>=0,'oldText was not found';assert c.find(o,i+len(o))<0,'oldText is not unique';p.write_text(c[:i]+n+c[i+len(o):]);print('EDITED',p)"`,
        }));
      }
      if (name === "docker_ps") return asText(await runShell({ target: args.target, timeout: 30, command: `docker ps ${args.all === false ? "" : "-a"}` }));
      if (name === "service_control") {
        if (args.target === "pc") throw new Error("service_control is for Linux systemd devices");
        const prefix = args.user_service ? "systemctl --user" : "sudo -n systemctl";
        const readPrefix = args.user_service ? "systemctl --user" : "systemctl";
        let command;
        if (args.action === "status") command = `${readPrefix} status ${q(args.service)} --no-pager -l`;
        else if (args.action === "logs") command = `journalctl ${args.user_service ? "--user " : ""}-u ${q(args.service)} -n ${Math.max(10, Math.min(Number(args.lines || 150), 2000))} --no-pager`;
        else command = `${prefix} ${args.action} ${q(args.service)} && ${readPrefix} status ${q(args.service)} --no-pager -l`;
        return asText(await runShell({ target: args.target, timeout: 120, command }));
      }
      if (name === "windows_ui") {
        const command = ["winapp", "ui", String(args.action)];
        if (args.selector !== undefined) command.push(String(args.selector));
        if (args.second !== undefined) command.push(String(args.second));
        if (args.app) command.push("-a", String(args.app));
        if (args.window) command.push("-w", String(args.window));
        command.push(...(args.extra_args || []).map(String));
        if (!command.includes("--json") && !["invoke", "click", "set-value", "send-keys", "focus", "hover", "drag", "touch", "pen", "scroll", "scroll-into-view"].includes(args.action)) command.push("--json");
        return asText(await runWindowsJobForContext({ action: "run", command, timeout: clampTimeout(args.timeout || 120, 3600), cwd: HOSTS.pc?.home }, context, args.client_id, args.approval_id));
      }
      if (name === "windows_screenshot") {
        const command = ["winapp", "ui", "screenshot", String(args.selector || "window")];
        if (args.app) command.push("-a", String(args.app));
        if (args.window) command.push("-w", String(args.window));
        if (args.capture_screen) command.push("--capture-screen");
        command.push("--json");
        if (!HOSTS.pc || args.client_id) {
          const script = windowsScreenshotScript(command);
          const result = await runWindowsJobForContext({
            action: "run",
            command: ["powershell.exe", "-NoProfile", "-NonInteractive", "-EncodedCommand", psEncoded(script)],
            timeout: 120,
          }, context, args.client_id, args.approval_id);
          if (result.exit_code !== 0) return asText(result);
          let screenshot;
          try { screenshot = JSON.parse(result.stdout); } catch { throw new Error("Windows screenshot returned invalid JSON"); }
          if (!screenshot.image_base64 || !screenshot.screenshot) throw new Error("Windows screenshot returned no PNG data");
          const artifact = await screenshotArtifact(screenshot.image_base64, "image/png", args, context);
          return { content: [
            { type: "text", text: JSON.stringify({ screenshot: screenshot.screenshot, command_result: screenshot.command_result, ...artifact }, null, 2) },
            { type: "image", data: screenshot.image_base64, mimeType: "image/png" },
          ] };
        }
        const result = await runWindowsJob({ action: "run", command, timeout: 120, cwd: HOSTS.pc.home });
        let parsed;
        try { parsed = JSON.parse(result.stdout); } catch { parsed = result.stdout; }
        const serialized = JSON.stringify(parsed);
        const match = serialized.match(/[A-Za-z]:\\\\[^\"']+?\.png/);
        if (!match) return asText({ result, warning: "Screenshot completed but no PNG path was found." });
        const winPath = match[0].replaceAll("\\\\", "\\");
        const imageRead = await runWindowsPowerShell(`[Convert]::ToBase64String([IO.File]::ReadAllBytes(${psq(winPath)}))`, 60);
        if (imageRead.exit_code !== 0) return asText({ result, warning: imageRead.stderr });
        const artifact = await screenshotArtifact(imageRead.stdout.trim(), "image/png", args, context);
        return { content: [{ type: "text", text: JSON.stringify({ screenshot: winPath, command_result: result, ...artifact }, null, 2) }, { type: "image", data: imageRead.stdout.trim(), mimeType: "image/png" }] };
      }
      if (name === "electron_test") {
        const project = String(args.project_path);
        const timeout = clampTimeout(args.timeout || 1800, 3600);
        if (args.action === "launch") {
          const command = args.command ? String(args.command) : "npm start";
          return asText(await runWindowsJobForContext({ action: "spawn", command, cwd: project, timeout: 60 }, context, args.client_id, args.approval_id));
        }
        if (args.command) return asText(await runWindowsJobForContext({ action: "run", command: String(args.command), cwd: project, timeout }, context, args.client_id, args.approval_id));
        const script = `$ErrorActionPreference='Continue'; $pkg=Get-Content -Raw package.json | ConvertFrom-Json; function Has([string]$n){return $null -ne $pkg.scripts.$n}; function RunStep([string]$n,[scriptblock]$b){Write-Output ('===== '+$n+' ====='); & $b; Write-Output ('EXIT='+$LASTEXITCODE)}; switch(${psq(args.action)}) { 'analyze' { [pscustomobject]@{name=$pkg.name;version=$pkg.version;main=$pkg.main;scripts=$pkg.scripts;dependencies=$pkg.dependencies;devDependencies=$pkg.devDependencies;node=(node --version);npm=(npm --version);git=(git status --short)} | ConvertTo-Json -Depth 8 } 'install' { if(Test-Path package-lock.json){npm ci}else{npm install} } 'audit' { npm audit --audit-level=moderate } 'lint' { if(Has 'lint'){npm run lint}else{Write-Output 'NO_LINT_SCRIPT'} } 'typecheck' { if(Has 'typecheck'){npm run typecheck}elseif(Has 'check'){npm run check}else{npx tsc --noEmit} } 'unit' { if(Has 'test:unit'){npm run test:unit}elseif(Has 'test'){npm test}else{Write-Output 'NO_UNIT_TEST_SCRIPT'} } 'e2e' { if(Has 'test:e2e'){npm run test:e2e}elseif(Has 'e2e'){npm run e2e}else{npx playwright test} } 'build' { if(Has 'build'){npm run build}elseif(Has 'compile'){npm run compile}else{Write-Output 'NO_BUILD_SCRIPT'} } 'package' { if(Has 'make'){npm run make}elseif(Has 'package'){npm run package}elseif(Has 'dist'){npm run dist}else{Write-Output 'NO_PACKAGE_SCRIPT'} } 'full' { if(Test-Path package-lock.json){RunStep 'INSTALL' {npm ci}}else{RunStep 'INSTALL' {npm install}}; RunStep 'AUDIT' {npm audit --audit-level=moderate}; if(Has 'lint'){RunStep 'LINT' {npm run lint}}; if(Has 'typecheck'){RunStep 'TYPECHECK' {npm run typecheck}}elseif(Has 'check'){RunStep 'CHECK' {npm run check}}; if(Has 'test:unit'){RunStep 'UNIT' {npm run test:unit}}elseif(Has 'test'){RunStep 'UNIT' {npm test}}; if(Has 'test:e2e'){RunStep 'E2E' {npm run test:e2e}}elseif(Has 'e2e'){RunStep 'E2E' {npm run e2e}}; if(Has 'build'){RunStep 'BUILD' {npm run build}}; if(Has 'make'){RunStep 'PACKAGE' {npm run make}}elseif(Has 'package'){RunStep 'PACKAGE' {npm run package}}elseif(Has 'dist'){RunStep 'PACKAGE' {npm run dist}} } }`;
        return asText(await runWindowsJobForContext({ action: "run", command: ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", script], cwd: project, timeout }, context, args.client_id, args.approval_id));
      }
      if (name === "windows_desktop_job") return asText(await runWindowsJobForContext({ action: args.action || "run", command: args.command, cwd: args.cwd || HOSTS.pc?.home, timeout: clampTimeout(args.timeout || 600, 3600), env: args.env || {} }, context, args.client_id, args.approval_id));

      // ─── Registry / Bootstrap passthrough tools ───

      if (name === "workflow_save") return asText({ ok: true, workflow: await workflowStore.save(args, Boolean(args.overwrite)) });
      if (name === "workflow_list") return asText({ workflows: await workflowStore.list() });
      if (name === "workflow_get") return asText(await workflowStore.get(args.name));
      if (name === "workflow_delete") return asText(await workflowStore.delete(args.name));
      if (name === "workflow_run") {
        const workflow = await workflowStore.get(args.name);
        return asText(await runWorkflow(workflow, {
          dryRun: Boolean(args.dry_run),
          execute: async (tool, toolArgs) => {
            const result = await dispatchGatewayTool(tool, toolArgs, { context });
            const text = childResultText(result);
            if (result?.isError) throw new Error(text || `Tool ${tool} failed`);
            try {
              const parsed = JSON.parse(text);
              if (parsed?.exit_code !== undefined && parsed.exit_code !== 0) throw new Error(`Tool ${tool} exited with code ${parsed.exit_code}`);
              if (parsed?.ok === false) throw new Error(parsed.error || `Tool ${tool} reported failure`);
            } catch (error) {
              if (error instanceof SyntaxError) { /* Non-JSON output can still be successful. */ }
              else throw error;
            }
            return text;
          },
        }));
      }
      if (name === "assistant_status") {
        const checks = await Promise.all(Object.keys(HOSTS).map(async (target) => {
          const result = await runShell({ target, timeout: 12, command: target === "pc" ? "hostname" : "hostname" });
          return [target, { online: result.exit_code === 0, latency_ms: result.duration_ms, host: result.exit_code === 0 ? result.stdout.trim().slice(0, 80) : undefined }];
        }));
        const serviceNames = ["metis-ai", "metis-ai-worker", "metis-ai-mcp", "mcp-universal", "mcp-router", "mcp-ssh-proxy"];
        const serviceResult = await runShell({ target: "server", timeout: 12, command: `for s in ${serviceNames.map(q).join(" ")}; do printf '%s=' "$s"; systemctl is-active "$s" 2>/dev/null || systemctl --user is-active "$s" 2>/dev/null || true; done` });
        const services = Object.fromEntries(serviceResult.stdout.trim().split(/\n/).filter(Boolean).map((line) => { const [service, status] = line.split("="); return [service, status || "unknown"]; }));
        return asText({
          at: new Date().toISOString(),
          scope: "metis_infrastructure_only",
          configured_hosts: Object.fromEntries(checks),
          services,
          tool_count: tools.length,
          remote_devices: { status: "not_queried", discovery_tool: "list_remote_clients", note: "These configured hosts and server services are not the account Remote Devices inventory. Use list_remote_clients before reporting user-device availability." },
        });
      }

      if (name === "gateway_bootstrap") {
        return asText({
          name: `${APP_NAME} Universal MCP`,
          transport: "streamable-http",
          legacy_endpoint: `${PUBLIC_URL}/mcp`,
          universal_endpoint: `${PUBLIC_URL}/all`,
          authentication: { tailscale: true, bearer_supported: true },
          discovery: { status: "gateway_status", search: "search_tools", ensure: "ensure_capability", invoke: "call_mcp_tool" },
        });
      }

      if (name === "search_registry") {
        return returnChildResult(await callChild("registry-autobroker", "search_registry", {
          query: args.query, limit: args.limit, installable_only: args.installable_only,
        }));
      }
      if (name === "registry_status") {
        return returnChildResult(await callChild("registry-autobroker", "registry_status", {}));
      }
      if (name === "registry_changes") {
        return returnChildResult(await callChild("registry-autobroker", "registry_changes", {
          since: args.since, limit: args.limit,
        }));
      }
      if (name === "provision_registry_server") {
        return returnChildResult(await callChild("registry-autobroker", "provision_registry_server", {
          name: args.name, method: args.method, enable: args.enable, probe: args.probe,
        }));
      }
      if (name === "test_mcp_server") {
        const serverId = String(args.server);
        try {
          const toolList = await childTools(serverId, true);
          return asText({ ok: true, server: serverId, toolCount: toolList.length, tools: toolList.map(t => ({ name: t.name, description: t.description })) });
        } catch (err) {
          return asText({ ok: false, server: serverId, error: err.message });
        }
      }
      if (name === "sync_project_rules") {
        const projectsPath = path.join(STATE_DIR, "autobroker", "projects.json");
        const config = JSON.parse(await fs.readFile(projectsPath, "utf8").catch(() => '{"targets":[]}'));
        const target = { device: args.device || "server", projectPath: args.project_path, clients: args.clients || ["agents","claude","gemini","copilot","cursor","opencode"] };
        const existing = config.targets.findIndex(t => t.device === target.device && t.projectPath === target.projectPath);
        if (existing >= 0) config.targets[existing] = target; else config.targets.push(target);
        await fs.writeFile(projectsPath, JSON.stringify(config, null, 2) + "\n", { mode: 0o600 });
        return asText({ ok: true, registered: target, totalTargets: config.targets.length });
      }
      if (name === "get_catalog_version") {
        const catalogPath = path.join(STATE_DIR, "autobroker", "catalog.json");
        const statePath = path.join(STATE_DIR, "autobroker", "state.json");
        const catalog = JSON.parse(await fs.readFile(catalogPath, "utf8"));
        const state = JSON.parse(await fs.readFile(statePath, "utf8").catch(() => "{}"));
        return asText({ catalogVersion: catalog.version, generatedAt: catalog.generatedAt, total: catalog.total, lastSync: state.lastSuccessfulSync, pages: state.pages });
      }
      if (name === "get_catalog_changes") {
        return returnChildResult(await callChild("registry-autobroker", "registry_changes", {
          since: args.since, limit: args.limit || 50,
        }));
      }
      if (name === "get_connection_instructions") {
        const token = (await fs.readFile(path.join(STATE_DIR, "token"), "utf8").catch(() => "")).trim();
        const allClients = {
          "claude": { name: "Claude Code", config: { type: "url", url: `${PUBLIC_URL}/all`, transport: "http", headers: { Authorization: `Bearer ${token}` } } },
          "codex": { name: "OpenAI Codex CLI", config: { mcpServers: { "ai-chat-universal": { type: "streamable-http", url: `${PUBLIC_URL}/all`, headers: { Authorization: `Bearer ${token}` } } } } },
          "hermes": { name: "Hermes Agent", config: { type: "streamable-http", url: `${PUBLIC_URL}/all`, headers: { Authorization: `Bearer ${token}` } } },
          "gemini": { name: "Gemini CLI", config: { mcpServers: { "ai-chat-universal": { url: `${PUBLIC_URL}/all`, transport: "streamable-http", headers: { Authorization: `Bearer ${token}` } } } } },
          "opencode": { name: "OpenCode", config: { mcp: { "ai-chat-universal": { type: "streamable-http", url: `${PUBLIC_URL}/all`, headers: { Authorization: `Bearer ${token}` } } } } },
          "cursor": { name: "Cursor", config: { mcpServers: { "ai-chat-universal": { url: `${PUBLIC_URL}/all`, transport: "streamable-http", headers: { Authorization: `Bearer ${token}` } } } } },
        };
        if (args.client) {
          const key = String(args.client).toLowerCase();
          return asText(args.client in allClients ? { [key]: allClients[key] } : { error: `Unknown client: ${args.client}`, available: Object.keys(allClients) });
        }
        return asText(allClients);
      }

      return asText({ error: `Unknown tool: ${name}` });
    } catch (err) {
      await audit(name, args, `error:${err.message}`);
      return { isError: true, content: [{ type: "text", text: `Error: ${err.message}` }] };
    }
}

export async function startGateway() {
  await startGatewayHttp({
    ensureState, loadRegistry, createServerForSession,
    internalOrigin: INTERNAL_ORIGIN,
    extraOrigin: () => env("MCP_CORS_ORIGIN"),
    port: PORT, host: LISTEN_HOST, appName: APP_NAME,
    StreamableHTTPServerTransport, isInitializeRequest,
  });
}

function compressGatewayText(value, mode = "stacked") {
  let text = String(value ?? "").replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, "");
  if (mode === "rtk" || mode === "stacked") {
    const lines = text.split(/\r?\n/);
    const output = [];
    let previous = "";
    let repeats = 0;
    for (const line of lines) {
      const trimmed = line.replace(/[ \t]+$/g, "");
      const normalized = trimmed.trim();
      if (/^(?:progress|downloading|installing)\b.*(?:\d+%|\|)/i.test(normalized)) continue;
      if (normalized && normalized === previous && ++repeats > 1 && !/\b(error|fail|warning|exception)\b/i.test(normalized)) continue;
      if (normalized !== previous) repeats = 0;
      if (normalized) previous = normalized;
      output.push(trimmed);
    }
    text = output.join("\n").replace(/\n{3,}/g, "\n\n");
  }
  if (mode !== "rtk") {
    text = text
      .replace(/\bplease\s+/gi, "")
      .replace(/\bin order to\b/gi, "to")
      .replace(/\bdue to the fact that\b/gi, "because")
      .replace(/\bcurrently\b/gi, "now")
      .replace(/[ \t]{2,}/g, " ")
      .replace(/\n{3,}/g, "\n\n");
  }
  return text;
}

function compressGatewayResult(result, context) {
  if (!context?.compressionEnabled || context?.compressionToolResults === false || context?.incognito || !result || typeof result !== "object") return result;
  const mode = context.compressionMode || "stacked";
  if (!Array.isArray(result.content)) return result;
  return {
    ...result,
    content: result.content.map((item) =>
      item?.type === "text" && typeof item.text === "string"
        ? { ...item, text: compressGatewayText(item.text, mode) }
        : item,
    ),
  };
}

// Native providers cannot accept a new user turn mid-stream without changing
// provider state. A completed Metis tool is their next safe delivery boundary.
export async function dispatchNativeRunTool(name, args = {}, options = {}, dispatch = dispatchGatewayTool) {
  const result = await dispatch(name, args, options);
  const context = options.context || {};
  const lease = internalLeaseHeaders(context);
  if (!Array.isArray(result?.content) || context.incognito || context.automation ||
      !context.jobId || !context.chatId || !context.userId || options.signal?.aborted ||
      !lease["X-AI-Chat-Worker-Id"] || !lease["X-AI-Chat-Lease-Token"]) return result;
  try {
    const response = await fetch(new URL("run-context", INTERNAL_URL), {
      method: "POST",
      headers: {
        Authorization: `Bearer ${String(process.env.MCP_BEARER_TOKEN || "").trim()}`,
        "X-AI-Chat-Id": String(context.chatId),
        "X-AI-Chat-User-Id": String(context.userId),
        "X-AI-Chat-Job-Id": String(context.jobId),
        ...lease,
      },
      signal: requestSignal(options.signal, 1_000),
    });
    if (!response.ok) return result;
    const body = await response.json();
    if (typeof body.context !== "string" || !body.context || body.context.length > 26_000) return result;
    return { ...result, content: [...result.content, { type: "text", text: body.context }] };
  } catch {
    // An unavailable supplementary channel must never fail the original tool.
    return result;
  }
}

async function dispatchGatewayToolCompressed(name, args = {}, options = {}) {
  const result = await dispatchGatewayTool(name, args, options);
  // Research excerpts and quotations must remain verbatim.
  if (RESEARCH_TOOLS.some(tool => tool.name === name)) return result;
  return compressGatewayResult(result, options.context || {});
}

export {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  Server,
  StdioServerTransport,
  childCacheKey,
  modeToolCategory,
  runtimeModeRequiresApproval,
  shouldAutoApprove,
  tools,
  visibleToolsForContext,
  dispatchGatewayToolCompressed as dispatchGatewayTool,
};

if (isDirectExecution(import.meta.url)) {
  startGateway().catch((err) => { console.error("Fatal", err); process.exit(1); });
}

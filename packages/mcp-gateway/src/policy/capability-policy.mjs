import { ISSUE_ACTIONS } from "../tools/notebooks/issue-tools.mjs";
import { CALENDAR_ACTIONS } from "../tools/calendar/calendar-tools.mjs";
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { currentWorkspace } from "../dispatch/execution-context.mjs";
import { ROOT, OWNER_SCOPED_MCP_TOOLS, PRIVILEGED_TOOLS } from "../dispatch/runtime-config.mjs";
import { toolPolicyKey, modeToolCategory } from "./tool-categories.mjs";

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

export function childCacheKey(serverId, context = {}) {
  return `${String(context.userId || "anonymous")}:${serverId}`;
}

export function childMcpAllows(serverId, toolName, context = {}) {
  const manifest = readCapabilityManifest(context);
  if (!manifest) return true;
  const grants = manifest.childMcpGrants[serverId] || manifest.childMcpGrants["*"];
  return Array.isArray(grants) &&
    (toolName === "*" ? grants.length > 0 : grants.includes("*") || grants.includes(toolName));
}

export function assertChildMcpGrant(serverId, toolName, context = {}) {
  if (!childMcpAllows(serverId, toolName, context)) {
    throw new Error(`Child MCP capability ${serverId}/${toolName} is not granted by the run capability manifest.`);
  }
}

export function capabilityAllowsTool(name, context = {}) {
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

export function assertModePolicy(name, context = {}) {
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

export async function assertSharedBrowserCommand(args = {}, context = {}) {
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

export function assertToolPolicy(name, context = {}, args = {}) {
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

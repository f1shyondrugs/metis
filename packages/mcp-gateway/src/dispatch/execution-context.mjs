import { saveScreenshot } from "../tools/devices/screenshot-artifacts.mjs";
import { AsyncLocalStorage } from "node:async_hooks";
import fs from "node:fs/promises";
import path from "node:path";
import { usesMappedLinuxFileAccess } from "../../../../shared/contracts/os-file-access.mjs";
import { INTERNAL_FILE_URL, internalLeaseHeaders, HOSTS, MAX_OUTPUT_BYTES, INTERNAL_WORKSPACE_URL } from "./runtime-config.mjs";

export const executionContext = new AsyncLocalStorage();

export function isInsideWorkspace(root, candidate) {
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

export function resolveExecutionIdentity(context = {}) {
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

export function currentExecution() {
  return executionContext.getStore() || { identity: resolveExecutionIdentity(), context: {} };
}

export function currentIdentity() {
  const execution = executionContext.getStore();
  return execution ? execution.identity : resolveExecutionIdentity();
}

export function currentWorkspace() {
  return currentIdentity()?.workspace || process.env.MCP_AGENT_CWD?.trim() || "";
}

// Make an ambiguous root destination explicit without changing the configured
// workspace, Linux file permissions, or existing tool approvals.
export async function assertExplicitRootOutput(name, args, context) {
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

export async function provideFile(args, context) {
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

export async function screenshotArtifact(data, mimeType, args, context) {
  return saveScreenshot({ data, mimeType, workspace: currentWorkspace(), chatId: context.chatId, share: args.share === true, provideFile: (file) => provideFile(file, context) });
}

export function isHostAdminContext(context = {}) {
  return context.userId ? context.isHostAdmin === true
    : context.isHostAdmin === true || process.env.MCP_IS_HOST_ADMIN === "1";
}

export function q(value) {
  return "'" + String(value).replaceAll("'", "'\\''") + "'";
}

export function psq(value) {
  return "'" + String(value).replaceAll("'", "''") + "'";
}

export function psEncoded(script) {
  return Buffer.from(String(script), "utf16le").toString("base64");
}

export function clampTimeout(value, max = 3600) {
  const n = Number(value || 60);
  return Math.max(1, Math.min(Number.isFinite(n) ? n : 60, max));
}

export function targetInfo(target = "server") {
  const t = HOSTS[target || "server"];
  if (!t) throw new Error(`Unknown target ${target}. Use server, laptop, or pc.`);
  return t;
}

function cleanOutput(text) {
  const s = String(text ?? "");
  if (Buffer.byteLength(s, "utf8") <= MAX_OUTPUT_BYTES) return s;
  return s.slice(0, MAX_OUTPUT_BYTES) + "\n...[truncated]";
}

export async function readInternalJson(response, label) {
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
export async function writeWorkspace(body, context = {}) {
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

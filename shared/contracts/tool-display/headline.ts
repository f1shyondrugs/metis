// Tool call headlines: argument extraction, wait headlines and remote host labels.
import { isMcpWrapperName } from "@/shared/contracts/tool-kind";
import { asRecordOrUndefined as asRecord } from "@/shared/utils/record";
import { unwrapToolRecord } from "./payload";
import { SHELL_TOOL_NAMES, resolveToolAction } from "./action";
import type { ToolActionIcon } from "./action";

export function looksLikeStructuredPayload(value: string): boolean {
  const trimmed = value.trim();
  return trimmed.startsWith("{") || trimmed.startsWith("[");
}

export function compactToolPreview(value?: string, max = 88): string | undefined {
  if (!value) return undefined;
  const normalized = value.replace(/\s+/g, " ").trim();
  if (!normalized || looksLikeStructuredPayload(normalized)) return undefined;
  return normalized.length > max ? `${normalized.slice(0, max - 1)}…` : normalized;
}

const LOCAL_TARGETS = new Set(["server", "local", "laptop"]);

const PATH_TOOL_NAMES = new Set([
  "read_file",
  "write_file",
  "edit_file",
  "delete_file",
  "list_directory",
  "read",
  "edit",
  "write",
  "grep",
]);

function parseJsonObject(raw?: string): Record<string, unknown> | undefined {
  if (!raw) return undefined;
  try {
    return asRecord(JSON.parse(raw));
  } catch {
    return undefined;
  }
}

function stringField(record: Record<string, unknown> | undefined, key: string): string | undefined {
  const value = record?.[key];
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed || undefined;
}

function numberField(record: Record<string, unknown> | undefined, key: string): number | undefined {
  const value = record?.[key];
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function looksLikeShellCommand(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed || looksLikeStructuredPayload(trimmed)) return false;
  return /\s/.test(trimmed) || /^[A-Za-z0-9_./\\:-]+$/.test(trimmed);
}

function parseNestedArgs(value: unknown): Record<string, unknown> | undefined {
  if (typeof value === "string") return parseJsonObject(value);
  return asRecord(value);
}

function unwrapToolPayload(name: string, payload: Record<string, unknown> | undefined) {
  const nestedTool = stringField(payload, "tool") || stringField(payload, "toolName");
  const nested = parseNestedArgs(payload?.arguments) || parseNestedArgs(payload?.args);
  const isWrapper = name === "call_mcp_tool" || Boolean(nested && nestedTool);
  if (isWrapper && nested) {
    return {
      toolName: nestedTool || name,
      args: { ...payload, ...nested },
    };
  }
  return { toolName: name, args: payload ?? {} };
}

function extractCommand(args: Record<string, unknown>, fallback?: string): string | undefined {
  const command = stringField(args, "command") || stringField(args, "cmd") || stringField(args, "script");
  if (command) return command.replace(/\s+/g, " ").trim();
  const data = stringField(args, "data");
  if (data && looksLikeShellCommand(data)) return data.replace(/\s+/g, " ").trim();
  if (fallback && !looksLikeStructuredPayload(fallback) && looksLikeShellCommand(fallback)) {
    return fallback.replace(/\s+/g, " ").trim();
  }
  return undefined;
}

function extractPath(args: Record<string, unknown>, fallback?: string): string | undefined {
  return fallback?.trim()
    || stringField(args, "path")
    || stringField(args, "file")
    || stringField(args, "filePath")
    || stringField(args, "filename")
    || stringField(args, "root");
}

function clientIdFromTarget(target?: string): string | undefined {
  if (!target?.startsWith("client:")) return undefined;
  const id = target.slice("client:".length).trim();
  return id || undefined;
}

function isRemoteTool(toolName: string, args: Record<string, unknown>): boolean {
  const target = stringField(args, "target");
  const clientId = stringField(args, "client_id") || stringField(args, "clientId") || clientIdFromTarget(target);
  if (target?.startsWith("client:")) return true;
  if (clientId) return true;
  if (toolName === "remote_client_terminal") return true;
  if (target && (toolName === "execute_command" || SHELL_TOOL_NAMES.has(toolName))) {
    return !LOCAL_TARGETS.has(target.toLowerCase());
  }
  return false;
}

function shortClientId(id: string): string {
  return id.length > 12 ? id.slice(0, 8) : id;
}

function resolveHostname(
  args: Record<string, unknown>,
  hostnames?: Record<string, string>,
): string | undefined {
  const payloadHostname = stringField(args, "hostname");
  if (payloadHostname) return payloadHostname;
  const target = stringField(args, "target");
  const fromClientId = stringField(args, "client_id") || stringField(args, "clientId");
  const fromTarget = clientIdFromTarget(target);
  if (fromClientId && hostnames?.[fromClientId]) return hostnames[fromClientId];
  if (fromTarget && hostnames?.[fromTarget]) return hostnames[fromTarget];
  const clientName = stringField(args, "client")
    || stringField(args, "client_name")
    || stringField(args, "clientName");
  if (clientName) return clientName;
  if (fromClientId) return shortClientId(fromClientId);
  if (fromTarget) return shortClientId(fromTarget);
  if (target && !LOCAL_TARGETS.has(target.toLowerCase())) {
    return hostnames?.[target] || target;
  }
  return undefined;
}

function humanToolName(name: string): string {
  if (name === "call_mcp_tool") return "tool";
  return name.replaceAll("_", " ");
}

function basenamePath(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, "");
  const parts = trimmed.split(/[\\/]/).filter(Boolean);
  return parts.at(-1) || trimmed;
}

function extractLineRange(args: Record<string, unknown>): string | undefined {
  const start = numberField(args, "offset")
    ?? numberField(args, "startLine")
    ?? numberField(args, "start_line")
    ?? numberField(args, "line");
  const limit = numberField(args, "limit");
  const end = numberField(args, "endLine")
    ?? numberField(args, "end_line")
    ?? (start != null && limit != null ? start + Math.max(limit, 1) - 1 : undefined);
  if (start == null) return undefined;
  if (end != null && end !== start) return `L${start}-${end}`;
  return `L${start}`;
}

function extractSearchPattern(args: Record<string, unknown>): string | undefined {
  return stringField(args, "pattern")
    || stringField(args, "query")
    || stringField(args, "search_term")
    || stringField(args, "glob_pattern")
    || stringField(args, "regex")
    || stringField(args, "symbol");
}

// Only promote explicit fields from core wait tools, not arbitrary
// status messages, browser DOM text, selector strings, or child MCP output.
function waitHeadline(name: string, payload: Record<string, unknown> | undefined, result?: string) {
  const tool = name.replace(/^mcp__metis_ai__/, "");
  const nestedTool = stringField(payload, "tool") || stringField(payload, "toolName") || stringField(payload, "tool_name");
  const nested = parseNestedArgs(payload?.arguments) || parseNestedArgs(payload?.args);
  const server = stringField(payload, "server");
  const routedName = nested && nestedTool?.replace(/^mcp__metis_ai__/, "");
  const routed = routedName && (routedName === tool || isMcpWrapperName(tool));
  if (routed && server && server !== "metis_ai") return undefined;
  const identity = routed ? routedName : tool;
  const args = routed ? nested : payload;

  if (identity === "browser_wait_for") {
    const condition = stringField(args, "selector") ? "Visible element"
      : stringField(args, "text") ? (args?.exact === true ? "Exact visible text" : "Visible text")
        : undefined;
    const timeout = args?.timeout_ms;
    const preview = [condition, typeof timeout === "number" && Number.isInteger(timeout) && timeout >= 250 && timeout <= 30_000
      ? `Timeout: ${timeout / 1000}s` : undefined].filter(Boolean).join(" · ");
    return { title: "Browser wait", preview: preview || undefined };
  }
  if (identity === "wait_for") {
    const event = args?.event;
    const condition = event === "subagent.terminal" ? "Subagent completion"
      : event === "browser.download.completed" ? "Browser download" : undefined;
    const response = unwrapToolRecord(result);
    const outcome = condition && response && response.event === event && response.isError !== true ? response.outcome : undefined;
    const status = outcome === "matched" ? "Event observed" : outcome === "timed_out" ? "Timed out"
      : outcome === "cancelled" ? "Cancelled" : outcome === "not_found" ? "Not available" : undefined;
    const timeout = args?.timeoutMs;
    const limit = typeof timeout === "number" && Number.isInteger(timeout) && timeout >= 1 && timeout <= 30_000
      ? `Timeout: ${timeout / 1000}s` : undefined;
    const preview = [condition, status ?? limit].filter(Boolean).join(" · ");
    return { title: "Event wait", preview: preview || undefined };
  }
  if (identity !== "wait") return undefined;

  const reason = stringField(args, "reason");
  // An activity summary is not a raw-data surface. Omit suspicious, oversized
  // or control-bearing reasons rather than clipping potentially sensitive data.
  const safeReason = reason && reason.length <= 500 &&
    !/[<>\p{Cf}\p{Cc}]/u.test(reason) &&
    !/https?:\/\/|\b(?:bearer|password|secret|token|credential|cookie|api[_ -]?key)\b|\b(?:sk-|gh[pousr]_|xox[baprs]-|AKIA[A-Z0-9]{16})|[A-Za-z0-9+/_=-]{32,}/i.test(reason)
    ? compactToolPreview(reason, 82)
    : undefined;
  const response = unwrapToolRecord(result);
  const until = response?.isError !== true && typeof response?.waitedMs === "number" && response.waitedMs > 0
    ? stringField(response, "waitingUntil") : undefined;
  const deadline = until && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(until) &&
    Number.isFinite(Date.parse(until)) && new Date(until).toISOString() === until
    ? `Deadline: ${until.slice(0, -1).replace("T", " ").replace(/\.000$/, "")} UTC` : undefined;
  const duration = args?.durationMs;
  const preset = args?.duration;
  const requested = typeof duration === "number" && Number.isInteger(duration) && duration > 0
    ? `${duration / 1000}s`
    : preset === "10s" || preset === "60s" || preset === "5m" ? preset : undefined;
  const preview = [safeReason, deadline ?? (requested ? `Requested: ${requested}` : undefined)].filter(Boolean).join(" · ");
  return { title: "Wait", preview: preview || undefined };
}

export function toolCallHeadline(input: {
  name: string;
  kind?: string;
  input?: string;
  detail?: string;
  path?: string;
  hostnames?: Record<string, string>;
  result?: string;
}): { title: string; preview?: string; remote?: boolean; icon: ToolActionIcon; verb: string; wait?: boolean } {
  const request = parseJsonObject(input.input);
  const wait = waitHeadline(input.name, request, input.result);
  if (wait) {
    const { icon, verb } = resolveToolAction(input.name, input.kind);
    return { ...wait, icon, verb, wait: true };
  }
  const payload = request || parseJsonObject(input.detail);
  const unwrapped = unwrapToolPayload(input.name, payload);
  const args = unwrapped.args;
  const toolName = unwrapped.toolName === "call_mcp_tool" ? input.name : unwrapped.toolName;
  const action = resolveToolAction(toolName, input.kind);
  const command = extractCommand(args, input.kind === "shell" ? input.input : undefined);
  const filePath = extractPath(args, input.path);
  const remote = isRemoteTool(toolName, args);
  const hostname = remote ? resolveHostname(args, input.hostnames) : undefined;
  const pattern = extractSearchPattern(args);
  const lineRange = extractLineRange(args);
  const fallbackName = humanToolName(toolName === "call_mcp_tool" ? input.name : toolName);
  const shortPath = filePath ? basenamePath(filePath) : undefined;

  let core: string;
  if (input.kind === "todo") {
    core = "Updated tasks";
  } else if (action.category === "shell") {
    core = command ? `${action.verb} ${command}` : action.verb;
  } else if (action.verb === "Grepped") {
    core = pattern ? `${action.verb} ${pattern}` : action.verb;
  } else if (action.verb === "Searched" && /(search_tools|get_mcp_tools|list_mcp)/i.test(toolName)) {
    core = "Searched MCP tools";
  } else if (/(?:^|__|[.:])file_search$/.test(toolName)) {
    core = pattern ? `Searched files ${pattern}` : "Searched files";
  } else if (action.verb === "Explored") {
    core = shortPath || pattern ? `${action.verb} ${shortPath || pattern}` : action.verb;
  } else if (action.category === "file" || action.category === "edit") {
    const target = shortPath || fallbackName;
    core = `${action.verb} ${target}${lineRange ? ` ${lineRange}` : ""}`;
  } else if (command || filePath) {
    core = `${action.verb} ${command || shortPath || filePath}`;
  } else if (pattern) {
    core = `${action.verb} ${pattern}`;
  } else {
    core = fallbackName === "tool" ? `${action.verb} tool` : fallbackName;
  }

  const title = remote && hostname ? `${hostname}: ${core}` : core;
  const previewSource = [
    action.category === "search" ? filePath : undefined,
    action.verb === "Searched" ? pattern : undefined,
    stringField(args, "description"),
    input.detail,
  ].find((value) => {
    if (!value) return false;
    if (value === command || value === core || value === shortPath || (value === filePath && action.category !== "search")) return false;
    if (pattern && value === pattern && core.includes(pattern)) return false;
    return true;
  });
  const preview = compactToolPreview(previewSource);
  return {
    title,
    icon: action.icon,
    verb: action.verb,
    ...(preview && preview !== title && preview !== core ? { preview } : {}),
    ...(remote ? { remote: true } : {}),
  };
}

export function remoteClientHostnameMap(
  clients: Array<{ id: string; hostname?: string; name?: string; os?: string }>,
): Record<string, string> {
  const map: Record<string, string> = {};
  for (const client of clients) {
    const host = client.hostname?.trim() || client.name?.trim();
    if (!host) continue;
    map[client.id] = host;
    const os = (client.os || "").toLowerCase();
    if (os.includes("win") || os.includes("pc")) map.pc ??= host;
  }
  return map;
}

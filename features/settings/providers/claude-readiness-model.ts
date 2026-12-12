// Pure client-side model for the "Claude Code diagnostics" panel. It validates the JSON returned by
// GET /api/providers/claude-readiness (never trust the wire shape) and derives what the panel renders.

export type ReadinessCheck = { id: string; ok: boolean; detail: string; hint?: string; advisory?: boolean };
export type ReadinessReport = { generatedAt: string; mode: "prepared" | "external" | "unsupported" | "explicit"; ready: boolean; checks: ReadinessCheck[] };

export type ReadinessLoad =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "hidden" } // not signed in or not a host administrator: the panel is not offered at all
  | { kind: "error"; message: string }
  | { kind: "ready"; report: ReadinessReport };

const MAX_CHECKS = 64;
const MAX_TEXT = 600;

function text(value: unknown, max = MAX_TEXT) {
  return typeof value === "string" ? value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").slice(0, max) : "";
}

export function parseReadinessReport(raw: unknown): ReadinessReport | null {
  if (!raw || typeof raw !== "object") return null;
  const source = raw as Record<string, unknown>;
  if (source.mode !== "prepared" && source.mode !== "external" && source.mode !== "unsupported" && source.mode !== "explicit") return null;
  if (!Array.isArray(source.checks) || source.checks.length > MAX_CHECKS) return null;
  const checks: ReadinessCheck[] = [];
  for (const item of source.checks) {
    if (!item || typeof item !== "object") return null;
    const entry = item as Record<string, unknown>;
    const id = text(entry.id, 60);
    if (!/^[a-z][a-z0-9-]*$/.test(id) || typeof entry.ok !== "boolean") return null;
    const hint = text(entry.hint);
    checks.push({
      id, ok: entry.ok, detail: text(entry.detail),
      ...(hint && !entry.ok ? { hint } : {}),
      ...(entry.advisory === true ? { advisory: true } : {}),
    });
  }
  return { generatedAt: text(source.generatedAt, 40), mode: source.mode, ready: source.ready === true, checks };
}

export const failedChecks = (report: ReadinessReport) => report.checks.filter(check => !check.ok && !check.advisory);
export const advisoryChecks = (report: ReadinessReport) => report.checks.filter(check => !check.ok && check.advisory);

export function readinessSummary(report: ReadinessReport) {
  const failed = failedChecks(report).length;
  const advisory = advisoryChecks(report).length;
  const passed = report.checks.filter(check => check.ok).length;
  if (failed) return `${failed} check${failed === 1 ? "" : "s"} failed, ${passed} passed.`;
  if (advisory) return `Ready. ${advisory} advisory note${advisory === 1 ? "" : "s"}, ${passed} check${passed === 1 ? "" : "s"} passed.`;
  return `Ready. All ${passed} checks passed.`;
}

// Hints quote copyable operator commands in backticks. Split a hint into plain text and command segments.
export type HintPart = { kind: "text" | "command"; value: string };
export function hintParts(hint: string): HintPart[] {
  const parts: HintPart[] = [];
  const pattern = /`([^`\r\n]{1,300})`/g;
  let last = 0;
  for (let match = pattern.exec(hint); match; match = pattern.exec(hint)) {
    if (match.index > last) parts.push({ kind: "text", value: hint.slice(last, match.index) });
    parts.push({ kind: "command", value: match[1] });
    last = match.index + match[0].length;
  }
  if (last < hint.length) parts.push({ kind: "text", value: hint.slice(last) });
  return parts;
}

export const hintCommands = (hint?: string) => (hint ? hintParts(hint).filter(part => part.kind === "command").map(part => part.value) : []);

// The first failing check is the actionable one; the connect/sign-in message points to it by id.
export function firstFailedCheck(report: ReadinessReport) {
  return failedChecks(report)[0] ?? null;
}

// HTTP status → panel state. 401/403 hide the panel (non-admins must not see a broken control).
export async function loadReadiness(request: typeof fetch, signal?: AbortSignal): Promise<ReadinessLoad> {
  try {
    const res = await request("/api/providers/claude-readiness", { cache: "no-store", signal });
    if (res.status === 401 || res.status === 403) return { kind: "hidden" };
    const body = await res.json().catch(() => null) as unknown;
    if (!res.ok) {
      const message = body && typeof body === "object" ? text((body as Record<string, unknown>).error, 200) : "";
      return { kind: "error", message: message || `The diagnostic request failed (HTTP ${res.status}).` };
    }
    const report = parseReadinessReport(body);
    return report ? { kind: "ready", report } : { kind: "error", message: "The server returned an unexpected diagnostic response." };
  } catch {
    if (signal?.aborted) return { kind: "idle" };
    return { kind: "error", message: "The diagnostic request could not reach the server." };
  }
}

// Text for the saved-connection status line. Host admins get a pointer to the panel; everyone else
// gets the same plain sentence as before (no host paths or kernel details leave the admin-only route).
export const CLAUDE_STATUS_FALLBACK = "Could not verify Claude sign-in and load its model list. Check sign-in or refresh models to retry.";
export const CLAUDE_STATUS_ADMIN_POINTER = " Open “Diagnostics” below to see which server check failed.";
export const claudeStatusMessage = (hasDiagnostics: boolean) => CLAUDE_STATUS_FALLBACK + (hasDiagnostics ? CLAUDE_STATUS_ADMIN_POINTER : "");

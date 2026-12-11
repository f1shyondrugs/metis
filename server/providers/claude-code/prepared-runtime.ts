import { spawn } from "node:child_process";
import { verifyTrustedMcpSession } from "@/packages/mcp-gateway/src/policy/session-token.mjs";
import { config } from "@/server/runtime/config";
import type { Writable } from "node:stream";
import { sanitizeDiagnostic } from "./diagnostic-text";

export function assertPreparedGateway(servers: Record<string, { type: string; headers?: Record<string, string> }>, owner: string) {
  const gateway = servers.gateway;
  const authorization = gateway?.headers?.Authorization;
  if (!owner || Object.keys(servers).length !== 1 || gateway?.type !== "http" || !authorization?.startsWith("Bearer ") ||
      verifyTrustedMcpSession(authorization.slice(7), config.mcpBearerToken)?.userId !== owner) {
    throw Error("Prepared Claude requires only the account's signed HTTP gateway");
  }
}

export function preparedClaudeSelected() {
  return process.platform === "linux" && ![
    process.env.METIS_CLAUDE_CLI_SIGN_IN_URL,
    process.env.METIS_CLAUDE_CLI_ENROLL_SOCKET,
    process.env.METIS_CLAUDE_CODE_CLI,
  ].some(value => value?.trim());
}

/** Returns the service name when it is safe to embed in the prepared runtime paths, otherwise null. */
export function validPreparedServiceName(raw: string | undefined = "metis-ai"): string | null {
  return /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,62}$/.test(raw) ? raw : null;
}

function serviceName() {
  const name = validPreparedServiceName(process.env.AI_CHAT_SERVICE_NAME);
  if (!name) throw Error("Invalid Claude runtime service name");
  return name;
}

type Op = "login" | "status" | "models" | "usage" | "run";
function bridge(op: Op | "health", owner: string, connection: string, args?: string[], signal?: AbortSignal) {
  if (!preparedClaudeSelected()) throw Error("Prepared Claude runtime not selected");
  if (op !== "health" && (typeof owner !== "string" || typeof connection !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(owner) ||
      !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(connection))) throw Error("Invalid Claude runtime identity");
  signal?.throwIfAborted();
  const service = serviceName();
  const child = spawn("/usr/bin/python3", ["-I", "-B",
    `/usr/local/lib/metis-claude-native/${service}/bridge.py`, `/run/metis-claude-${service}/control.sock`],
    { cwd: "/", env: {} as NodeJS.ProcessEnv, stdio: ["pipe", "pipe", "pipe", "pipe"], signal });
  const control = child.stdio[3] as Writable;
  control.on("error", () => child.kill());
  control.end(JSON.stringify(op === "health" ? { v: 1, op } : { v: 1, op, owner, connection, ...(args ? { args } : {}) }));
  return child;
}

export function spawnPreparedClaude(op: Op, owner: string, connection: string, args?: string[], signal?: AbortSignal) {
  return bridge(op, owner, connection, args, signal);
}

export type PreparedHealthCause =
  | "not-selected" | "invalid-service-name" | "spawn-failed" | "timeout"
  | "output-too-large" | "bridge-failed" | "invalid-output" | "not-ready";
export type PreparedHealth =
  | { ok: true }
  | { ok: false; cause: PreparedHealthCause; detail: string; exitCode?: number; stderr?: string };

// Short, fixed, user-safe phrases. They avoid the characters the sign-in UI treats as diagnostics
// (colon, slash, at-sign, equals, angle brackets) so the concrete failed check reaches the user.
const REVIEW = "Ask your server operator to review Claude Code diagnostics in provider settings.";
/** Exported so tests can prove every reason survives the sign-in UI's diagnostic filter. */
export const preparedClaudeFailureReasons: Readonly<Record<PreparedHealthCause, string>> = {
  "not-selected": "Prepared Claude runtime is not selected on this host.",
  "invalid-service-name": `Prepared Claude runtime check failed because the service name is invalid. ${REVIEW}`,
  "spawn-failed": `Prepared Claude runtime check failed because python3 could not be started. ${REVIEW}`,
  timeout: `Prepared Claude runtime did not answer in time. Its systemd socket may be stopped or missing. ${REVIEW}`,
  "output-too-large": `Prepared Claude runtime returned an unexpected health response. ${REVIEW}`,
  "bridge-failed": `Prepared Claude runtime refused the health check. Its helper files or socket may be missing or outdated. ${REVIEW}`,
  "invalid-output": `Prepared Claude runtime returned an unexpected health response. ${REVIEW}`,
  "not-ready": `Prepared Claude runtime reported that it is not ready. ${REVIEW}`,
};

let lastFailure: PreparedHealthCause | undefined;
/** User-safe reason naming the last failed prepared-runtime health check (no stderr, no paths). */
export function preparedClaudeFailureReason(): string {
  return lastFailure ? preparedClaudeFailureReasons[lastFailure] : "Prepared Claude runtime is unavailable.";
}

const fail = (cause: PreparedHealthCause, detail: string, extra: { exitCode?: number; stderr?: string } = {}): PreparedHealth =>
  ({ ok: false, cause, detail, ...extra });

let cached: { service: string; until: number; ready: Promise<PreparedHealth> } | undefined;
/** Runs the fixed, parameterless HEALTH probe once per window and says WHY it failed. */
export async function preparedClaudeHealth(): Promise<PreparedHealth> {
  if (!preparedClaudeSelected()) return fail("not-selected", "A portal or external CLI is configured, or this is not Linux.");
  let service: string;
  try { service = serviceName(); } catch { return fail("invalid-service-name", "AI_CHAT_SERVICE_NAME is not a valid service name."); }
  if (cached?.service === service && cached.until > Date.now()) return cached.ready;
  const ready = new Promise<PreparedHealth>((resolve) => {
    let stderr = "";
    const done = (health: PreparedHealth) => { clearTimeout(timer); resolve(health); };
    let child: ReturnType<typeof bridge>;
    try { child = bridge("health", "", ""); } catch (error) {
      resolve(fail("spawn-failed", sanitizeDiagnostic(error))); return;
    }
    const timer = setTimeout(() => { child.kill("SIGKILL"); done(fail("timeout", "The runtime did not answer the health request within 4.5 seconds.")); }, 4500);
    let output = "";
    child.stdin.end();
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => { if (stderr.length < 512) stderr += chunk; });
    child.stdout.setEncoding("utf8").on("data", chunk => {
      if (output.length + chunk.length > 1024) { child.kill("SIGKILL"); done(fail("output-too-large", "The health response exceeded 1 KiB.")); }
      else output += chunk;
    });
    child.once("error", error => done(fail("spawn-failed", sanitizeDiagnostic(error))));
    child.once("close", code => {
      const text = sanitizeDiagnostic(stderr, 300);
      const extra = { exitCode: typeof code === "number" ? code : undefined, ...(text ? { stderr: text } : {}) };
      if (code !== 0) return done(fail("bridge-failed", `The bridge exited with code ${code ?? "unknown"}.`, extra));
      try {
        done(JSON.parse(output)?.ready === true ? { ok: true } : fail("not-ready", "The runtime answered but did not report ready.", extra));
      } catch { done(fail("invalid-output", "The health response was not valid JSON.", extra)); }
    });
  });
  const entry = { service, until: Date.now() + 5_000, ready };
  cached = entry;
  void ready.then(health => {
    entry.until = Date.now() + (health.ok ? 60_000 : 5_000);
    lastFailure = health.ok ? undefined : health.cause;
  });
  return ready;
}

export async function preparedClaudeAvailable(): Promise<boolean> {
  try { return (await preparedClaudeHealth()).ok; } catch { return false; }
}

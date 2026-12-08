import { spawn } from "node:child_process";
import { verifyTrustedMcpSession } from "@/packages/mcp-gateway/src/policy/session-token.mjs";
import { config } from "@/server/runtime/config";
import type { Writable } from "node:stream";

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

function serviceName() {
  const name = process.env.AI_CHAT_SERVICE_NAME ?? "metis-ai";
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,62}$/.test(name)) throw Error("Invalid Claude runtime service name");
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

let cached: { service: string; until: number; ready: Promise<boolean> } | undefined;
export async function preparedClaudeAvailable(): Promise<boolean> {
  if (!preparedClaudeSelected()) return false;
  try {
    const service = serviceName();
    if (cached?.service === service && cached.until > Date.now()) return cached.ready;
    const ready = new Promise<boolean>((resolve) => {
      const child = bridge("health", "", "");
      const timer = setTimeout(() => { child.kill("SIGKILL"); resolve(false); }, 4500);
      let output = "";
      child.stdin.end();
      child.stderr.resume();
      child.stdout.setEncoding("utf8").on("data", chunk => {
        if (output.length + chunk.length > 1024) { child.kill("SIGKILL"); resolve(false); }
        else output += chunk;
      });
      child.once("error", () => { clearTimeout(timer); resolve(false); });
      child.once("close", code => {
        clearTimeout(timer);
        try { resolve(code === 0 && JSON.parse(output)?.ready === true); } catch { resolve(false); }
      });
    }).catch(() => false);
    const entry = { service, until: Date.now() + 5_000, ready };
    cached = entry;
    void ready.then(ok => { entry.until = Date.now() + (ok ? 60_000 : 5_000); });
    return ready;
  } catch { return false; }
}

import { request } from "node:http";
import path from "node:path";

export function managedClaudeCliSignIn(env = process.env) {
  const socket = env.METIS_CLAUDE_CLI_ENROLL_SOCKET?.trim();
  if (!socket || !path.isAbsolute(socket) || path.normalize(socket) !== socket || !socket.startsWith("/run/") || !socket.endsWith(".sock")) return null;
  try {
    const portal = new URL(env.METIS_CLAUDE_CLI_SIGN_IN_URL?.trim() || "");
    if (portal.protocol !== "https:" || portal.username || portal.password ||
        portal.pathname !== "/" || portal.search || portal.hash) return null;
    return { socket, origin: portal.origin };
  } catch {
    return null;
  }
}

export function checkedClaudeCliTicket(value: unknown, origin: string): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return url.origin === origin && !url.username && !url.password && url.pathname === "/" &&
      !url.search && /^#[a-f0-9]{64}$/.test(url.hash) ? url.href : null;
  } catch {
    return null;
  }
}

export function startManagedClaudeCliSignIn(
  config: NonNullable<ReturnType<typeof managedClaudeCliSignIn>>,
  owner: string,
  connection: string,
): Promise<{ url?: string; busy?: boolean }> {
  return new Promise((resolve) => {
    const body = JSON.stringify({ owner, connection });
    const req = request({
      socketPath: config.socket, method: "POST", path: "/start",
      headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) },
      signal: AbortSignal.timeout(17_000),
    }, (res) => {
      let output = "";
      res.setEncoding("utf8");
      res.on("data", (chunk: string) => {
        output += chunk;
        if (output.length > 1024) req.destroy();
      });
      res.on("error", () => resolve({}));
      res.once("end", () => {
        if (res.statusCode === 409) return resolve({ busy: true });
        if (res.statusCode !== 201) return resolve({});
        try {
          const url = checkedClaudeCliTicket(JSON.parse(output).url, config.origin);
          resolve(url ? { url } : {});
        } catch {
          resolve({});
        }
      });
    });
    req.on("error", () => resolve({}));
    req.end(body);
  });
}

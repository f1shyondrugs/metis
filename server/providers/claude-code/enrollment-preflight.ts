import { accessSync, constants, statSync } from "node:fs";
import { createConnection } from "node:net";
import { requestOriginAllowed } from "@/server/auth/request-network";
import { nativeIsolationEnabled } from "@/server/devices/native-isolation-policy";
import { managedClaudeCliSignIn } from "./cli-browser-enrollment";
import { preparedClaudeAvailable, preparedClaudeFailureReason, preparedClaudeSelected } from "./prepared-runtime";
import { configuredClaudeCli } from "./cli-login";
import { claudeCliSignInUrl } from "./cli-sign-in";

function reachableSocket(socket: string): Promise<boolean> {
  // Connect and close without sending a request. This cannot allocate a ticket.
  return new Promise((resolve) => {
    const client = createConnection({ path: socket });
    const finish = (reachable: boolean) => { client.destroy(); resolve(reachable); };
    client.once("error", () => finish(false));
    client.once("connect", () => finish(true));
    client.setTimeout(300, () => finish(false));
  });
}

function localRuntime() {
  if (process.platform !== "linux" || !nativeIsolationEnabled())
    return "Claude CLI enrollment requires Linux with native isolation enabled.";
  if (!process.geteuid || process.geteuid() === 0)
    return "Claude CLI enrollment requires a non-root service account.";
  try {
    if (!statSync("/usr/bin/bwrap").isFile()) throw new Error();
    accessSync("/usr/bin/bwrap", constants.X_OK);
  } catch { return "Claude CLI enrollment requires an executable Bubblewrap installation."; }
  try { configuredClaudeCli(); }
  catch { return "Configure a trusted Claude Code CLI executable before enrolling accounts."; }
}

type Enrollment = { available: false; reason: string } |
  { available: true; managed: NonNullable<ReturnType<typeof managedClaudeCliSignIn>> } |
  { available: true; url: string } | { available: true; prepared: true; url?: never };

// Configuration and local prerequisites only; never probes the public portal.
export async function claudeEnrollment(req: Request, connectionId = "", runtimeCheck = localRuntime,
  socketCheck = reachableSocket, preparedCheck = preparedClaudeAvailable): Promise<Enrollment> {
  if (preparedClaudeSelected()) return await preparedCheck()
    ? { available: true, prepared: true } : { available: false, reason: preparedClaudeFailureReason() };
  const reason = runtimeCheck();
  if (reason) return { available: false, reason };
  const url = claudeCliSignInUrl(connectionId);
  if (!url) return { available: false, reason: "Configure a dedicated HTTPS sign-in portal for Claude CLI enrollment." };
  const portal = new URL(url);
  if (portal.origin === req.headers.get("origin") || requestOriginAllowed(req, portal.origin))
    return { available: false, reason: "The sign-in portal must use an HTTPS origin separate from Metis." };
  if (!process.env.METIS_CLAUDE_CLI_ENROLL_SOCKET?.trim()) return { available: true, url };
  const managed = managedClaudeCliSignIn();
  if (!managed || !await socketCheck(managed.socket).catch(() => false))
    return { available: false, reason: "Check the managed sign-in portal configuration and broker socket." };
  return { available: true, managed };
}

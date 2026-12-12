import { accessSync, constants, realpathSync, statSync } from "node:fs";
import { CONTAINER_FEATURE_UNSUPPORTED, isContainerRuntime } from "@/shared/contracts/container-runtime";
import { logContainerUnsupported } from "@/server/runtime/container-runtime";
import { preparedClaudeSelected, spawnPreparedClaude } from "./prepared-runtime";
import path from "node:path";
import { nativeIsolationEnabled } from "@/server/devices/native-isolation-policy";
import { ensureSafeDirectory } from "@/server/workspaces/safe-file-read";
import { nativeRuntimeScope, spawnNative, withNativeRuntime } from "../native-sandbox";
import { providerProcessEnv } from "../process-env";

export function isClaudeCliConnection(connection: { providerKey: string; authType: string }): boolean {
  return connection.providerKey === "claude-code" && connection.authType === "local";
}

/**
 * Why the login check did not confirm a Claude.ai subscription. Only `logged-out`, `expired`,
 * `wrong-method` and `wrong-profile` mean the user must sign in again; every other cause is a
 * runtime or CLI problem that signing in cannot fix.
 */
export type ClaudeCliLoginCause =
  | "logged-out" | "expired" | "wrong-method" | "wrong-profile"
  | "spawn-failed" | "timeout" | "output-too-large" | "invalid-output" | "cli-failed";
export type ClaudeCliLoginVerdict = { ok: true } | { ok: false; cause: ClaudeCliLoginCause };

/** Pure classification of one `claude auth status` result (no I/O). Never inspects stderr. */
export function classifyClaudeCliStatus(output: string, profile: string, now = Date.now(), exitCode: number | null = 0): ClaudeCliLoginVerdict {
  let status: Record<string, unknown> | null;
  try {
    const parsed: unknown = JSON.parse(output);
    status = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  } catch {
    status = null;
  }
  // Output that is not a status object means the CLI itself failed (old CLI without `auth status`,
  // crashed runtime, wrong binary), not that the user is signed out.
  if (!status || typeof status.loggedIn !== "boolean") {
    return { ok: false, cause: exitCode === 0 ? "invalid-output" : "cli-failed" };
  }
  if (status.loggedIn !== true) return { ok: false, cause: "logged-out" };
  if (status.authMethod !== "claude.ai" || status.apiProvider !== "firstParty") return { ok: false, cause: "wrong-method" };
  if (status.configDirectory !== profile) return { ok: false, cause: "wrong-profile" };
  if (status.loginExpiresAt != null) {
    const raw = status.loginExpiresAt;
    const expires = typeof raw === "number" ? (raw < 1e12 ? raw * 1000 : raw) : typeof raw === "string" ? Date.parse(raw) : NaN;
    if (!Number.isFinite(expires) || expires <= now) return { ok: false, cause: "expired" };
  }
  return exitCode === 0 ? { ok: true } : { ok: false, cause: "cli-failed" };
}

export function claudeCliSubscriptionStatus(output: string, profile: string, now = Date.now()): boolean {
  return classifyClaudeCliStatus(output, profile, now).ok;
}

const NO_FALLBACK = "No API billing fallback was attempted.";
const SIGN_IN_AGAIN = "Open its Claude Code sign-in in Settings → Providers.";
const REVIEW = "Ask your server operator to review Claude Code diagnostics in provider settings.";
/** User-safe, secret-free message per cause. The first four are sign-in problems; the rest are not. */
export const claudeCliLoginFailureMessages: Readonly<Record<ClaudeCliLoginCause, string>> = {
  "logged-out": `No active Claude.ai subscription login was verified for this connection. ${SIGN_IN_AGAIN} ${NO_FALLBACK}`,
  expired: `No active Claude.ai subscription login was verified for this connection because the saved login has expired. ${SIGN_IN_AGAIN} ${NO_FALLBACK}`,
  "wrong-method": `No active Claude.ai subscription login was verified for this connection because it is signed in with an API key or another provider instead of a Claude.ai subscription. ${SIGN_IN_AGAIN} ${NO_FALLBACK}`,
  "wrong-profile": `No active Claude.ai subscription login was verified for this connection because the CLI reported a different login profile. ${SIGN_IN_AGAIN} ${NO_FALLBACK}`,
  "spawn-failed": `The Claude Code login check could not start the CLI or its runtime, so signing in again will not help. ${REVIEW} ${NO_FALLBACK}`,
  timeout: `The Claude Code login check did not finish within 8 seconds, so signing in again will not help. The host may be overloaded or the Claude runtime may be stopped. Retry shortly; if it keeps happening, ${REVIEW.charAt(0).toLowerCase()}${REVIEW.slice(1)} ${NO_FALLBACK}`,
  "output-too-large": `The Claude Code CLI returned an unexpectedly large login status, so signing in again will not help. It may not match this Metis release. ${REVIEW} ${NO_FALLBACK}`,
  "invalid-output": `The Claude Code CLI returned an unreadable login status, so signing in again will not help. It may not match this Metis release. ${REVIEW} ${NO_FALLBACK}`,
  "cli-failed": `The Claude Code CLI failed while checking the login, so signing in again will not help. The installed CLI may be outdated or broken. ${REVIEW} ${NO_FALLBACK}`,
};

/** Thrown by the login check; `cause` names the concrete failed step. */
export class ClaudeCliLoginError extends Error {
  constructor(readonly loginCause: ClaudeCliLoginCause, readonly exitCode?: number) {
    super(claudeCliLoginFailureMessages[loginCause]);
    this.name = "ClaudeCliLoginError";
  }
}

export function configuredClaudeCli(): string {
  const configured = process.env.METIS_CLAUDE_CODE_CLI?.trim();
  if (!configured || !path.isAbsolute(configured)) {
    throw new Error("Claude Code CLI requires an operator-configured METIS_CLAUDE_CODE_CLI path.");
  }
  try {
    const executable = realpathSync(configured);
    const stat = statSync(executable);
    if (!executable.startsWith("/usr/") || !stat.isFile() || stat.uid !== 0 || (stat.mode & 0o022) !== 0) throw new Error();
    accessSync(executable, constants.X_OK);
    return executable;
  } catch {
    throw new Error(isContainerRuntime() ? CONTAINER_FEATURE_UNSUPPORTED.claudeCli : "Claude Code CLI is unavailable. Install Anthropic's executable in a trusted system directory.");
  }
}

function containsPath(root: string, value: string): boolean {
  const relative = path.relative(root, value);
  return relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative);
}

export function claudeCliProfile(ownerId: string, connectionId: string) {
  if (isContainerRuntime()) {
    logContainerUnsupported("Claude Code CLI sign-in", CONTAINER_FEATURE_UNSUPPORTED.code);
    throw new Error(CONTAINER_FEATURE_UNSUPPORTED.claudeCli);
  }
  const scope = nativeRuntimeScope();
  if (process.platform !== "linux" || !nativeIsolationEnabled() || !scope || scope.owner !== ownerId) {
    throw new Error("Claude Code CLI requires an isolated runtime for this Metis account.");
  }
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(connectionId)) {
    throw new Error("Claude Code CLI requires a valid connection ID.");
  }
  const executable = configuredClaudeCli();
  const profilesRoot = path.join(scope.state, "claude-cli");
  if (containsPath(profilesRoot, scope.workspace) || containsPath(scope.workspace, profilesRoot)) {
    throw new Error("The agent workspace must not overlap Claude Code CLI login profiles.");
  }
  const profile = path.join(profilesRoot, connectionId);
  ensureSafeDirectory(profile);
  const env = providerProcessEnv({
    CLAUDE_CONFIG_DIR: profile,
    CLAUDE_AGENT_SDK_CLIENT_APP: "metis-ai",
  });
  return { executable, profile, env };
}

export function selectedClaudeCliProfile(owner: string, connection: string) {
  return preparedClaudeSelected()
    ? { prepared: true as const, owner, connection, profile: "/profile", executable: "/usr/bin/claude", env: {} }
    : { ...claudeCliProfile(owner, connection), prepared: false as const };
}

type CliProfile = ReturnType<typeof selectedClaudeCliProfile> | (ReturnType<typeof claudeCliProfile> & { prepared?: false });

export async function assertClaudeCliSubscription(runtime: CliProfile, signal?: AbortSignal): Promise<void> {
  const timeout = AbortSignal.timeout(8_000);
  const abort = signal ? AbortSignal.any([signal, timeout]) : timeout;
  abort.throwIfAborted();
  const child = runtime.prepared ? spawnPreparedClaude("status", runtime.owner, runtime.connection, undefined, abort) : spawnNative(runtime.executable, ["--safe-mode", "--setting-sources", "", "auth", "status"], {
    env: runtime.env,
    signal: abort,
  }, [runtime.profile]);
  child.stdin.end();
  child.stderr.resume();
  const verdict = await new Promise<ClaudeCliLoginVerdict & { exitCode?: number }>((resolve) => {
    let output = "";
    let settled = false;
    const settle = (value: ClaudeCliLoginVerdict & { exitCode?: number }) => {
      if (!settled) { settled = true; resolve(value); }
    };
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      if (output.length + chunk.length > 16_384) {
        child.kill();
        settle({ ok: false, cause: "output-too-large" });
        return;
      }
      output += chunk;
    });
    // A timeout aborts the spawned process, which surfaces as an error event: report the real reason.
    child.once("error", () => settle({ ok: false, cause: timeout.aborted ? "timeout" : "spawn-failed" }));
    child.once("close", (code) => {
      if (timeout.aborted && !output) return settle({ ok: false, cause: "timeout" });
      const result = classifyClaudeCliStatus(output, runtime.profile, Date.now(), code);
      settle(result.ok ? result : { ...result, ...(code === null ? {} : { exitCode: code }) });
    });
  });
  signal?.throwIfAborted();
  if (!verdict.ok) throw new ClaudeCliLoginError(verdict.cause, verdict.exitCode);
}

export function testClaudeCliSubscription(ownerId: string, connectionId: string) {
  if (preparedClaudeSelected()) return assertClaudeCliSubscription(selectedClaudeCliProfile(ownerId, connectionId));
  return withNativeRuntime(ownerId, undefined, () => assertClaudeCliSubscription(claudeCliProfile(ownerId, connectionId)));
}

import { accessSync, constants, realpathSync, statSync } from "node:fs";
import { preparedClaudeSelected, spawnPreparedClaude } from "./prepared-runtime";
import path from "node:path";
import { nativeIsolationEnabled } from "@/server/devices/native-isolation-policy";
import { ensureSafeDirectory } from "@/server/workspaces/safe-file-read";
import { nativeRuntimeScope, spawnNative, withNativeRuntime } from "../native-sandbox";
import { providerProcessEnv } from "../process-env";

export function isClaudeCliConnection(connection: { providerKey: string; authType: string }): boolean {
  return connection.providerKey === "claude-code" && connection.authType === "local";
}

export function claudeCliSubscriptionStatus(output: string, profile: string, now = Date.now()): boolean {
  try {
    const status = JSON.parse(output);
    if (status?.loggedIn !== true || status.authMethod !== "claude.ai" ||
        status.apiProvider !== "firstParty" || status.configDirectory !== profile) return false;
    if (status.loginExpiresAt == null) return true;
    const expires = typeof status.loginExpiresAt === "number"
      ? (status.loginExpiresAt < 1e12 ? status.loginExpiresAt * 1000 : status.loginExpiresAt)
      : Date.parse(status.loginExpiresAt);
    return Number.isFinite(expires) && expires > now;
  } catch {
    return false;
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
    throw new Error("Claude Code CLI is unavailable. Install Anthropic's executable in a trusted system directory.");
  }
}

function containsPath(root: string, value: string): boolean {
  const relative = path.relative(root, value);
  return relative !== ".." && !relative.startsWith(".." + path.sep) && !path.isAbsolute(relative);
}

export function claudeCliProfile(ownerId: string, connectionId: string) {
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
  const active = await new Promise<boolean>((resolve) => {
    let output = "";
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      if (output.length + chunk.length > 16_384) {
        child.kill();
        resolve(false);
        return;
      }
      output += chunk;
    });
    child.once("error", () => resolve(false));
    child.once("close", (code) => resolve(code === 0 && claudeCliSubscriptionStatus(output, runtime.profile)));
  });
  signal?.throwIfAborted();
  if (!active) {
    throw new Error("No active Claude.ai subscription login was verified for this connection. Open its Claude Code sign-in in Settings → Providers. No API billing fallback was attempted.");
  }
}

export function testClaudeCliSubscription(ownerId: string, connectionId: string) {
  if (preparedClaudeSelected()) return assertClaudeCliSubscription(selectedClaudeCliProfile(ownerId, connectionId));
  return withNativeRuntime(ownerId, undefined, () => assertClaudeCliSubscription(claudeCliProfile(ownerId, connectionId)));
}

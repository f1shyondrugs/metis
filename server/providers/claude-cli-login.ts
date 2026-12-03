import { accessSync, constants, realpathSync, statSync } from "node:fs";
import path from "node:path";
import { nativeIsolationEnabled } from "@/server/devices/native-isolation-policy";
import { ensureSafeDirectory } from "@/server/workspaces/safe-file-read";
import { nativeRuntimeScope, spawnNative, withNativeRuntime } from "./native-sandbox";
import { providerProcessEnv } from "./process-env";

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

function configuredClaudeCli(): string {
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

export function claudeCliProfile(ownerId: string) {
  const scope = nativeRuntimeScope();
  if (process.platform !== "linux" || !nativeIsolationEnabled() || !scope || scope.owner !== ownerId) {
    throw new Error("Claude Code CLI requires an isolated runtime for this Metis account.");
  }
  const executable = configuredClaudeCli();
  const profile = path.join(scope.state, "claude-cli");
  if (scope.workspace === profile || scope.workspace.startsWith(profile + path.sep) ||
      profile.startsWith(scope.workspace + path.sep)) {
    throw new Error("The agent workspace must not overlap the Claude Code CLI login profile.");
  }
  ensureSafeDirectory(profile);
  const env = providerProcessEnv({
    CLAUDE_CONFIG_DIR: profile,
    CLAUDE_AGENT_SDK_CLIENT_APP: "metis-ai",
  });
  return { executable, profile, env };
}

type CliProfile = ReturnType<typeof claudeCliProfile>;

export async function assertClaudeCliSubscription(runtime: CliProfile, signal?: AbortSignal): Promise<void> {
  const timeout = AbortSignal.timeout(8_000);
  const abort = signal ? AbortSignal.any([signal, timeout]) : timeout;
  abort.throwIfAborted();
  const child = spawnNative(runtime.executable, ["--setting-sources", "", "auth", "status"], {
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
    throw new Error("No active Claude.ai subscription login was verified in this CLI profile. Ask the server operator to set up or renew the official Claude Code login. No API billing fallback was attempted.");
  }
}

export function testClaudeCliSubscription(ownerId: string) {
  return withNativeRuntime(ownerId, undefined, () => assertClaudeCliSubscription(claudeCliProfile(ownerId)));
}

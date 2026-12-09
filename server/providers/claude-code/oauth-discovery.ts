import type { ProviderModelDefinition } from "@/shared/model-picker/types";
import { getUserAgentCwd } from "@/server/runtime/mcp";
import { inheritedEnv } from "../adapters/provider-support";
import { loadManagedProviderSdk } from "../managed-cli";
import { nativeSdkEnvironment, spawnNative, withNativeRuntime } from "../native-sandbox";
import { claudeModelRowsFromCli } from "./model-discovery";

/** Claude Code OAuth tokens stored on the connection, as SDK environment. */
export function claudeOAuthEnv(secret?: string): Record<string, string> {
  if (!secret?.trim()) return {};
  try {
    const parsed = JSON.parse(secret) as Record<string, unknown>;
    const raw = parsed.anthropic;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    const record = raw as Record<string, unknown>;
    const access = typeof record.access === "string" ? record.access.trim() : "";
    const refresh = typeof record.refresh === "string" ? record.refresh.trim() : "";
    return {
      ...(access ? { CLAUDE_CODE_OAUTH_TOKEN: access } : {}),
      ...(refresh ? { CLAUDE_CODE_OAUTH_REFRESH_TOKEN: refresh } : {}),
    };
  } catch {
    return {};
  }
}

const failure = () => new Error("Claude Code did not report models for this OAuth connection.");

/**
 * Ask the official Claude Code CLI (through the managed Agent SDK) which models
 * this OAuth account offers. Only the initialize handshake runs: the prompt
 * stream never yields, so no model request or usage is created.
 */
export async function discoverClaudeOAuthModels(
  connection: { ownerId: string; secret?: string },
  timeoutMs = 20_000,
): Promise<ProviderModelDefinition[]> {
  const tokens = claudeOAuthEnv(connection.secret);
  if (!tokens.CLAUDE_CODE_OAUTH_TOKEN) throw failure();
  const { query } = await loadManagedProviderSdk("claude", () => import("@anthropic-ai/claude-agent-sdk"));
  const env = inheritedEnv({ ...tokens, CLAUDE_AGENT_SDK_CLIENT_APP: "metis-ai" });
  return withNativeRuntime(connection.ownerId, undefined, async () => {
    let release!: () => void;
    const idle = new Promise<void>(resolve => { release = resolve; });
    async function* prompt() { await idle; }
    const abortController = new AbortController();
    const conversation = query({
      prompt: prompt() as AsyncIterable<never>,
      options: {
        cwd: getUserAgentCwd(connection.ownerId),
        tools: [] as string[],
        settingSources: [],
        strictMcpConfig: true,
        env,
        abortController,
        spawnClaudeCodeProcess: (options) => spawnNative(options.command, options.args, {
          cwd: options.cwd,
          // Never recover other credentials from the SDK's merged host environment.
          env: nativeSdkEnvironment(options.env, env),
          signal: options.signal,
          stdio: ["pipe", "pipe", "pipe"],
        }, []),
      },
    });
    let timer: NodeJS.Timeout | undefined;
    try {
      const rows = await Promise.race([
        conversation.supportedModels(),
        new Promise<never>((_, reject) => { timer = setTimeout(() => reject(failure()), timeoutMs); }),
      ]);
      const models = claudeModelRowsFromCli(rows);
      if (!models.length) throw failure();
      return models;
    } catch {
      throw failure();
    } finally {
      clearTimeout(timer);
      release();
      abortController.abort();
      conversation.close();
    }
  });
}

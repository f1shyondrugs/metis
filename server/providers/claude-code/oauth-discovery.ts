import type { Query } from "@anthropic-ai/claude-agent-sdk";
import type { ProviderModelDefinition } from "@/shared/model-picker/types";
import { getUserAgentCwd } from "@/server/runtime/mcp";
import { inheritedEnv } from "../adapters/provider-support";
import { loadManagedProviderSdk } from "../managed-cli";
import { nativeSdkEnvironment, spawnNative, withNativeRuntime } from "../native-sandbox";
import { claudeModelRowsFromInitialize } from "./model-discovery";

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

type OAuthConnection = { ownerId: string; secret?: string };

/**
 * Start the official Claude Code CLI (through the managed Agent SDK) for this
 * OAuth account without sending a prompt: the prompt stream never yields, so
 * only control requests run and no model request or usage is created.
 */
async function withClaudeOAuthProbe<T>(
  connection: OAuthConnection,
  failure: () => Error,
  timeoutMs: number,
  settings: Record<string, unknown> | undefined,
  read: (conversation: Query) => Promise<T>,
): Promise<T> {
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
        persistSession: false,
        ...(settings ? { settings } : {}),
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
      return await Promise.race([
        read(conversation),
        new Promise<never>((_, reject) => { timer = setTimeout(() => reject(failure()), timeoutMs); }),
      ]);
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

/**
 * Models, Thinking levels and Fast Mode eligibility reported by the CLI for
 * this OAuth account. The probe enables fastMode only so the CLI reports
 * whether this account may use it; the user's chat speed stays independent.
 */
export async function discoverClaudeOAuthModels(
  connection: OAuthConnection,
  timeoutMs = 20_000,
): Promise<ProviderModelDefinition[]> {
  const failure = () => new Error("Claude Code did not report models for this OAuth connection.");
  return withClaudeOAuthProbe(connection, failure, timeoutMs, { disableAllHooks: true, fastMode: true }, async conversation => {
    const models = claudeModelRowsFromInitialize(await conversation.initializationResult());
    if (!models.length) throw failure();
    return models;
  });
}

/** Plan-quota projection identical to the prepared helper's `usage_limits`. */
export function claudeOAuthUsagePayload(response: unknown): Record<string, unknown> {
  const reply = response && typeof response === "object" ? response as Record<string, unknown> : {};
  if (reply.rate_limits_available !== true) return { usageStatus: "not_reported" };
  const raw = reply.rate_limits;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { usageStatus: "empty" };
  return raw as Record<string, unknown>;
}

/** Structured /usage plan quota for this OAuth account (no prompt is sent). */
export async function readClaudeOAuthUsage(connection: OAuthConnection, timeoutMs = 20_000) {
  const failure = () => new Error("Claude Code did not return quota data for this OAuth connection.");
  return withClaudeOAuthProbe(connection, failure, timeoutMs, { disableAllHooks: true }, async conversation => {
    const usage = (conversation as unknown as Record<string, unknown>).usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET;
    if (typeof usage !== "function") return { usageStatus: "cli_no_response" };
    await conversation.initializationResult();
    return claudeOAuthUsagePayload(await (usage as () => Promise<unknown>).call(conversation));
  });
}

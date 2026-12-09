import type { Query } from "@anthropic-ai/claude-agent-sdk";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { ProviderModelDefinition } from "@/shared/model-picker/types";
import { getUserAgentCwd } from "@/server/runtime/mcp";
import { inheritedEnv } from "../adapters/provider-support";
import { loadManagedProviderSdk } from "../managed-cli";
import { nativeSdkEnvironment, nativeTemporaryHome, spawnNative, withNativeRuntime } from "../native-sandbox";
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

/** Scopes this OAuth sign-in requests from Claude (same set as Claude Code). */
const CLAUDE_OAUTH_SCOPES = ["user:inference", "user:profile", "user:sessions:claude_code", "user:mcp_servers", "user:file_upload"];

function anthropicTokens(secret?: string) {
  try {
    const record = (JSON.parse(secret || "") as Record<string, unknown>).anthropic as Record<string, unknown>;
    const access = typeof record?.access === "string" ? record.access.trim() : "";
    const refresh = typeof record?.refresh === "string" ? record.refresh.trim() : "";
    const expires = typeof record?.expires === "number" && Number.isFinite(record.expires) ? record.expires : null;
    return access ? { access, refresh, expires } : null;
  } catch {
    return null;
  }
}

/**
 * Claude Code only reports subscription and plan limits for a signed-in
 * profile. A bare CLAUDE_CODE_OAUTH_TOKEN is treated as an inference-only
 * token (subscription_type null, rate_limits_available false). This returns
 * the same tokens in the CLI's own credential file format.
 */
export function claudeOAuthCredentialsFile(secret?: string): string | null {
  const tokens = anthropicTokens(secret);
  if (!tokens) return null;
  return JSON.stringify({ claudeAiOauth: {
    accessToken: tokens.access,
    ...(tokens.refresh ? { refreshToken: tokens.refresh } : {}),
    ...(tokens.expires ? { expiresAt: tokens.expires } : {}),
    scopes: CLAUDE_OAUTH_SCOPES,
  } });
}

/** Connection secret with tokens the CLI renewed, or null when nothing changed. */
export function claudeOAuthSecretAfterProbe(secret: string, credentials: string): string | null {
  try {
    const before = anthropicTokens(secret);
    const oauth = (JSON.parse(credentials) as Record<string, unknown>).claudeAiOauth as Record<string, unknown>;
    const access = typeof oauth?.accessToken === "string" ? oauth.accessToken.trim() : "";
    const refresh = typeof oauth?.refreshToken === "string" ? oauth.refreshToken.trim() : "";
    const expires = typeof oauth?.expiresAt === "number" && Number.isFinite(oauth.expiresAt) ? oauth.expiresAt : null;
    if (!before || !access || (access === before.access && (refresh || before.refresh) === before.refresh)) return null;
    const parsed = JSON.parse(secret) as Record<string, unknown>;
    const previous = parsed.anthropic as Record<string, unknown>;
    return JSON.stringify({ ...parsed, anthropic: {
      ...previous, access, ...(refresh ? { refresh } : {}), ...(expires ? { expires } : {}),
    } });
  } catch {
    return null;
  }
}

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
  profile?: { onSecretRenewed: (secret: string) => void },
): Promise<T> {
  const tokens = claudeOAuthEnv(connection.secret);
  if (!tokens.CLAUDE_CODE_OAUTH_TOKEN) throw failure();
  const credentials = profile ? claudeOAuthCredentialsFile(connection.secret) : null;
  if (profile && !credentials) throw failure();
  const { query } = await loadManagedProviderSdk("claude", () => import("@anthropic-ai/claude-agent-sdk"));
  return withNativeRuntime(connection.ownerId, undefined, async () => {
    // A private, temporary signed-in profile lets the official CLI read plan
    // limits; it is removed after the probe and never shared between accounts.
    const home = credentials ? nativeTemporaryHome("claude-oauth-profile-") : null;
    const credentialFile = home ? path.join(home, ".credentials.json") : null;
    if (credentialFile && credentials) writeFileSync(credentialFile, credentials, { mode: 0o600 });
    const env = inheritedEnv(home
      ? { CLAUDE_CONFIG_DIR: home, CLAUDE_AGENT_SDK_CLIENT_APP: "metis-ai" }
      : { ...tokens, CLAUDE_AGENT_SDK_CLIENT_APP: "metis-ai" });
    if (home) for (const key of ["CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CODE_OAUTH_REFRESH_TOKEN", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"]) delete env[key];
    let release!: () => void;
    const idle = new Promise<void>(resolve => { release = resolve; });
    async function* prompt() { await idle; }
    const abortController = new AbortController();
    let child: ReturnType<typeof spawnNative> | undefined;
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
        spawnClaudeCodeProcess: (options) => (child = spawnNative(options.command, options.args, {
          cwd: options.cwd,
          // Never recover other credentials from the SDK's merged host environment.
          env: nativeSdkEnvironment(options.env, env),
          signal: options.signal,
          stdio: ["pipe", "pipe", "pipe"],
        }, home ? [home] : [])),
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
      if (home && credentialFile && profile && connection.secret) {
        // The CLI may still write its profile while exiting; wait briefly so
        // renewed tokens are read and the private profile is really removed.
        const running = child;
        if (running && running.exitCode === null && running.signalCode === null) {
          await new Promise<void>(resolve => {
            const done = setTimeout(resolve, 5_000);
            running.once("exit", () => { clearTimeout(done); resolve(); });
          });
        }
        try {
          const renewed = claudeOAuthSecretAfterProbe(connection.secret, readFileSync(credentialFile, "utf8"));
          if (renewed) profile.onSecretRenewed(renewed);
        } catch { /* The stored sign-in stays unchanged. */ }
        rmSync(home, { recursive: true, force: true });
      }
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
export async function readClaudeOAuthUsage(
  connection: OAuthConnection,
  onSecretRenewed: (secret: string) => void = () => {},
  timeoutMs = 20_000,
) {
  const failure = () => new Error("Claude Code did not return quota data for this OAuth connection.");
  return withClaudeOAuthProbe(connection, failure, timeoutMs, { disableAllHooks: true }, async conversation => {
    const usage = (conversation as unknown as Record<string, unknown>).usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET;
    if (typeof usage !== "function") return { usageStatus: "cli_no_response" };
    await conversation.initializationResult();
    return claudeOAuthUsagePayload(await (usage as () => Promise<unknown>).call(conversation));
  }, { onSecretRenewed });
}

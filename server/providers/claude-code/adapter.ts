import { USER_INPUT_TRANSPORT_TIMEOUT_MS } from "@/packages/mcp-gateway/src/policy/user-question-gate.mjs";
import { providerRateLimit, providerErrorWithCause } from "@/server/providers/provider-rate-limit";
import {
  createApproval,
  getApproval,
  heartbeatApproval,
  resolveApproval,
} from "@/server/db/db-approvals";
import { getChat, updateChat } from "@/server/db/db-store";
import { getMcpServers, getUserAgentCwd } from "@/server/runtime/mcp";
import {assertNativeMcpServers,nativeSdkEnvironment,spawnNative} from "../native-sandbox";
import { getProviderSessionBinding, updateProviderSessionBinding } from "@/server/providers/session-bindings";
import { resolveClaudeAgentModelId } from "@/server/providers/claude-code/context";
import { loadManagedProviderSdk } from "../managed-cli";
import { providerModelsForConnection } from "../discovery";
import { claudeModelEffort, claudeModelSupportsFast, discoverClaudeCliModels } from "./model-discovery";
import { claudeFastPromptGate, waitForClaudeFastReady } from "./fast-mode";
import { recordClaudeQuotaWindow } from "./quota-window-events";
import { claudeAutoCompactWindow, createClaudeRunSignals } from "./run-signals";
import { claudeOAuthEnv, discoverClaudeOAuthModels } from "./oauth-discovery";
import { selectedReasoning } from "@/shared/model-picker/model-params";
import { assertPreparedGateway, spawnPreparedClaude } from "./prepared-runtime";
import { assertClaudeCliSubscription, selectedClaudeCliProfile, isClaudeCliConnection } from "./cli-login";
import {
  approvalPatternFor,
  claudePermissionPolicy,
  runtimeModeForChat,
  shouldAutoApprove,
} from "@/shared/contracts/runtime-mode";
import { claudeMessageContent, createClaudeToolEvents } from "@/server/providers/claude-code/tool-events";
import { asRecord } from "@/shared/utils/record";
import {
  asString,
  effectiveModelParams,
  inheritedEnv,
  nativeRecoveryPrompt,
  providerCurrentTurnPrompt,
  providerMcpContext,
  providerPrompt,
  resolvedContextWindow,
  type ProviderContext,
} from "../adapters/provider-support";
import {
  unsupported,
  type ProviderAdapterShape,
  type ProviderResult,
} from "../adapters/contract";
import { claudeServedModel, claudeTurnCostUsd, claudeTurnProcessedTokens } from "./run-usage";

function finiteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function claudeModelUsageMetadata(value: unknown) {
  const models = asRecord(value);
  let contextWindow: number | undefined;
  let maxOutputTokens: number | undefined;
  // modelUsage is the session's running total (restored on resume); only its
  // limits and running cost are read here, never as this turn's tokens.
  let costUsd = 0;
  for (const raw of Object.values(models)) {
    const entry = asRecord(raw);
    const window = finiteNumber(entry.contextWindow);
    const outputMax = finiteNumber(entry.maxOutputTokens);
    const cost = finiteNumber(entry.costUSD);
    if (window && (!contextWindow || window > contextWindow)) contextWindow = window;
    if (outputMax && (!maxOutputTokens || outputMax > maxOutputTokens)) maxOutputTokens = outputMax;
    if (cost) costUsd += cost;
  }
  return {
    ...(contextWindow ? { contextWindow } : {}),
    ...(maxOutputTokens ? { maxOutputTokens } : {}),
    ...(costUsd > 0 ? { sessionCostUsd: costUsd } : {}),
  };
}

/**
 * Context occupancy of one API call. A Claude Code `result.usage` is the SUM
 * over every API call of the turn: each tool step re-reads the cached prompt,
 * so summing it reports millions of tokens after a few tools. Only the last
 * top-level call's own input (fresh + cache read + cache write) plus its output
 * is what currently sits in the context window.
 */
export function claudeCallContextTokens(message: Record<string, unknown>): number | undefined {
  if (message.type !== "assistant" || (message.parent_tool_use_id !== null && message.parent_tool_use_id !== undefined)) return undefined;
  const raw = asRecord(message.message).usage;
  if (!raw || typeof raw !== "object") return undefined;
  const call = asRecord(raw);
  const total = (finiteNumber(call.input_tokens) || 0) + (finiteNumber(call.cache_read_input_tokens) || 0)
    + (finiteNumber(call.cache_creation_input_tokens) || 0) + (finiteNumber(call.output_tokens) || 0);
  return total > 0 ? total : undefined;
}

function extractClaudeText(message: Record<string, unknown>) {
  return claudeMessageContent(message)
    .filter((part) => part.type === "text")
    .map((part) => asString(part.text))
    .join("");
}

function claudeMcpServers(servers: ReturnType<typeof getMcpServers>) {
  return Object.fromEntries(
    Object.entries(servers).map(([name, server]) => {
      if (server.type === "http") {
        return [
          name,
          { type: "http" as const, url: server.url, headers: server.headers, timeout: USER_INPUT_TRANSPORT_TIMEOUT_MS },
        ];
      }
      return [
        name,
        {
          command: server.command,
          args: server.args,
          env: server.env,
          alwaysLoad: true,
          timeout: USER_INPUT_TRANSPORT_TIMEOUT_MS,
        },
      ];
    }),
  );
}

type ClaudePermissionUpdate =
  import("@anthropic-ai/claude-agent-sdk").PermissionUpdate;

async function waitForClaudeApproval(
  context: ProviderContext,
  toolName: string,
  input: Record<string, unknown>,
  options: { signal?: AbortSignal; title?: string },
): Promise<"allow" | "allow-session" | "deny"> {
  const command =
    typeof input.command === "string" && input.command.trim()
      ? input.command
      : JSON.stringify(input);
  const { approvalId } = createApproval({
    jobId: context.job.id,
    chatId: context.chat.id,
    ownerId: context.job.userId,
    title: options.title || `Approve ${toolName}`,
    command,
    files:
      typeof input.path === "string"
        ? [{ path: input.path, status: "pending" }]
        : undefined,
  });
  const createdAt = Date.now();
  updateChat(
    context.chat.id,
    {
      runStatus: "waiting_for_user",
      pendingApproval: {
        id: approvalId,
        title: options.title || `Approve ${toolName}`,
        ...(command ? { command } : {}),
        ...(typeof input.path === "string"
          ? { files: [{ path: input.path, status: "pending" }] }
          : {}),
        createdAt: new Date(createdAt).toISOString(),
      },
    },
    context.job.userId,
  );

  let lastHeartbeatAt = 0;
  try {
    for (;;) {
      if (context.signal.aborted || options.signal?.aborted) {
        resolveApproval(approvalId, "deny", context.job.userId);
        return "deny";
      }
      // Resolution and heartbeat are independent: a resolved row no longer
      // accepts heartbeats, so checking the row first is authoritative.
      const approval = getApproval(approvalId, context.job.userId);
      if (approval?.status === "resolved" && approval.decision)
        return approval.decision;
      if (Date.now() - lastHeartbeatAt >= 2_000) {
        heartbeatApproval(approvalId);
        lastHeartbeatAt = Date.now();
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  } finally {
    const latest = getChat(context.chat.id, context.job.userId);
    if (latest?.pendingApproval?.id === approvalId) {
      updateChat(
        context.chat.id,
        { pendingApproval: null },
        context.job.userId,
      );
    }
  }
}

function claudePermissionResult(
  behavior: "allow" | "deny",
  suggestions?: ClaudePermissionUpdate[],
) {
  if (behavior === "deny")
    return { behavior: "deny" as const, message: "User denied" };
  return {
    behavior: "allow" as const,
    ...(suggestions?.length ? { updatedPermissions: suggestions } : {}),
  };
}

async function runClaude(context: ProviderContext): Promise<ProviderResult> {
  const { query } = await loadManagedProviderSdk("claude", () => import("@anthropic-ai/claude-agent-sdk"));
  const abortController = new AbortController();
  const cli = isClaudeCliConnection(context.connection)
    ? selectedClaudeCliProfile(context.job.userId!, context.connection.id)
    : undefined;
  const modelParams = effectiveModelParams(context.chat, context.job);
  const oauth = !cli && context.connection.providerKey === "claude-code" && context.connection.authType === "oauth";
  const wantsFast = Boolean((cli || oauth) && modelParams?.some(param => param.id === "speed" && param.value === "fast"));
  const cliModel = cli ? providerModelsForConnection(context.connection).find(model => model.id === context.modelId) : undefined;
  if (cli) {
    if (!cliModel) {
      throw new Error("This model is no longer listed by the connected Claude Code CLI. Refresh models in Settings.");
    }
    if (wantsFast) {
      // The UI's cached capabilities are not permission to spend credits.
      if (!cli.prepared || !claudeModelSupportsFast(cliModel)) {
        throw new Error("Claude Fast Mode isn't available for this connection and model. Choose Standard speed.");
      }
      const fresh = await discoverClaudeCliModels(cli.owner, cli.connection);
      if (!claudeModelSupportsFast(fresh.find(model => model.id === context.modelId))) {
        throw new Error("Claude Code no longer reports Fast Mode as available. No prompt was sent. Choose Standard speed.");
      }
      context.signal.throwIfAborted();
    } else await assertClaudeCliSubscription(cli, context.signal);
  } else if (oauth && wantsFast) {
    // Same rule as CLI: cached picker capabilities are not permission to spend credits.
    const listed = providerModelsForConnection(context.connection).find(model => model.id === context.modelId);
    if (!claudeModelSupportsFast(listed)) {
      throw new Error("Claude Fast Mode isn't available for this connection and model. Choose Standard speed.");
    }
    const fresh = await discoverClaudeOAuthModels({ ownerId: context.connection.ownerId, secret: context.connection.secret });
    if (!claudeModelSupportsFast(fresh.find(model => model.id === context.modelId))) {
      throw new Error("Claude Code no longer reports Fast Mode as available. No prompt was sent. Choose Standard speed.");
    }
    context.signal.throwIfAborted();
  }
  const sessionBinding = getProviderSessionBinding(
    context.chat,
    "claude-agent",
    context.connection.id,
  );
  const legacyPreviousId = !cli && context.chat.agentId?.startsWith("claude:")
    ? context.chat.agentId.slice("claude:".length)
    : undefined;
  const previousId = sessionBinding?.lastKnownGoodCursor || legacyPreviousId;
  const agentCwd = cli?.prepared ? "/work" : getUserAgentCwd(context.job.userId);
  const runtimeMode = runtimeModeForChat(context.chat);
  const claudePermissions = claudePermissionPolicy(
    runtimeMode,
    process.geteuid?.() ?? process.getuid?.(),
  );
  const listedModel = cliModel ?? providerModelsForConnection(context.connection).find(model => model.id === context.modelId);
  const effort = claudeModelEffort(listedModel, selectedReasoning(modelParams));
  const autoCompactWindow = claudeAutoCompactWindow(
    sessionBinding?.lastContextWindow ?? resolvedContextWindow(context),
  );
  const nativeMcp=getMcpServers(providerMcpContext(context));
  if (cli?.prepared) assertPreparedGateway(nativeMcp, cli.owner);
  else assertNativeMcpServers(nativeMcp);
  const mcpServers = claudeMcpServers(nativeMcp);
  const nativeEnv = cli?.env ?? inheritedEnv({
    ...claudeOAuthEnv(context.connection.secret),
    CLAUDE_AGENT_SDK_CLIENT_APP: "metis-ai",
  });
  const options: import("@anthropic-ai/claude-agent-sdk").Options = {
    ...(cli ? { pathToClaudeCodeExecutable: cli.executable, settingSources: [] } : {}),
    // The managed SDK can now send MCP servers inside initialize. The prepared
    // broker must validate the exact HTTP gateway before Claude ever starts.
    // Older supported SDKs already use argv and simply ignore this option.
    ...(cli?.prepared ? { mcpServersDelivery: "argv" as const } : {}),
    ...(effort ? { effort } : {}),
    // Same rule as Codex: compact at Metis' threshold of the real window, not
    // only when Claude Code's default (close to the full window) is reached.
    ...((wantsFast || autoCompactWindow) ? { settings: {
      ...(wantsFast ? { fastMode: true } : {}),
      ...(autoCompactWindow ? { autoCompactWindow } : {}),
    } } : {}),
    spawnClaudeCodeProcess: (options) => cli?.prepared
      ? spawnPreparedClaude("run", cli.owner, cli.connection, options.args, options.signal)
      : spawnNative(cli?.executable ?? options.command, options.args, {
      cwd: options.cwd,
      // Do not recover API keys or OAuth tokens from the SDK's merged host environment.
      env: cli ? cli.env : nativeSdkEnvironment(options.env, nativeEnv),
      signal: options.signal,
      stdio: ["pipe", "pipe", "pipe"],
    }, cli ? [cli.profile] : []),
    cwd: agentCwd,
    // Runtime selections are CLI values (including aliases), not catalog model names.
    model: cli ? context.modelId : resolveClaudeAgentModelId(context.modelId, modelParams),
    // Disable Claude Code builtins so Metis MCP is the sole tool surface.
    tools: [] as string[],
    permissionMode: claudePermissions.permissionMode,
    ...(claudePermissions.permissionMode === "bypassPermissions"
      ? { allowDangerouslySkipPermissions: true }
      : {}),
    includePartialMessages: true,
    strictMcpConfig: true,
    ...(claudePermissions.canUseToolRequired
      ? {
          canUseTool: async (
            toolName: string,
            input: Record<string, unknown>,
            permissionOptions: {
              signal: AbortSignal;
              suggestions?: unknown;
              title?: string;
            },
          ) => {
            // Under root, this callback replaces SDK bypass for Full access.
            // Other modes delegate the configured Metis gateway tools to its
            // own runtime gate, without a second SDK approval. Use the actual
            // server names: getMcpServers currently exposes "gateway".
            if (
              runtimeMode === "full-access" ||
              Object.keys(mcpServers).some((name) =>
                toolName.startsWith(`mcp__${name}__`),
              )
            ) {
              return claudePermissionResult("allow");
            }
            if (
              shouldAutoApprove(context.chat.approvedPatterns, toolName, input)
            ) {
              return claudePermissionResult("allow");
            }
            const decision = await waitForClaudeApproval(
              context,
              toolName,
              input,
              {
                signal: permissionOptions.signal,
                title:
                  typeof permissionOptions.title === "string" &&
                  permissionOptions.title.trim()
                    ? permissionOptions.title
                    : undefined,
              },
            );
            if (decision === "allow-session") {
              const latest = getChat(context.chat.id, context.job.userId);
              updateChat(
                context.chat.id,
                {
                  approvedPatterns: [
                    ...(latest?.approvedPatterns || []),
                    approvalPatternFor(toolName, input),
                  ].slice(0, 100),
                },
                context.job.userId,
              );
            }
            return claudePermissionResult(
              decision === "deny" ? "deny" : "allow",
              Array.isArray(permissionOptions.suggestions)
                ? (permissionOptions.suggestions as ClaudePermissionUpdate[])
                : undefined,
            );
          },
        }
      : {}),
    ...(previousId ? { resume: previousId } : {}),
    env: nativeEnv,
    abortController,
    mcpServers,
    systemPrompt: providerPrompt(
      context.job,
      ["mcp"],
      false,
      modelParams,
    ),
  };
  let sessionId: string | undefined;
  let receivedText = false;
  const onClaudeToolMessage = createClaudeToolEvents(context.onTool);
  const runSignals = createClaudeRunSignals(context);
  let usage: ProviderResult["usage"] | undefined;
  let sessionCostUsd: number | undefined;
  let servedModelId: string | undefined;
  let lastCallContextTokens: number | undefined;
  const prompt = previousId ? providerCurrentTurnPrompt(context) : nativeRecoveryPrompt(context);
  const fastGate = wantsFast ? claudeFastPromptGate(prompt) : null;
  const conversation = query({ prompt: fastGate ? fastGate.messages : prompt, options });
  const cancellationWatcher = setInterval(() => {
    if (context.signal.aborted) abortController.abort();
  }, 100);
  try {
    if (fastGate) {
      await waitForClaudeFastReady(conversation.initializationResult(), abortController.signal);
      context.signal.throwIfAborted();
      fastGate.release();
    }
    for await (const message of conversation) {
      const record = asRecord(message);
      onClaudeToolMessage(record);
      runSignals.handle(record);
      lastCallContextTokens = claudeCallContextTokens(record) ?? lastCallContextTokens;
      sessionId ||= asString(record.session_id);
      if (sessionId) updateProviderSessionBinding({ chatId: context.chat.id, ownerId: context.job.userId,
        execution: "claude-agent", connectionId: context.connection.id, contextOwner: "native",
        candidateCursor: sessionId, promoteCursor: true, modelId: context.modelId });
      // SDK limit events carry authoritative Unix reset timestamps; warning/allowed events are not failures.
      if (record.type === "rate_limit_event") {
        const info = asRecord(record.rate_limit_info);
        if ((cli || oauth) && context.job.userId) {
          recordClaudeQuotaWindow(context.job.userId, context.connection.id, info);
        }
        if (info.status === "rejected") {
          const evidence = { ...info, code: "rate_limit_exceeded" };
          if (providerRateLimit(evidence)) throw providerErrorWithCause("Provider rate limit reached.", evidence);
          throw new Error("Provider rate limit reached; reset time unavailable.");
        }
      }
      if (record.type === "result" && record.is_error === true) {
        throw providerErrorWithCause(asString(record.result) || "Claude provider turn failed.", record);
      }
      if (record.type === "stream_event") {
        const event = asRecord(record.event);
        const delta = asRecord(event.delta);
        if (delta.type === "text_delta") {
          const text = asString(delta.text);
          if (text) {
            receivedText = true;
            context.onText(text);
          }
        }
      } else if (record.type === "assistant") {
        // The API names the concrete model behind an alias such as "opus" or "default".
        servedModelId = claudeServedModel(asRecord(record.message).model) ?? servedModelId;
        if (!receivedText) {
          const text = extractClaudeText(record);
          if (text) context.onText(text);
        }
      } else if (record.type === "result") {
        const result = asString(record.result);
        if (!receivedText && result) context.onText(result);
        const recordUsage = asRecord(record.usage);
        const modelUsage = claudeModelUsageMetadata(record.modelUsage);
        const inputTokens = finiteNumber(recordUsage.input_tokens);
        const outputTokens = finiteNumber(recordUsage.output_tokens);
        const cachedInputTokens = finiteNumber(recordUsage.cache_read_input_tokens);
        const cacheWriteInputTokens = finiteNumber(recordUsage.cache_creation_input_tokens);
        const totalProcessedTokens = claudeTurnProcessedTokens(recordUsage);
        sessionCostUsd = modelUsage.sessionCostUsd ?? finiteNumber(record.total_cost_usd);
        const costUsd = claudeTurnCostUsd({
          sessionCostUsd, resumedSessionId: previousId, sessionId: sessionId || asString(record.session_id),
          baseline: sessionBinding ? { sessionId: sessionBinding.lastKnownGoodCursor, costUsd: sessionBinding.lastSessionCostUsd } : undefined,
        });
        usage = {
          // result.usage is this turn only; mark it so totals are never taken as session sums.
          tokenUsageScope: "turn" as const,
          ...(servedModelId ? { servedModelId } : {}),
          ...(inputTokens !== undefined ? { inputTokens } : {}),
          ...(outputTokens !== undefined ? { outputTokens } : {}),
          ...(cachedInputTokens !== undefined ? { cachedInputTokens } : {}),
          ...(cacheWriteInputTokens !== undefined ? { cacheWriteInputTokens } : {}),
          // Never the turn-wide sum (see claudeCallContextTokens).
          ...(lastCallContextTokens ? { usedTokens: lastCallContextTokens } : {}),
          ...(modelUsage.contextWindow ? { maxTokens: modelUsage.contextWindow } : {}),
          ...(modelUsage.maxOutputTokens ? { maxOutputTokens: modelUsage.maxOutputTokens } : {}),
          ...(totalProcessedTokens !== undefined ? { totalProcessedTokens } : {}),
          ...(costUsd !== undefined ? { costUsd } : {}),
        };
      }
    }
    try {
      const contextUsage = await conversation.getContextUsage();
      usage = {
        ...(usage || {}),
        usedTokens: contextUsage.totalTokens,
        maxTokens: contextUsage.maxTokens,
        compactsAutomatically: contextUsage.isAutoCompactEnabled,
        ...(typeof contextUsage.autoCompactThreshold === "number"
          ? { autoCompactThreshold: contextUsage.autoCompactThreshold }
          : {}),
      };
    } catch {
      // Older Claude Code/SDK builds may not expose the control API. Keep the
      // modelUsage/registry fallback instead of inventing a window.
    }
  } finally {
    runSignals.finish();
    clearInterval(cancellationWatcher);
    fastGate?.close();
    conversation.close();
  }
  if (sessionId) {
    updateProviderSessionBinding({
      chatId: context.chat.id,
      ownerId: context.job.userId,
      execution: "claude-agent",
      connectionId: context.connection.id,
      contextOwner: "native",
      candidateCursor: sessionId,
      promoteCursor: true,
      modelId: context.modelId,
      // inputTokens is turn-wide, never a context size.
      ...(usage?.usedTokens !== undefined ? { lastContextTokens: usage.usedTokens } : {}),
      ...(usage?.maxTokens !== undefined ? { lastContextWindow: usage.maxTokens } : {}),
      ...(sessionCostUsd !== undefined ? { lastSessionCostUsd: sessionCostUsd } : {}),
    });
  }
  return {
    agentId: sessionId ? `claude:${sessionId}` : undefined,
    usage,
  };
}

export const claudeAdapter: ProviderAdapterShape = {
  key: "claude-agent",
  capabilities: {
    contextOwner: "native",
    contextUsage: "last-request",
    persistentThreads: true,
    interruptibleTurns: true,
    interactiveRequests: true,
    sessionModelSwitch: "in-session",
    nativeSubagents: true,
    nativeContextTelemetry: true,
  },
  startSession: () => unsupported("startSession", "claude-agent"),
  sendTurn: () => unsupported("sendTurn", "claude-agent"),
  interrupt: () => unsupported("interrupt", "claude-agent"),
  respondToRequest: () => unsupported("respondToRequest", "claude-agent"),
  respondToUserInput: () => unsupported("respondToUserInput", "claude-agent"),
  stopSession: async () => {},
  readThread: () => unsupported("readThread", "claude-agent"),
  rollbackThread: () => unsupported("rollbackThread", "claude-agent"),
  // eslint-disable-next-line require-yield -- ready-signal only; no turn history to replay while the facade owns the listener
  async *streamEvents(context) {
    context.onStream({ type: "runtime.stream.ready", provider: "claude-agent" });
  },
  runTurn: runClaude,
};

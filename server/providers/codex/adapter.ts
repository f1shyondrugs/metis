import { prepareCodexInput } from "@/server/providers/codex/input";
import { createCodexInstructionFile } from "@/server/providers/codex/instructions";
import { buildProviderPromptParts } from "@/server/providers/prompt-context";
import { codexEventsUntilCompleted, isCodexReconnectNotice } from "@/server/providers/codex/events";
import { USER_INPUT_TRANSPORT_TIMEOUT_MS } from "@/packages/mcp-gateway/src/policy/user-question-gate.mjs";
import { codexLimitErrorFromRollout } from "@/server/providers/codex/rate-limit";
import { providerErrorWithCause } from "@/server/providers/provider-rate-limit";
import { readFile, rm } from "node:fs/promises";
import path from "node:path";
import type { CodexOptions } from "@openai/codex-sdk";
import { attachCodexGeneratedImages } from "./generated-images";
import { loadManagedProviderSdk } from "../managed-cli";
import { config } from "@/server/runtime/config";
import { createCodexHome } from "@/server/providers/codex/home";
import { readCodexThreadContext } from "@/server/providers/codex/context";
import { codexContextConfig } from "@/server/providers/codex/context-config";
import { providerModelsForConnection } from "@/server/providers/discovery";
import { codexUsageTotals, codexTurnUsage, readCodexThreadUsage } from "@/server/providers/codex/usage";
import { codexCliExecutable } from "@/server/providers/codex/cli";
import { getMcpServers } from "@/server/runtime/mcp";
import { updateProviderConnection } from "@/server/providers/provider-connections";
import { getProviderSessionBinding, updateProviderSessionBinding } from "@/server/providers/session-bindings";
import { classifyToolKind } from "@/shared/contracts/tool-call-display";
import type { ToolPart } from "@/server/db/types";

import { getUserAgentCwd } from "@/server/runtime/mcp";
import {assertNativeMcpServers,codexNativeExecutable} from "../native-sandbox";
import {readSafeFile} from "@/server/workspaces/safe-file-read";
import {
  RUNTIME_MODE_TO_CODEX,
  runtimeModeForChat,
} from "@/shared/contracts/runtime-mode";
import {
  codexReasoningEffortForSelection,
  codexServiceTierForSelection,
} from "@/server/providers/codex/reasoning";
import { codexEventsWithResumeRetry } from "@/server/providers/codex/resume";
import { asRecord } from "@/shared/utils/record";
import {
  asString,
  effectiveModelParams,
  inheritedEnv,
  nativeRecoveryPrompt,
  providerCurrentTurnPrompt,
  providerMcpContext,
  resolvedContextWindow,
  type ProviderContext,
} from "../adapters/provider-support";
import {
  unsupported,
  type ProviderAdapterShape,
  type ProviderResult,
} from "../adapters/contract";

/** Delegate first-party tool authorization to Metis, not a second Codex prompt.
 * The gateway still enforces runtime approvals, mode/capability/account policies.
 * Do not apply this configuration to arbitrary third-party MCP servers.
 */
export function codexGatewayMcpConfig(mcp: { type: string; url?: string; command?: string; args?: string[]; env?: Record<string, string> }, bearerToken?: string) {
  return {
    ...(mcp.type === "http"
      ? { url: mcp.url!, ...(bearerToken ? { bearer_token_env_var: "METIS_MCP_SESSION_TOKEN" } : {}) }
      : { command: mcp.command!, args: mcp.args || [], env: mcp.env || {} }),
    tool_timeout_sec: Math.floor(USER_INPUT_TRANSPORT_TIMEOUT_MS / 1000),
    default_tools_approval_mode: "approve",
  };
}

/**
 * Metis keeps Codex's own tools off and exposes its gateway over MCP. Image generation is the one built-in
 * tool that stays available for ChatGPT-login connections: it runs on the account's Codex limits and the
 * adapter attaches its output files to the chat. API-key connections keep it off.
 */
export function codexMcpOnlyConfig(options: { imageGeneration?: boolean } = {}) {
  return {
    features: {
      shell_tool: false,
      unified_exec: false,
      apps: false,
      browser_use: false,
      browser_use_external: false,
      browser_use_full_cdp_access: false,
      computer_use: false,
      multi_agent: false,
      goals: false,
      hooks: false,
      image_generation: options.imageGeneration === true,
      in_app_browser: false,
      plugins: false,
      skill_mcp_dependency_install: false,
      skill_search: false,
      tool_suggest: false,
      view_image: false,
      workspace_dependencies: false,
    },
    web_search: "disabled",
  } as const;
}

export function codexTool(
  item: Record<string, unknown>,
  status: ToolPart["status"] = "completed",
): ToolPart | null {
  const type = asString(item.type);
  // SDK diagnostic/error items are not executable tools. Actual provider
  // failures arrive as turn.failed/error events and are handled by runCodex.
  // Rendering these items as tools produced misleading "Codex error" rows for
  // harmless config diagnostics while the run continued normally.
  if (!type || type === "agent_message" || type === "reasoning" || type === "error") return null;

  if (type === "todo_list") {
    const items = Array.isArray(item.items) ? item.items : [];
    const todos = items.flatMap((value, index) => {
      if (!value || typeof value !== "object" || Array.isArray(value)) return [];
      const entry = value as Record<string, unknown>;
      const content = asString(entry.text) || asString(entry.content) || asString(entry.title);
      if (!content.trim()) return [];
      const completed = entry.completed === true;
      const rawStatus = asString(entry.status).trim().toLowerCase();
      const todoStatus = completed || /^(completed|complete|done)$/.test(rawStatus)
        ? "completed"
        : /^(in[_ -]?progress|running|active)$/.test(rawStatus)
          ? "in_progress"
          : "pending";
      return [{
        id: asString(entry.id) || `codex-todo-${index}`,
        content: content.trim(),
        status: todoStatus,
      }];
    });
    return {
      id: asString(item.id) || crypto.randomUUID(),
      name: "Tasks",
      // A todo_list event is a state snapshot, not a long-running tool call.
      // Individual task status carries progress; the card itself should not spin.
      status: "completed",
      kind: "todo",
      ...(todos.length ? { todos } : {}),
    };
  }

  const mcpName =
    asString(item.tool) || asString(item.tool_name) || asString(item.name);
  const output = item.aggregated_output ?? item.output;
  const mcpResult =
    item.result && typeof item.result === "object"
      ? JSON.stringify(item.result)
      : undefined;
  const name =
    type === "command_execution"
      ? "Codex command"
      : type === "file_change"
        ? "Codex file change"
        : type === "mcp_tool_call"
          ? mcpName || "call_mcp_tool"
          : `Codex ${type.replaceAll("_", " ")}`;
  const kind = classifyToolKind(mcpName || name, item.arguments, item.output);
  return {
    id: asString(item.id) || crypto.randomUUID(),
    name,
    status,
    ...(type === "mcp_tool_call" ? { source: "mcp" as const } : {}),
    kind:
      type === "file_change"
        ? "edit"
        : type.includes("command")
          ? "shell"
          : kind,
    ...(item.command ? { input: JSON.stringify(item.command) } : {}),
    ...(item.arguments ? { input: JSON.stringify(item.arguments) } : {}),
    ...(output !== undefined ? { result: asString(output) } : {}),
    ...(mcpResult ? { result: mcpResult } : {}),
  };
}

async function persistCodexOAuthHome(
  context: ProviderContext,
  home: {
    authFile: string;
  },
) {
  if (context.connection.authType !== "oauth" || !context.job.userId) return;
  try {
    const official = JSON.parse(readSafeFile(home.authFile).toString("utf8")) as {
      tokens?: {
        access_token?: string;
        refresh_token?: string;
        id_token?: string;
        account_id?: string;
      };
    };
    const tokens = official.tokens;
    if (!tokens?.access_token || !tokens.refresh_token) return;
    const existing = JSON.parse(context.connection.secret || "{}") as Record<
      string,
      unknown
    >;
    const previous =
      existing["openai-codex"] && typeof existing["openai-codex"] === "object"
        ? (existing["openai-codex"] as Record<string, unknown>)
        : {};
    updateProviderConnection(context.connection.id, context.job.userId, {
      secret: JSON.stringify({
        ...existing,
        "openai-codex": {
          ...previous,
          type: "oauth",
          access: tokens.access_token,
          refresh: tokens.refresh_token,
          ...(tokens.id_token || previous.idToken
            ? { idToken: tokens.id_token || previous.idToken }
            : {}),
          ...(tokens.account_id || previous.accountId
            ? { accountId: tokens.account_id || previous.accountId }
            : {}),
          expires: Date.now() + 3_600_000,
        },
      }),
      enabled: true,
    });
  } catch {
    // Keep the previous encrypted credentials if the CLI did not write a refresh.
  }
}

async function runCodex(context: ProviderContext): Promise<ProviderResult> {
  const { Codex } = await loadManagedProviderSdk("codex-sdk", () => import("@openai/codex-sdk"));
  if (
    (context.connection.authType === "account" ||
      context.connection.authType === "oauth") &&
    !context.connection.secret?.trim()
  ) {
    throw new Error("Codex credentials are not configured.");
  }
  if (
    context.connection.authType === "api_key" &&
    !context.connection.secret?.trim()
  ) {
    throw new Error("Codex API-key authentication requires a key.");
  }
  const persistentHome =
    (context.connection.authType === "oauth" || context.connection.authType === "account") && context.job.userId
      ? path.join(
          config.dataDir,
          "provider-sessions",
          "codex",
          context.job.userId,
          context.connection.id,
        )
      : undefined;
  const codexHome =
    context.connection.authType === "account" ||
    context.connection.authType === "oauth"
      ? await createCodexHome(
          context.connection.secret,
          context.connection.authType,
          persistentHome,
        )
      : undefined;
  let instructionsFile: string | undefined;
  let imageInput: ReturnType<typeof prepareCodexInput> | undefined;
  // Set once the turn starts; read in finally to collect images the turn generated.
  let generatedImageScan: { sinceMs: number; threadId: () => string | undefined } | undefined;
  try {
    const agentCwd = getUserAgentCwd(context.job.userId);
    const nativeMcp=getMcpServers(providerMcpContext(context));assertNativeMcpServers(nativeMcp);
    const mcp = nativeMcp.gateway;
    const bearerToken = mcp.type === "http"
      ? mcp.headers?.Authorization?.replace(/^Bearer\s+/i, "").trim()
      : undefined;
    const env = inheritedEnv({
      ...(codexHome ? { CODEX_HOME: codexHome.home } : {}),
      ...(bearerToken ? { METIS_MCP_SESSION_TOKEN: bearerToken } : {}),
    });
    const codexMcp = codexGatewayMcpConfig(mcp, bearerToken);
    const modelParams = effectiveModelParams(context.chat, context.job);
    const serviceTier = codexServiceTierForSelection(modelParams);
    const selectedModel = providerModelsForConnection(context.connection).find(model => model.id === context.modelId);
    const promptParts = buildProviderPromptParts({ job: context.job, toolNames: ["metis_ai"], nativeTools: true });
    instructionsFile = createCodexInstructionFile(promptParts.instructions, codexHome?.home);
    // A CODEX_HOME exists exactly for ChatGPT-login connections (oauth/account), and only there can the
    // adapter find and attach the generated files.
    const modeConfig = codexMcpOnlyConfig({ imageGeneration: Boolean(codexHome) });
    const codexConfig: NonNullable<CodexOptions["config"]> = {
      model_instructions_file: instructionsFile,
      ...codexContextConfig(selectedModel, modelParams),
      ...(codexHome ? { cli_auth_credentials_store: "file" } : {}),
      ...(serviceTier ? { service_tier: serviceTier } : {}),
      ...modeConfig,
      ...(serviceTier === "fast" ? { features: { ...modeConfig.features, fast_mode: true } } : {}),
      mcp_servers: { metis_ai: codexMcp },
    };
    const isolated=codexNativeExecutable(codexCliExecutable(),env);
    const codex = new Codex({
      codexPathOverride: isolated.executable,
      ...(context.connection.authType === "api_key" && context.connection.secret
        ? { apiKey: context.connection.secret }
        : {}),
      config: codexConfig,
      env:isolated.env,
    });
    const sessionBinding = getProviderSessionBinding(
      context.chat,
      "codex-sdk",
      context.connection.id,
    );
    const legacyPreviousId = context.chat.agentId?.startsWith("codex:")
      ? context.chat.agentId.slice("codex:".length)
      : undefined;
    const previousId = sessionBinding?.lastKnownGoodCursor || legacyPreviousId;
    const threadOptions = {
      model: context.modelId,
      ...(codexReasoningEffortForSelection(context.modelId, modelParams)
        ? {
            modelReasoningEffort: codexReasoningEffortForSelection(
              context.modelId,
              modelParams,
            ),
          }
        : {}),
      workingDirectory: agentCwd,
      skipGitRepoCheck: true,
      ...RUNTIME_MODE_TO_CODEX[runtimeModeForChat(context.chat)],
    };
    const thread = previousId
      ? codex.resumeThread(previousId, threadOptions)
      : codex.startThread(threadOptions);
    // Resumed SDK turns report lifetime counters. Capture the baseline before
    // any new call, including consumption from a previously interrupted turn.
    const usageBaseline = previousId
      ? (codexHome ? readCodexThreadUsage(codexHome.home, previousId) : undefined) || sessionBinding?.lastUsageTotals
      : undefined;
    const turnStartedAt = Date.now();
    generatedImageScan = { sinceMs: turnStartedAt, threadId: () => thread.id ?? undefined };
    const prompt = [
      promptParts.context,
      previousId
        ? providerCurrentTurnPrompt(context)
        : nativeRecoveryPrompt(context),
    ]
      .filter(Boolean)
      .join("\n\nUser request:\n");
    imageInput = prepareCodexInput(prompt, context.job, selectedModel, codexHome?.home);
    const events = codexEventsWithResumeRetry(async () => {
      const streamed = await thread.runStreamed(imageInput!.input, { signal: context.signal });
      return streamed.events;
    }, { resume: Boolean(previousId), signal: context.signal });
    let usage: ProviderResult["usage"] | undefined;
    let emittedAgentMessage = false;
    for await (const event of codexEventsUntilCompleted(events, context.signal)) {
      // Persist the native thread as soon as the provider assigns it, including failed turns.
      if (event.type === "thread.started") {
        updateProviderSessionBinding({ chatId: context.chat.id, ownerId: context.job.userId,
          execution: "codex-sdk", connectionId: context.connection.id, contextOwner: "native",
          candidateCursor: event.thread_id, promoteCursor: true, modelId: context.modelId });
      }
      context.onStream({
        type: event.type,
        ...("item" in event ? { item: event.item } : {}),
        ...("usage" in event ? { usage: event.usage } : {}),
        ...("message" in event ? { message: event.message } : {}),
        ...("error" in event ? { error: event.error } : {}),
      });
      if (event.type === "turn.completed") {
        const reported = codexUsageTotals(event.usage);
        const resumed = Boolean(previousId && thread.id === previousId);
        const currentTotals = codexHome && thread.id
          ? readCodexThreadUsage(codexHome.home, thread.id)
          : undefined;
        const consumed = reported && codexTurnUsage(reported, usageBaseline, currentTotals, resumed);
        usage = {
          ...(consumed ? { ...consumed, totalTokens: consumed.inputTokens + consumed.outputTokens, tokenUsageScope: "turn" as const } : {}),
          // Consumption across calls and current context size are separate.
          ...(codexHome && thread.id ? readCodexThreadContext(codexHome.home, thread.id) : {}),
        };
        if (thread.id && (currentTotals || reported)) {
          updateProviderSessionBinding({ chatId: context.chat.id, ownerId: context.job.userId,
            execution: "codex-sdk", connectionId: context.connection.id, contextOwner: "native",
            candidateCursor: thread.id, promoteCursor: true,
            lastUsageTotals: currentTotals || reported });
        }
      } else if (event.type === "turn.failed") {
        throw codexHome && thread.id
          ? codexLimitErrorFromRollout(event.error, codexHome.home, thread.id, turnStartedAt)
          : providerErrorWithCause(event.error.message, event.error);
      } else if (event.type === "error") {
        if (isCodexReconnectNotice(event.message)) continue;
        throw codexHome && thread.id
          ? codexLimitErrorFromRollout(event, codexHome.home, thread.id, turnStartedAt)
          : providerErrorWithCause(event.message, event);
      } else if (
        event.type === "item.started" ||
        event.type === "item.updated" ||
        event.type === "item.completed"
      ) {
        const item = asRecord(event.item);
        if (asString(item.type) === "agent_message") {
          const text = asString(item.text).trim();
          if (text) {
            // Codex emits complete assistant-message items rather than token
            // deltas. Keep separate progress messages as separate paragraphs so
            // they never glue together as "...Zugänge.Danach..." in the UI.
            context.onText(`${emittedAgentMessage ? "\n\n" : ""}${text}`);
            emittedAgentMessage = true;
          }
        } else {
          const tool = codexTool(
            item,
            event.type === "item.completed" ? "completed" : "running",
          );
          if (tool) context.onTool(tool);
        }
      }
    }
    if (thread.id) {
      updateProviderSessionBinding({
        chatId: context.chat.id,
        ownerId: context.job.userId,
        execution: "codex-sdk",
        connectionId: context.connection.id,
        contextOwner: "native",
        candidateCursor: thread.id,
        promoteCursor: true,
        modelId: context.modelId,
        ...(usage?.usedTokens !== undefined ? { lastContextTokens: usage.usedTokens } : {}),
        ...(usage?.usedTokens !== undefined ? { lastContextWindow: usage.maxTokens ?? resolvedContextWindow(context) } : {}),
      });
    }
    return {
      agentId: thread.id ? `codex:${thread.id}` : undefined,
      usage,
    };
  } finally {
    imageInput?.dispose();
    if (instructionsFile) await rm(instructionsFile, { force: true }).catch(() => undefined);
    // Before the home is removed: a cancelled run publishes nothing, a failed one still keeps what was paid for.
    if (codexHome && generatedImageScan && !context.signal.aborted) {
      await attachCodexGeneratedImages({
        home: codexHome.home,
        sinceMs: generatedImageScan.sinceMs,
        threadId: generatedImageScan.threadId(),
        chatId: context.chat.id,
        jobId: context.job.id,
        ownerId: context.job.userId,
      });
    }
    if (codexHome) {
      await persistCodexOAuthHome(context, codexHome);
      if (codexHome.temporary) {
        await rm(codexHome.home, { recursive: true, force: true }).catch(
          () => undefined,
        );
      } else {
        await rm(codexHome.authFile, { force: true }).catch(() => undefined);
      }
    }
  }
}



export const codexAdapter: ProviderAdapterShape = {
  key: "codex-sdk",
  capabilities: {
    progressDelivery: "buffered",
    contextOwner: "native",
    contextUsage: "last-request",
    persistentThreads: true,
    interruptibleTurns: true,
    interactiveRequests: false,
    sessionModelSwitch: "restart-resume",
    nativeSubagents: true,
    nativeContextTelemetry: true,
  },
  startSession: () => unsupported("startSession", "codex-sdk"),
  sendTurn: () => unsupported("sendTurn", "codex-sdk"),
  interrupt: () => unsupported("interrupt", "codex-sdk"),
  respondToRequest: () => unsupported("respondToRequest", "codex-sdk"),
  respondToUserInput: () => unsupported("respondToUserInput", "codex-sdk"),
  stopSession: async () => {},
  readThread: () => unsupported("readThread", "codex-sdk"),
  rollbackThread: () => unsupported("rollbackThread", "codex-sdk"),
  // Adapter shape requires an async iterable even though Codex streams inside runTurn.
  // eslint-disable-next-line require-yield
  async *streamEvents(context) {
    context.onStream({ type: "runtime.stream.ready", provider: "codex-sdk" });
  },
  runTurn: runCodex,
};

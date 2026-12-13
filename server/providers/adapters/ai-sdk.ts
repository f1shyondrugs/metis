import { waitForJobUserInput } from "@/server/agents/user-question-wait";
import { readWorkerBtwContext } from "@/server/chats/run-context";
import {
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { streamText, type ModelMessage, type ToolSet } from "ai";
import { createOAuthProvider, ensureAntigravityProjectId, type OAuthProviderKey } from "@/server/providers/oauth";
import { updateProviderConnection } from "@/server/providers/provider-connections";
import {
  agentToolsFor,
  aiModel,
  aiReasoningForSelection,
  anthropicProviderOptionsForSelection,
  consumeAiStream,
  effectiveModelParams,
  modelMessages,
  providerNativeSearchTools,
  providerOptionsFor,
  providerPrompt,
  resolvedContextWindow,
  stripProviderReasoning,
  type ProviderContext,
} from "./provider-support";
import { createAiSdkStepGuard } from "@/server/agents/agent-efficiency";
import { unsupported, type ProviderAdapterShape, type ProviderResult } from "./contract";
import { contextModeOf, estimateContextTokens } from "@/shared/model-picker/context-window";

function btwAwareMessages(context: ProviderContext) {
  let previous: string | undefined;
  return (messages: ModelMessage[]): ModelMessage[] => {
    const notes = readWorkerBtwContext(context.job.id, context.job.chatId, context.job.userId);
    const clean = stripProviderReasoning(messages);
    // This SDK carries prepareStep messages across steps. Keep unchanged
    // context in place; replace only the block that this run inserted.
    const index = previous === undefined ? -1 : clean.findLastIndex(message => message.role === "user" && message.content === previous);
    if (notes && notes === previous && index >= 0) return clean;
    previous = notes;
    const unannotated = index < 0 ? clean : clean.filter((_message, i) => i !== index);
    return notes ? [...unannotated, { role: "user", content: notes }] : unannotated;
  };
}

async function runAiSdk(context: ProviderContext): Promise<ProviderResult> {
  const tools = {
    ...(await agentToolsFor(context)),
    ...providerNativeSearchTools(context),
  };
  const instructions = providerPrompt(
    context.job,
    Object.keys(tools),
    false,
    effectiveModelParams(context.chat, context.job),
  );
  const reservedTokens = estimateContextTokens(instructions);
  const messages = modelMessages(
    context.chat,
    context.job,
    resolvedContextWindow(context),
    contextModeOf(effectiveModelParams(context.chat, context.job)),
    context.onCompaction,
    reservedTokens,
      context.onCompactionDecision,
  );
  const guardStep = createAiSdkStepGuard();
  const withContext = btwAwareMessages(context);
  const stream = (nextMessages: ModelMessage[]) =>
    streamText({
      maxRetries: 0,
      model: aiModel(
        context.connection.providerKey,
        context.modelId,
        context.connection,
      ),
      instructions,
      messages: nextMessages,
      tools,
      reasoning: aiReasoningForSelection(
        context.connection.providerKey,
        effectiveModelParams(context.chat, context.job),
      ),
      providerOptions: providerOptionsFor(context),
      prepareStep: async ({ messages, steps }) => {
        await waitForJobUserInput(context.job.id, context.job.userId, context.signal);
        guardStep(steps);
        return { messages: withContext(messages) };
      },
      abortSignal: context.signal,
      stopWhen: () => false,
    });
  return {
    usage: await consumeAiStream(
      stream(messages),
      context,
      tools,
      messages,
      stream,
      reservedTokens,
    ),
  };
}

async function runOAuthAiSdk(
  context: ProviderContext,
  providerKey: OAuthProviderKey,
): Promise<ProviderResult> {
  if (!context.connection.secret) {
    throw new Error(
      "OAuth connection is not completed yet. Connect the provider first.",
    );
  }
  const tempDir = await mkdtemp(path.join(os.tmpdir(), "ai-chat-oauth-run-"));
  const authFile = path.join(tempDir, "oauth.json");
  let authPayload = context.connection.secret;
  if (providerKey === "antigravity") {
    try {
      const parsed = JSON.parse(authPayload) as Record<string, unknown>;
      const token =
        parsed.token && typeof parsed.token === "object"
          ? (parsed.token as Record<string, unknown>)
          : undefined;
      if (
        token &&
        typeof token.access_token === "string" &&
        typeof token.refresh_token === "string"
      ) {
        const expiry =
          typeof token.expiry === "string" ? Date.parse(token.expiry) : NaN;
        authPayload = JSON.stringify({
          "google-gemini-cli": {
            type: "oauth",
            access: token.access_token,
            refresh: token.refresh_token,
            expires: Number.isFinite(expiry) ? expiry : Date.now() + 3_600_000,
            ...(typeof context.connection.config.project === "string"
              ? { projectId: context.connection.config.project }
              : {}),
          },
        });
      }
    } catch {
      // The provider-specific OAuth adapter will report malformed credentials.
    }
  }
  await writeFile(authFile, authPayload, { encoding: "utf8", mode: 0o600 });
  try {
    if (providerKey === "antigravity") {
      await ensureAntigravityProjectId(
        authFile,
        typeof context.connection.config.project === "string"
          ? context.connection.config.project
          : undefined,
      );
    }
    const provider = await createOAuthProvider(providerKey, authFile);
    const oauthModelId = context.modelId;
    const oauthTools = {
      ...(await agentToolsFor(context)),
      ...providerNativeSearchTools(context),
    };
    const instructions = providerPrompt(
      context.job,
      Object.keys(oauthTools),
      false,
      effectiveModelParams(context.chat, context.job),
      providerKey,
    );
    const reservedTokens = estimateContextTokens(instructions);
    const messages = modelMessages(
      context.chat,
      context.job,
      resolvedContextWindow(context),
      contextModeOf(effectiveModelParams(context.chat, context.job)),
      context.onCompaction,
      reservedTokens,
      context.onCompactionDecision,
    );
    const guardStep = createAiSdkStepGuard();
    const withContext = btwAwareMessages(context);
    const stream = (nextMessages: ModelMessage[]) =>
      streamText({
        maxRetries: 0,
        model: provider.languageModel(oauthModelId),
        instructions,
        messages: nextMessages,
        tools: oauthTools,
        reasoning: aiReasoningForSelection(
          providerKey,
          effectiveModelParams(context.chat, context.job),
        ),
        providerOptions: providerOptionsFor(context),
        stopWhen: () => false,
        prepareStep: async ({ messages, steps }) => {
          await waitForJobUserInput(context.job.id, context.job.userId, context.signal);
          guardStep(steps);
          return { messages: withContext(messages) };
        },
        abortSignal: context.signal,
      });
    const usage = await consumeAiStream(
      stream(messages),
      context,
      oauthTools,
      messages,
      stream,
      reservedTokens,
    );
    const refreshedAuth = await readFile(authFile, "utf8").catch(
      () => context.connection.secret,
    );
    if (refreshedAuth !== authPayload && context.job.userId) {
      updateProviderConnection(context.connection.id, context.job.userId, {
        secret: refreshedAuth,
        enabled: true,
      });
    }
    return {
      usage: {
        ...usage,
      },
    };
  } finally {
    await rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
  }
}



export const aiSdkAdapter: ProviderAdapterShape = {
  key: "ai-sdk",
  capabilities: {
    contextOwner: "metis",
    contextUsage: "last-request",
    persistentThreads: false,
    interruptibleTurns: true,
    interactiveRequests: false,
    sessionModelSwitch: "unsupported",
    nativeSubagents: false,
    nativeContextTelemetry: false,
  },
  startSession: () => unsupported("startSession", "ai-sdk"),
  sendTurn: () => unsupported("sendTurn", "ai-sdk"),
  interrupt: () => unsupported("interrupt", "ai-sdk"),
  respondToRequest: () => unsupported("respondToRequest", "ai-sdk"),
  respondToUserInput: () => unsupported("respondToUserInput", "ai-sdk"),
  stopSession: async () => {},
  readThread: () => unsupported("readThread", "ai-sdk"),
  rollbackThread: () => unsupported("rollbackThread", "ai-sdk"),
  // eslint-disable-next-line require-yield -- ready-signal only; no turn history to replay while the facade owns the listener
  async *streamEvents(context) {
    // Runtime events are emitted by the adapter while a turn is active. The
    // facade currently owns this process-wide listener, so a cold stream has
    // no buffered turn history to replay.
    context.onStream({ type: "runtime.stream.ready", provider: "ai-sdk" });
  },
  runTurn: runAiSdk,
};

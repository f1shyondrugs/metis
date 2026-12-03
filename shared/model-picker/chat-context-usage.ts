import { latestCompactionAfterTokens } from "@/shared/model-picker/context-window";
import { parseModelKey, type ParsedModelKey } from "@/shared/model-picker/types";
import type { ChatMessage } from "@/server/db/store";

export type ContextSample = ParsedModelKey & {
  used: number;
  estimated: boolean;
  completedAt: string;
  contextWindow?: number;
  configuredContextWindow?: number;
  contextWindowSource?: NonNullable<ChatMessage["runMetadata"]>["contextWindowSource"];
};

export type ChatContextUsage = { estimatedTokens: number; samples: ContextSample[] };

const positive = (value: number | undefined) =>
  typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;

/** Project only the count and its binding, never transcript or billing data. */
export function contextSample(message: ChatMessage): ContextSample | undefined {
  const run = message.role === "assistant" ? message.runMetadata : undefined;
  if (!run?.modelId) return;
  const key = parseModelKey(run.modelId);
  // A bare provider model ID is not necessarily a Metis model key.
  const providerKey = run.providerId || key.providerKey;
  const modelId = run.providerId && !run.modelId.startsWith(run.providerId + ":") ? run.modelId : key.modelId;
  const after = latestCompactionAfterTokens({ messages: [message] });
  const contextUsed = positive(run.contextUsedTokens);
  const used = after && (!contextUsed || contextUsed > after * 1.25)
    ? after : contextUsed ?? positive(run.inputTokens);
  if (used === undefined) return;
  return {
    providerKey, modelId, connectionId: run.connectionId ?? key.connectionId,
    // Older runners copied their estimated input into contextUsedTokens.
    used, estimated: after === undefined && (contextUsed === undefined || contextUsed === run.inputTokens)
      && run.inputTokensEstimated === true,
    completedAt: run.completedAt,
    contextWindow: positive(run.contextWindow),
    configuredContextWindow: positive(run.configuredContextWindow),
    contextWindowSource: run.contextWindowSource,
  };
}

export function contextSampleBinding(sample: ContextSample) {
  return JSON.stringify([sample.providerKey, sample.connectionId, sample.modelId,
    sample.configuredContextWindow, sample.contextWindowSource === "runtime" ? null : sample.contextWindow]);
}

export function selectContextSample(
  usage: ChatContextUsage | undefined,
  selection: ParsedModelKey & { contextWindow?: number },
) {
  return usage?.samples.find(sample => {
    const tier = sample.configuredContextWindow
      ?? (sample.contextWindowSource === "runtime" ? undefined : sample.contextWindow);
    return sample.providerKey === selection.providerKey && sample.modelId === selection.modelId
      && sample.connectionId === selection.connectionId
      && (tier === undefined || selection.contextWindow === undefined || tier === selection.contextWindow);
  });
}

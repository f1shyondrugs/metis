import { contextWindowForSelection, latestCompactionAfterTokens } from "@/shared/model-picker/context-window";
import type { ModelInfo, ModelParamSelection } from "@/shared/model-picker/model-types";
import { parseModelKey, type ParsedModelKey } from "@/shared/model-picker/types";
import type { ChatMessage } from "@/shared/contracts/store-types";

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

export type ContextDisplayBudget = {
  total: number;
  kind: "reported" | "known" | "estimated" | "unknown";
};

/** A runtime total from the matching selection supersedes model-list metadata.
 * Token-count estimation is independent of where the budget came from. */
export function contextDisplayBudget(
  model: ModelInfo,
  params: ModelParamSelection[],
  sample: ContextSample | undefined,
): ContextDisplayBudget {
  const reported = sample?.contextWindowSource === "runtime" ? positive(sample.contextWindow) : undefined;
  if (reported !== undefined) return { total: Math.round(reported), kind: "reported" };

  const selected = positive(contextWindowForSelection(model, params));
  const total = selected ?? positive(sample?.contextWindow);
  if (total === undefined) return { total: 0, kind: "unknown" };

  const inferred = selected !== undefined
    ? !contextWindowForSelection({ defaultParams: model.defaultParams }, params)
      && (!positive(model.contextWindow) || model.contextWindowSource === "inferred")
    : sample?.contextWindowSource === "inferred" || sample?.contextWindowSource === "estimate";
  // Claude Code reports its own window per run; never show a guessed one.
  if (inferred && (model.providerId ?? parseModelKey(model.id).providerKey) === "claude-code") return { total: 0, kind: "unknown" };
  return { total: Math.round(total), kind: inferred ? "estimated" : "known" };
}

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
  selection: ParsedModelKey & { contextWindow?: number; resolvedModelId?: string },
) {
  const exact = usage?.samples.find(sample => {
    const tier = sample.configuredContextWindow
      ?? (sample.contextWindowSource === "runtime" ? undefined : sample.contextWindow);
    return sample.providerKey === selection.providerKey && sample.modelId === selection.modelId
      && sample.connectionId === selection.connectionId
      && (tier === undefined || selection.contextWindow === undefined || tier === selection.contextWindow);
  });
  if (exact || selection.providerKey !== "claude-code" || !selection.connectionId) return exact;
  // A Claude Code session belongs to the connection, not to the model: after a
  // model switch the same native session (and its real context) continues.
  // Never fall back to a whole-transcript estimate for it.
  const session = usage?.samples.find(sample =>
    sample.providerKey === selection.providerKey && sample.connectionId === selection.connectionId && !sample.estimated);
  if (!session) return undefined;
  const sameModel = Boolean(selection.resolvedModelId) && session.modelId === selection.resolvedModelId;
  // The reported window is model-specific; keep it only for an alias of that model.
  return sameModel ? session : { ...session, contextWindow: undefined, contextWindowSource: undefined };
}

/** Claude Code lists aliases as "Opus · claude-opus-5-5"; the suffix is the resolved model. */
export function claudeResolvedModelId(displayName: string | undefined) {
  const resolved = displayName?.split(" · ").at(-1)?.trim();
  return resolved && /^claude-[a-z0-9.-]+(?:\[1m\])?$/i.test(resolved) ? resolved : undefined;
}

/**
 * Provider-neutral compaction rules. This is the single source of truth for
 * "how full is the context, against which window, and do we compact now".
 * Server runtimes and the composer UI both use it; provider adapters only feed
 * it (see docs/CONTEXT-EFFICIENCY.md).
 */
import {
  CONTEXT_COMPACT_RATIO,
  effectiveContextBudget,
  type ContextMode,
} from "./context-window";

/** Share of the window a compaction aims for; clearly below the trigger. */
export const CONTEXT_COMPACT_TARGET_RATIO = 0.6;

export type ContextWindowOrigin = "user" | "provider" | "estimate" | "unknown";

/**
 * How an adapter learns the size of the context:
 * - "last-request": usage.usedTokens is the size of the newest model request.
 * - "input-tokens": only usage.inputTokens exists; its scope is unverified.
 * - "none": no usable telemetry, Metis estimates.
 * Turn or session totals are never a context size.
 */
export type ContextUsageSource = "last-request" | "input-tokens" | "none";

export type CompactionReason =
  | "manual"
  | "threshold"
  | "below_threshold"
  | "unknown_window"
  | "already_compacted"
  | "protected_exceeds_threshold"
  | "nothing_to_compact";

export type CompactionDecision = {
  action: "compact" | "skip";
  reason: CompactionReason;
  trigger: "auto" | "manual";
  window?: number;
  threshold?: number;
  /** Size the decision was based on. */
  usedTokens?: number;
  /** The provider figure that was discarded because it exceeds the window. */
  rejectedTokens?: number;
  estimatedTokens?: number;
  afterTokens?: number;
  /** The result is still at or above the threshold. */
  ineffective?: boolean;
};

const positive = (value: number | undefined | null): value is number =>
  typeof value === "number" && Number.isFinite(value) && value > 0;

/** User setting > provider telemetry > catalog estimate. */
export function effectiveContextWindow(input: {
  user?: number;
  provider?: number;
  estimate?: number;
}): { window?: number; origin: ContextWindowOrigin } {
  if (positive(input.user)) return { window: input.user, origin: "user" };
  if (positive(input.provider)) return { window: input.provider, origin: "provider" };
  if (positive(input.estimate)) return { window: input.estimate, origin: "estimate" };
  return { origin: "unknown" };
}

/**
 * A request cannot be larger than its context window. Such a figure is a
 * telemetry error (usually a sum over several requests) and is discarded.
 */
export function plausibleContextTokens(
  used: number | undefined | null,
  window: number | undefined,
): { used?: number; rejected?: number } {
  if (!positive(used)) return {};
  if (positive(window) && used > window) return { rejected: used };
  return { used };
}

/** The context size an adapter's usage report stands for, if any. */
export function contextTokensFromUsage(
  source: ContextUsageSource,
  usage: { usedTokens?: number; inputTokens?: number } | undefined,
): number | undefined {
  if (positive(usage?.usedTokens)) return usage.usedTokens;
  if (source === "input-tokens" && positive(usage?.inputTokens)) return usage.inputTokens;
  return undefined;
}

export function compactionThresholdTokens(window: number): number {
  return Math.floor(window * CONTEXT_COMPACT_RATIO);
}

/** Footprint a compaction aims for, including `reservedTokens` it cannot shrink. */
export function compactionTargetTokens(
  window: number,
  mode: ContextMode = "normal",
): number {
  return Math.min(
    effectiveContextBudget(window, mode),
    Math.max(1, Math.floor(window * CONTEXT_COMPACT_TARGET_RATIO)),
  );
}

export function decideCompaction(input: {
  window?: number;
  /** Provider-measured size of the newest request. */
  measuredTokens?: number;
  /** Local estimate of the whole request, including protected material. */
  estimatedTokens: number;
  /** System instructions and tool definitions; history compaction cannot shrink them. */
  protectedTokens?: number;
  trigger?: "auto" | "manual";
  alreadyCompacted?: boolean;
  /** Set when a native runtime owns a different trigger point. */
  nativeThreshold?: number;
}): CompactionDecision {
  const trigger = input.trigger ?? "auto";
  const window = positive(input.window) ? input.window : undefined;
  const measured = plausibleContextTokens(input.measuredTokens, window);
  const usedTokens = Math.max(measured.used ?? 0, input.estimatedTokens);
  const threshold = window === undefined
    ? undefined
    : positive(input.nativeThreshold)
      ? Math.min(input.nativeThreshold, window)
      : compactionThresholdTokens(window);
  const base = {
    trigger,
    usedTokens,
    estimatedTokens: input.estimatedTokens,
    ...(window !== undefined ? { window, threshold } : {}),
    ...(measured.rejected !== undefined ? { rejectedTokens: measured.rejected } : {}),
  };
  if (trigger === "manual") return { ...base, action: "compact", reason: "manual" };
  if (window === undefined || threshold === undefined) {
    return { ...base, action: "skip", reason: "unknown_window" };
  }
  if (usedTokens < threshold) return { ...base, action: "skip", reason: "below_threshold" };
  if (input.alreadyCompacted) {
    return { ...base, action: "skip", reason: "already_compacted", ineffective: true };
  }
  // Shrinking history cannot help when the fixed prompt alone is too large.
  // Only do it if the request would otherwise not fit at all.
  if ((input.protectedTokens ?? 0) >= threshold && usedTokens <= window) {
    return { ...base, action: "skip", reason: "protected_exceeds_threshold", ineffective: true };
  }
  return { ...base, action: "compact", reason: "threshold" };
}

/** Chat-facing explanation for a compaction that cannot get below the threshold. */
export function ineffectiveCompactionMessage(used: number, window: number, protectedTokens: number): string {
  const k = (value: number) => `${Math.round(value / 1000)}K`;
  return `Context is still above the ${Math.round(CONTEXT_COMPACT_RATIO * 100)}% compaction threshold (${k(used)} of ${k(window)}; system instructions and tools: ${k(protectedTokens)}). Use a larger context window for this model.`;
}

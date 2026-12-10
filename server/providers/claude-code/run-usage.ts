/**
 * Claude Code reports two kinds of usage at the end of a turn:
 * - `result.usage` (input, output, cache read/write) covers this turn only;
 * - `result.modelUsage` and `total_cost_usd` are running totals for the whole
 *   session, which the CLI restores when a session is resumed.
 * Recording the running totals per turn counted every earlier turn again.
 */

const finite = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined);

/** Tokens processed in this turn: the sum of its four disjoint parts. */
export function claudeTurnProcessedTokens(usage: Record<string, unknown>): number | undefined {
  const parts = [usage.input_tokens, usage.output_tokens, usage.cache_read_input_tokens, usage.cache_creation_input_tokens]
    .map(finite);
  if (parts.every((part) => part === undefined)) return undefined;
  return parts.reduce<number>((sum, part) => sum + (part ?? 0), 0);
}

/**
 * Cost of this turn from the session's running total. A fresh session starts
 * at zero, so its total is the turn's cost. A resumed session needs the total
 * recorded after the previous turn of the same session; without it the turn's
 * share is unknown and no cost is reported (the usage view then estimates it).
 */
export function claudeTurnCostUsd(input: {
  sessionCostUsd: number | undefined;
  resumedSessionId: string | undefined;
  sessionId: string | undefined;
  baseline: { sessionId?: string; costUsd?: number } | undefined;
}): number | undefined {
  const total = finite(input.sessionCostUsd);
  if (total === undefined) return undefined;
  // Not resumed, or the CLI started a different session: counting began at zero.
  if (!input.resumedSessionId || (input.sessionId && input.sessionId !== input.resumedSessionId)) return total;
  const baseline = input.baseline;
  if (!baseline || baseline.sessionId !== input.resumedSessionId || finite(baseline.costUsd) === undefined) return undefined;
  const delta = total - (baseline.costUsd as number);
  // A total below the baseline means the CLI restarted its counter.
  return delta >= 0 ? delta : total;
}

/** A concrete Claude model id from an API message ("claude-opus-5-5"), never an alias. */
export function claudeServedModel(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const id = value.trim().replace(/\[[^\]]*\]$/, "");
  return /^claude-[a-z0-9][a-z0-9.-]{1,80}$/.test(id) ? id : undefined;
}

/**
 * The concrete model behind a stored alias, from the connection's model
 * catalog ("Opus · claude-opus-5-5"). Aliases differ per connection ("default"
 * is Opus on one and Sonnet on another), so the connection is required.
 */
export function claudeModelFromCatalogLabel(displayName: unknown): string | undefined {
  if (typeof displayName !== "string") return undefined;
  const match = /·\s*(claude-[a-z0-9][a-z0-9.-]{1,80})\s*$/.exec(displayName.trim());
  return match ? claudeServedModel(match[1]) : undefined;
}

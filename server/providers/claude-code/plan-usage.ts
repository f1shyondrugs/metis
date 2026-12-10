import type { UsageProvider, UsageWindow } from "@/features/account/usage-display";
import type { ProviderConnection } from "@/shared/model-picker/types";
import { assertClaudeCliSubscription, isClaudeCliConnection, selectedClaudeCliProfile } from "./cli-login";
import { readClaudeMetadataOutput } from "./model-discovery";
import { preparedClaudeSelected, spawnPreparedClaude } from "./prepared-runtime";
import { recentClaudeQuotaWindows } from "./quota-window-events";
import { readClaudeOAuthUsage } from "./oauth-discovery";
import { replaceOAuthConnectionSecret } from "../provider-connections";

/** Claude Code connections with account quota: CLI sign-in or OAuth. */
export function isClaudeQuotaConnection(connection: { providerKey: string; authType: string }) {
  return connection.providerKey === "claude-code" && (connection.authType === "local" || connection.authType === "oauth");
}

const windows = [
  ["five_hour", "5h"], ["seven_day", "weekly"], ["seven_day_oauth_apps", "weekly · OAuth apps"],
  ["seven_day_opus", "weekly · Opus"], ["seven_day_sonnet", "weekly · Sonnet"],
] as const;
/** Claude's windows are fixed: five hours, or seven days for every weekly limit. */
const durationMinutes = (label: string) => (label === "5h" ? 300 : label.startsWith("weekly") ? 7 * 24 * 60 : undefined);

const record = (value: unknown) =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;

export function claudePlanWindows(value: unknown): UsageWindow[] {
  const source = record(value);
  if (!source) return [];
  const result = new Map<string, UsageWindow>();
  const append = (value: unknown, label: string) => {
    const row = record(value);
    const used = row?.utilization;
    const usedPercent = typeof used === "number" && Number.isFinite(used) && used >= 0 && used <= 100 ? used : null;
    const stamp = row?.resets_at;
    const resetMs = typeof stamp === "string" && stamp.length <= 48 ? Date.parse(stamp) : NaN;
    if ((usedPercent === null && !Number.isFinite(resetMs)) || result.has(label)) return;
    const duration = durationMinutes(label);
    result.set(label, { label, usedPercent, resetsAt: Number.isFinite(resetMs) ? new Date(resetMs).toISOString() : null,
      ...(duration ? { durationMinutes: duration } : {}) });
  };
  for (const [id, label] of windows) append(source[id], label);
  if (Array.isArray(source.model_scoped)) for (const row of source.model_scoped.slice(0, 64)) {
    const label = record(row)?.display_name;
    if (typeof label === "string" && /^[A-Za-z0-9][A-Za-z0-9 ._()+/-]{0,63}$/.test(label)) append(row, "weekly · " + label);
  }
  return [...result.values()];
}

export function claudeQuotaExplanation(payload: unknown) {
  switch (record(payload)?.usageStatus) {
    case "not_reported": return "Claude Code did not report subscription limits for this signed-in profile. This is not a zero balance.";
    case "cli_no_response": return "This Claude Code version did not return quota data for the structured usage request.";
    default: return "Claude Code returned no usable quota windows. Check Usage in your Claude account for the full balance.";
  }
}

/** One quota probe per connection at most this often while values are good. */
export const CLAUDE_USAGE_MIN_INTERVAL_MS = 5 * 60_000;
/** After an empty or failed probe, wait longer before asking Claude again. */
export const CLAUDE_USAGE_RETRY_AFTER_EMPTY_MS = 10 * 60_000;
/** A last reported percentage older than this is no longer shown. */
const CLAUDE_USAGE_LAST_GOOD_MAX_AGE_MS = 60 * 60_000;

type UsageMemo = { at: number; result: UsageProvider; good?: { at: number; result: UsageProvider } };
const usageMemo = new Map<string, UsageMemo>();

const hasPercent = (result: UsageProvider) =>
  result.status === "live" && result.windows.some(window => typeof window.usedPercent === "number");

/** Last real percentages, labelled as stale; windows whose reset has passed are dropped. */
function lastReported(good: { at: number; result: UsageProvider }, now: number): UsageProvider | null {
  if (now - good.at > CLAUDE_USAGE_LAST_GOOD_MAX_AGE_MS) return null;
  const windows = good.result.windows.filter(window => !window.resetsAt || Date.parse(window.resetsAt) > now);
  if (!windows.some(window => typeof window.usedPercent === "number")) return null;
  const minutes = Math.max(1, Math.round((now - good.at) / 60_000));
  return { ...good.result, status: "stale", windows,
    quotaNote: `Last reported by Claude ${minutes} min ago. Claude Code returned no quota data on the latest check; Metis retries in a few minutes.` };
}

/** Reset the per-connection probe memory (tests, sign-out). */
export function forgetClaudePlanUsage(connectionId?: string) {
  if (!connectionId) usageMemo.clear();
  else for (const key of usageMemo.keys()) if (key.endsWith(":" + connectionId)) usageMemo.delete(key);
}

/**
 * Claude Code's usage request is rate limited by Anthropic. Every Metis poll
 * would otherwise start a fresh CLI query; empty answers then hide the real
 * balance. Probe each connection at most every few minutes, back off after an
 * empty answer, and keep the last real percentages visible as stale.
 */
export async function readClaudePlanUsage(
  connection: ProviderConnection & { secret?: string }, ownerId: string,
  probe: typeof probeClaudePlanUsage = probeClaudePlanUsage, now = Date.now(),
): Promise<UsageProvider> {
  if (connection.ownerId !== ownerId || !isClaudeQuotaConnection(connection) || !connection.enabled) {
    throw new Error("No authorized Claude Code connection.");
  }
  const key = ownerId + ":" + connection.id;
  const previous = usageMemo.get(key);
  if (previous) {
    const wait = hasPercent(previous.result) ? CLAUDE_USAGE_MIN_INTERVAL_MS : CLAUDE_USAGE_RETRY_AFTER_EMPTY_MS;
    if (now - previous.at < wait) {
      return hasPercent(previous.result) || !previous.good ? previous.result
        : lastReported(previous.good, now) ?? previous.result;
    }
  }
  const result = await probe(connection, ownerId);
  const good = hasPercent(result) ? { at: now, result } : previous?.good;
  usageMemo.set(key, { at: now, result, ...(good ? { good } : {}) });
  if (hasPercent(result) || result.status === "no_auth" || !good) return result;
  return lastReported(good, now) ?? result;
}

async function probeClaudePlanUsage(connection: ProviderConnection & { secret?: string }, ownerId: string): Promise<UsageProvider> {
  const base = { key: "claude-code", name: connection.label, connectionId: connection.id, source: "provider" as const };
  if (!isClaudeCliConnection(connection)) return readOAuthPlanUsage(connection, ownerId, base);
  const noAuth = { ...base, status: "no_auth" as const, windows: [],
    quotaNote: "Claude Code CLI sign-in could not be verified. Check this connection’s sign-in status in Providers." };
  const withFallback = (availability: Pick<UsageProvider, "status" | "quotaNote">): UsageProvider => {
    const resets = recentClaudeQuotaWindows(ownerId, connection.id);
    return resets.length ? { ...base, status: "stale", windows: resets,
      quotaNote: availability.quotaNote + " Showing reset times reported during recent Claude requests; no percentage was reported." }
      : { ...base, ...availability, windows: [] };
  };
  if (!connection.lastCheckedAt || connection.lastError) return noAuth;
  const legacy = () => withFallback({ status: "unsupported",
    quotaNote: "This CLI connection does not use the prepared runtime for account-wide quota queries." });
  if (!preparedClaudeSelected()) return legacy();
  const profile = selectedClaudeCliProfile(ownerId, connection.id);
  if (!profile.prepared) return legacy();
  try { await assertClaudeCliSubscription(profile); }
  catch { return noAuth; }
  try {
    const child = spawnPreparedClaude("usage", ownerId, connection.id);
    const payload: unknown = JSON.parse(await readClaudeMetadataOutput(child));
    const result = claudePlanWindows(payload);
    if (!result.length) return withFallback({ status: "unsupported", quotaNote: claudeQuotaExplanation(payload) });
    const output = [...result];
    for (const window of recentClaudeQuotaWindows(ownerId, connection.id)) {
      if (!output.some(item => item.label === window.label)) output.push(window);
    }
    return { ...base, status: "live", windows: output,
      ...(output.some(item => item.usedPercent === null) ? { quotaNote: "A reset time is shown when Claude did not return a percentage." } : {}) };
  } catch {
    return withFallback({ status: "error", quotaNote: "Could not read quota from the connected Claude Code CLI. Refresh Usage to try again." });
  }
}

function liveOrFallback(
  base: Pick<UsageProvider, "key" | "name" | "connectionId" | "source">,
  ownerId: string, connectionId: string, payload: unknown,
): UsageProvider {
  const result = claudePlanWindows(payload);
  const recent = recentClaudeQuotaWindows(ownerId, connectionId);
  if (!result.length) {
    const quotaNote = claudeQuotaExplanation(payload);
    return recent.length ? { ...base, status: "stale", windows: recent,
      quotaNote: quotaNote + " Showing reset times reported during recent Claude requests; no percentage was reported." }
      : { ...base, status: "unsupported", windows: [], quotaNote };
  }
  const output = [...result];
  for (const window of recent) if (!output.some(item => item.label === window.label)) output.push(window);
  return { ...base, status: "live", windows: output,
    ...(output.some(item => item.usedPercent === null) ? { quotaNote: "A reset time is shown when Claude did not return a percentage." } : {}) };
}

async function readOAuthPlanUsage(
  connection: ProviderConnection & { secret?: string }, ownerId: string,
  base: Pick<UsageProvider, "key" | "name" | "connectionId" | "source">,
): Promise<UsageProvider> {
  if (!connection.secret) return { ...base, status: "no_auth", windows: [],
    quotaNote: "This Claude Code OAuth connection has no stored sign-in. Reconnect it in Providers." };
  try {
    return liveOrFallback(base, ownerId, connection.id, await readClaudeOAuthUsage(
      { ownerId, secret: connection.secret },
      renewed => { replaceOAuthConnectionSecret(connection.id, ownerId, renewed); },
    ));
  } catch {
    const recent = recentClaudeQuotaWindows(ownerId, connection.id);
    const quotaNote = "Could not read quota through Claude Code for this OAuth connection. Refresh Usage to try again.";
    return recent.length ? { ...base, status: "stale", windows: recent,
      quotaNote: quotaNote + " Showing reset times reported during recent Claude requests; no percentage was reported." }
      : { ...base, status: "error", windows: [], quotaNote };
  }
}

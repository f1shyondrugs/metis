import type { UsageProvider, UsageWindow } from "@/features/account/usage-display";
import type { ProviderConnection } from "@/shared/model-picker/types";
import { assertClaudeCliSubscription, isClaudeCliConnection, selectedClaudeCliProfile } from "./cli-login";
import { readClaudeMetadataOutput } from "./model-discovery";
import { preparedClaudeSelected, spawnPreparedClaude } from "./prepared-runtime";

const windows = [
  ["five_hour", "5h"], ["seven_day", "weekly"], ["seven_day_oauth_apps", "weekly · OAuth apps"],
  ["seven_day_opus", "weekly · Opus"], ["seven_day_sonnet", "weekly · Sonnet"],
] as const;

const record = (value: unknown) =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;

export function claudePlanWindows(value: unknown): UsageWindow[] {
  const source = record(value);
  if (!source) return [];
  const result = new Map<string, UsageWindow>();
  const append = (value: unknown, label: string) => {
    const row = record(value);
    const used = row?.utilization;
    if (typeof used !== "number" || !Number.isFinite(used) || used < 0 || used > 100 || result.has(label)) return;
    const stamp = row?.resets_at;
    const resetMs = typeof stamp === "string" && stamp.length <= 48 ? Date.parse(stamp) : NaN;
    result.set(label, { label, usedPercent: used, resetsAt: Number.isFinite(resetMs) ? new Date(resetMs).toISOString() : null });
  };
  for (const [id, label] of windows) append(source[id], label);
  if (Array.isArray(source.model_scoped)) for (const row of source.model_scoped.slice(0, 64)) {
    const label = record(row)?.display_name;
    if (typeof label === "string" && /^[A-Za-z0-9][A-Za-z0-9 ._()+/-]{0,63}$/.test(label)) append(row, "weekly · " + label);
  }
  return [...result.values()];
}

export async function readClaudePlanUsage(connection: ProviderConnection, ownerId: string): Promise<UsageProvider> {
  if (connection.ownerId !== ownerId || !isClaudeCliConnection(connection) || !connection.enabled) {
    throw new Error("No authorized Claude CLI connection.");
  }
  const base = { key: "claude-code", name: connection.label, connectionId: connection.id, source: "provider" as const };
  if (!connection.lastCheckedAt || connection.lastError) return { ...base, status: "no_auth", windows: [] };
  if (!preparedClaudeSelected()) return { ...base, status: "unsupported", windows: [] };
  const profile = selectedClaudeCliProfile(ownerId, connection.id);
  if (!profile.prepared) return { ...base, status: "unsupported", windows: [] };
  try { await assertClaudeCliSubscription(profile); }
  catch { return { ...base, status: "no_auth", windows: [] }; }
  try {
    const child = spawnPreparedClaude("usage", ownerId, connection.id);
    const result = claudePlanWindows(JSON.parse(await readClaudeMetadataOutput(child)));
    return { ...base, status: result.length ? "live" : "unsupported", windows: result };
  } catch {
    return { ...base, status: "error", windows: [], error: "Could not read quota from the connected Claude Code CLI." };
  }
}

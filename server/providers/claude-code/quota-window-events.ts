import { getDatabase } from "@/server/db/sqlite";
import type { UsageWindow } from "@/shared/domain/account/usage-display";

const labels: Readonly<Record<string, string>> = {
  five_hour: "5h",
  seven_day: "weekly",
  seven_day_opus: "weekly · Opus",
  seven_day_sonnet: "weekly · Sonnet",
  seven_day_overage_included: "weekly · credit-eligible models",
};

export function claudeQuotaWindowFromEvent(info: Record<string, unknown>, now = Date.now()): UsageWindow | null {
  if (!["allowed", "allowed_warning", "rejected"].includes(String(info.status))) return null;
  const kind = info.rateLimitType;
  if (typeof kind !== "string" || !Object.hasOwn(labels, kind)) return null;
  const raw = info.resetsAt;
  if (typeof raw !== "number" || !Number.isSafeInteger(raw)) return null;
  const ms = raw < 1e12 ? raw * 1000 : raw;
  if (ms <= now || ms > now + 31 * 86400_000) return null;
  // Do not assume a unit for the SDK event's utilization field. The plan
  // endpoint documents percent; the stream still supplies a real reset time.
  return { label: labels[kind], resetsAt: new Date(ms).toISOString(), usedPercent: null };
}

export function recordClaudeQuotaWindow(ownerId: string, connectionId: string, info: Record<string, unknown>) {
  const window = claudeQuotaWindowFromEvent(info);
  if (!window) return;
  // Account quota evidence never enters shared-chat events, logs, or transcript.
  try {
    getDatabase().prepare(`
      INSERT INTO claude_quota_resets(connection_id,label,resets_at)
      SELECT id,?,? FROM provider_connections
      WHERE id=? AND owner_id=? AND provider_key='claude-code' AND auth_type IN ('local','oauth') AND enabled=1
      ON CONFLICT(connection_id,label) DO UPDATE SET resets_at=excluded.resets_at
    `).run(window.label, window.resetsAt, connectionId, ownerId);
  } catch { /* Optional quota telemetry must not break model responses. */ }
}

export function recentClaudeQuotaWindows(ownerId: string, connectionId: string, now = Date.now()): UsageWindow[] {
  try {
    const rows = getDatabase().prepare(`
      SELECT r.label,r.resets_at as resetsAt FROM claude_quota_resets r
      JOIN provider_connections p ON p.id=r.connection_id
      WHERE p.id=? AND p.owner_id=? AND p.provider_key='claude-code' AND p.auth_type IN ('local','oauth') AND p.enabled=1
      ORDER BY r.resets_at ASC
    `).all(connectionId, ownerId) as {label:string; resetsAt:string}[];
    return rows.flatMap(({label,resetsAt}) => {
      const reset = Date.parse(resetsAt);
      return Object.values(labels).includes(label) && Number.isFinite(reset) &&
          reset > now && reset <= now + 31 * 86400_000
        ? [{ label, resetsAt: new Date(reset).toISOString(), usedPercent: null }] : [];
    });
  } catch { return []; }
}

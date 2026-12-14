import { getDatabase } from "@/server/db/sqlite";
import { syncAccountUsage } from "@/server/account/account-usage";
import { getProviderDefinition } from "@/server/providers/registry";
import { usageConsumptionTokens } from "@/shared/domain/account/usage-token-split";
import type { DiscordPresenceStats } from "@/shared/domain/devices/discord-presence";

const DAY = 86_400_000;

type UsageRow = {
  provider_id: string;
  completed_at: string;
  input_tokens: number | null;
  output_tokens: number | null;
  total_tokens: number | null;
  cached_input_tokens: number | null;
  cache_write_input_tokens: number | null;
};

/** "Today" follows the viewer's local midnight; anything implausible falls back to UTC midnight. */
export function discordDayStart(value: unknown, now = Date.now()) {
  const start = typeof value === "string" && value ? Number(value) : NaN;
  return Number.isFinite(start) && start <= now && start > now - 2 * DAY ? start : now - (now % DAY);
}

/** Totals only: nothing that could name a chat, project or server ever leaves this function. */
export function discordPresenceStats(ownerId: string, todayStart: number, now = Date.now()): DiscordPresenceStats {
  syncAccountUsage(ownerId);
  const db = getDatabase();
  const rows = db.prepare(`SELECT provider_id,completed_at,input_tokens,output_tokens,total_tokens,cached_input_tokens,cache_write_input_tokens
    FROM account_usage WHERE owner_id=? AND completed_at>=?`)
    .all(ownerId, new Date(now - 30 * DAY).toISOString()) as UsageRow[];
  const running = db.prepare("SELECT COUNT(*) AS count FROM jobs WHERE user_id=? AND status='running'")
    .get(ownerId) as { count: number };
  const stats: DiscordPresenceStats = { runningAgents: running.count, tokensToday: 0, tokensWeek: 0, tokensMonth: 0 };
  for (const row of rows) {
    const tokens = usageConsumptionTokens({ input: row.input_tokens, output: row.output_tokens, cached: row.cached_input_tokens,
      cacheWrite: row.cache_write_input_tokens, total: row.total_tokens, processed: null },
      getProviderDefinition(row.provider_id)?.apiPricing?.inputIncludesCache) ?? 0;
    const completed = Date.parse(row.completed_at);
    stats.tokensMonth += tokens;
    if (completed >= now - 7 * DAY) stats.tokensWeek += tokens;
    if (completed >= todayStart) stats.tokensToday += tokens;
  }
  return stats;
}

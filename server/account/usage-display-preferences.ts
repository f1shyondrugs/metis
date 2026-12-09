import { getDatabase } from "@/server/db/sqlite";

/** Which quota window the footer gauge shows, saved per Metis account and provider. */
export class UsageDisplayPreferenceError extends Error {
  readonly status = 400;
}

const PROVIDER_KEY = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const MAX_LABEL = 60;
const MAX_PREFERENCES = 64;

export function getUsageDisplayPreferences(ownerId: string): Record<string, string> {
  const rows = getDatabase().prepare(
    "SELECT provider_key AS providerKey, window_label AS windowLabel FROM usage_display_preferences WHERE owner_id=? ORDER BY provider_key LIMIT ?",
  ).all(ownerId, MAX_PREFERENCES) as { providerKey: string; windowLabel: string }[];
  return Object.fromEntries(rows.map((row) => [row.providerKey, row.windowLabel]));
}

/** `null` returns the provider to automatic (most constrained window). */
export function setUsageDisplayPreference(ownerId: string, providerKey: unknown, windowLabel: unknown) {
  if (typeof providerKey !== "string" || !PROVIDER_KEY.test(providerKey)) {
    throw new UsageDisplayPreferenceError("Choose a provider.");
  }
  const database = getDatabase();
  if (windowLabel === null) {
    database.prepare("DELETE FROM usage_display_preferences WHERE owner_id=? AND provider_key=?").run(ownerId, providerKey);
    return getUsageDisplayPreferences(ownerId);
  }
  if (typeof windowLabel !== "string") throw new UsageDisplayPreferenceError("Choose a limit to show.");
  const label = windowLabel.trim();
  if (!label || label.length > MAX_LABEL || /[\u0000-\u001f]/.test(label)) {
    throw new UsageDisplayPreferenceError("Choose a limit to show.");
  }
  const existing = database.prepare(
    "SELECT COUNT(*) AS count FROM usage_display_preferences WHERE owner_id=? AND provider_key<>?",
  ).get(ownerId, providerKey) as { count: number };
  if (existing.count >= MAX_PREFERENCES) throw new UsageDisplayPreferenceError("Too many saved limit choices.");
  database.prepare(`
    INSERT INTO usage_display_preferences(owner_id,provider_key,window_label,updated_at)
    VALUES(?,?,?,?)
    ON CONFLICT(owner_id,provider_key) DO UPDATE SET window_label=excluded.window_label, updated_at=excluded.updated_at
  `).run(ownerId, providerKey, label, new Date().toISOString());
  return getUsageDisplayPreferences(ownerId);
}

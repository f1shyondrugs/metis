import { getDatabase, parseData } from "@/server/db/sqlite";
import type { GlobalModelSettings } from "@/server/db/types";

export function getGlobalModelSettings(ownerId?: string): GlobalModelSettings {
  const row = getDatabase().prepare("SELECT data FROM settings WHERE key = ?").get(ownerId ? `global:${ownerId}` : "global");
  return { ...(parseData<GlobalModelSettings>({ data: (row as { data?: string } | undefined)?.data }) || {}), skillOwnerId: ownerId };
}

export function saveGlobalModelSettings(settings: GlobalModelSettings, ownerId?: string) {
  getDatabase()
    .prepare("INSERT OR REPLACE INTO settings (key, owner_id, data) VALUES (?, ?, ?)")
    .run(ownerId ? `global:${ownerId}` : "global", ownerId ?? null, JSON.stringify(settings));
  return settings;
}

import { getProviderConnectionSecret, listProviderConnections } from "@/server/providers/provider-connections";
import type { UsageProvider, UsageWindow } from "@/shared/domain/account/usage-display";
import { epochMsToIso, mayUseHostCredentials, readWrapperEnvKey } from "@/server/providers/plan-usage-shared";

/* ---------------- z.ai Coding Plan ---------------- */

type ZaiLimit = {
  type?: string;
  percentage?: number;
  nextResetTime?: number;
  unit?: number;
  number?: number;
};

export async function fetchZaiUsage(ownerId?: string): Promise<UsageProvider> {
  const base: UsageProvider = { key: "zai", name: "z.ai Coding Plan", status: "live", windows: [] };
  const keys: Array<{ secret: string; connectionId?: string }> = [];
  if (ownerId) {
    const candidates = listProviderConnections(ownerId, false)
      .filter((connection) => /z\.?ai|z-ai|glm/i.test(`${connection.label} ${connection.baseUrl || ""}`))
      .sort((a, b) => Number(/coding/i.test(`${b.label} ${b.baseUrl || ""}`)) - Number(/coding/i.test(`${a.label} ${a.baseUrl || ""}`)));
    for (const connection of candidates) {
      try {
        const secret = getProviderConnectionSecret(connection.id, ownerId)?.secret?.trim();
        if (secret && !keys.some((item) => item.secret === secret)) keys.push({ secret, connectionId: connection.id });
      } catch {
        /* try the next z.ai-compatible connection */
      }
    }
  }
    const fallbackKey = mayUseHostCredentials(ownerId)
      ? readWrapperEnvKey(["GLM_API_KEY", "ZAI_API_KEY", "Z_AI_API_KEY"])
      : undefined;
    if (fallbackKey && !keys.some((item) => item.secret === fallbackKey)) keys.push({ secret: fallbackKey });
  if (!keys.length) return { ...base, status: "no_auth", error: "no z.ai API key found" };

  let lastError = "quota lookup failed";
  for (const credential of keys) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 5_000);
      const res = await fetch("https://api.z.ai/api/monitor/usage/quota/limit", {
        headers: { Authorization: credential.secret, Accept: "application/json" },
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) {
        lastError = `HTTP ${res.status}`;
        continue;
      }
      const body = (await res.json()) as {
        data?: { limits?: ZaiLimit[]; level?: string };
      };
      const limits = body.data?.limits ?? [];
      const level = typeof body.data?.level === "string" ? body.data.level : undefined;
      const windows: UsageWindow[] = [];
      for (const limit of limits) {
        if (limit.type === "TOKENS_LIMIT") {
          const hours = limit.number && limit.unit === 3 ? limit.number : 5;
          windows.push({
            label: `${hours}h`,
            usedPercent: typeof limit.percentage === "number" ? Math.round(limit.percentage) : null,
            resetsAt: epochMsToIso(limit.nextResetTime),
            durationMinutes: hours * 60,
          });
        } else if (limit.type === "TIME_LIMIT") {
          windows.push({
            label: limit.number === 1 && limit.unit === 5 ? "monthly" : "time",
            usedPercent: typeof limit.percentage === "number" ? Math.round(limit.percentage) : null,
            resetsAt: epochMsToIso(limit.nextResetTime),
          });
        }
      }
      return {
        ...base,
        ...(credential.connectionId ? { connectionId: credential.connectionId } : {}),
        source: "dashboard",
        planLabel: level ? level.charAt(0).toUpperCase() + level.slice(1) : undefined,
        windows,
      };
    } catch (error) {
      lastError = error instanceof Error ? error.message : "fetch failed";
    }
  }
  return { ...base, status: /401/.test(lastError) ? "no_auth" : "error", error: lastError };
}

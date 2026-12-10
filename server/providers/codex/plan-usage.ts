import { findActiveConnection } from "@/server/providers/provider-connections";
import { requestCodexAccount } from "@/server/providers/codex/account";
import type { UsageProvider, UsageWindow } from "@/shared/domain/account/usage-display";
import { nextResetCreditExpiry, parseResetCredits } from "@/shared/domain/account/usage-reset-types";
import { epochMsToIso } from "@/server/providers/plan-usage-shared";

/* ---------------- Codex (ChatGPT plan) ---------------- */

type CodexWindow = Record<string, unknown> | null;

export function codexWindowLabel(mins: number): string {
  if (mins >= 10080) return "weekly";
  if (mins >= 4 * 60 && mins <= 6 * 60) return "5h";
  if (mins >= 2880) return `${Math.round(mins / 1440)}d`;
  if (mins > 60) return `${Math.round(mins / 60)}h`;
  return `${mins}m`;
}

export function normalizeCodexWindow(w: CodexWindow): UsageWindow | null {
  if (!w) return null;
  const usedValue = w.usedPercent ?? w.used_percent ?? w.percentage;
  const usedPercent = typeof usedValue === "number" ? usedValue : Number(usedValue);
  if (!Number.isFinite(usedPercent)) return null;
  const durationValue =
    w.windowDurationMins ??
    w.window_duration_mins ??
    w.limitWindowMins ??
    (w.windowDurationSeconds !== undefined ? Number(w.windowDurationSeconds) / 60 : undefined) ??
    (w.limitWindowSeconds !== undefined ? Number(w.limitWindowSeconds) / 60 : undefined);
  const duration = typeof durationValue === "number" ? durationValue : Number(durationValue);
  const resetValue = w.resetsAt ?? w.resetAt ?? w.reset_at ?? w.resetTime;
  return {
    label: Number.isFinite(duration) && duration > 0 ? codexWindowLabel(duration) : "quota",
    usedPercent: Math.round(Math.min(100, Math.max(0, usedPercent))),
    resetsAt: epochMsToIso(resetValue),
    ...(Number.isFinite(duration) && duration > 0 ? { durationMinutes: Math.round(duration) } : {}),
  };
}

export { readCodexUsageOAuthCredentials } from "@/server/providers/codex/account";

export async function fetchCodexUsage(ownerId?: string): Promise<UsageProvider> {
  const connection = ownerId ? findActiveConnection(ownerId, "codex") : null;
  const base: UsageProvider = { key: "codex", name: "Codex (ChatGPT plan)", status: "live", windows: [], source: "dashboard",
    ...(connection?.id ? { connectionId: connection.id } : {}) };
  if (!ownerId || !connection) return { ...base, status: "no_auth", error: "no authenticated Codex account connection" };
  try {
    const { result: response } = await requestCodexAccount(ownerId, connection.id, { method: "account/rateLimits/read", params: { excludeResetCreditDetails: false } });
    const result = response.rateLimits as Record<string, unknown> | undefined;
    if (!result) return { ...base, status: "unsupported", error: "No rate limits were returned." };
    const planType = typeof result.planType === "string" ? result.planType : undefined;
    const resetCredits = parseResetCredits(response.rateLimitResetCredits);
    return { ...base, planLabel: planType ? planType.charAt(0).toUpperCase() + planType.slice(1) : undefined,
      windows: [normalizeCodexWindow(result.primary as CodexWindow), normalizeCodexWindow(result.secondary as CodexWindow),
        normalizeCodexWindow(result.weekly as CodexWindow), normalizeCodexWindow(result.fiveHour as CodexWindow)].filter((w): w is UsageWindow => w !== null),
      extra: { resetCredits: resetCredits?.availableCount ?? null,
        resetCreditsExpiresAt: nextResetCreditExpiry(resetCredits),
        spendControlReached: result.spendControlReached === true ? "yes" : "no",
        rateLimitReachedType: typeof result.rateLimitReachedType === "string" ? result.rateLimitReachedType : null,
        credits: typeof result.credits === "number" ? result.credits : null, resetsAt: typeof result.resetAt === "string" ? result.resetAt : null } };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Codex usage could not be loaded.";
    return { ...base, status: /auth|login|credential|401|403/i.test(message) ? "no_auth" : "error", error: message };
  }
}

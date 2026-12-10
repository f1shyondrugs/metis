import type { UsageWindow } from "../../shared/domain/account/usage-display";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

export type UsagePaceStatus = "under" | "on_track" | "over" | "exhausted";

export type UsagePace = {
  /** The window the estimate is based on, e.g. "weekly". */
  label: string;
  status: UsagePaceStatus;
  usedPercent: number;
  /** Average consumption per day (or per hour for short windows) so far in this window. */
  averagePerUnit: number;
  /** Even spread the plan allows per day (or hour): 100% across the window. */
  budgetPerUnit: number;
  unit: "day" | "hour";
  /** Usage at reset if the current average continues, capped for display. */
  projectedPercent: number;
  /** When the limit is reached at the current average, if that happens before the reset. */
  runsOutAt?: string;
  resetsAt: string;
};

/** Window length from the provider, or from the well-known labels of older cached snapshots. */
export function usageWindowDurationMs(window: Pick<UsageWindow, "label" | "durationMinutes">): number | null {
  if (typeof window.durationMinutes === "number" && Number.isFinite(window.durationMinutes) && window.durationMinutes > 0) {
    return window.durationMinutes * MINUTE;
  }
  const label = window.label.trim().toLowerCase();
  if (label.startsWith("weekly")) return 7 * DAY;
  const match = /^(\d+)\s*(m|h|d)$/.exec(label);
  if (!match) return null;
  const value = Number(match[1]);
  return value > 0 ? value * (match[2] === "d" ? DAY : match[2] === "h" ? 60 * MINUTE : MINUTE) : null;
}

/**
 * Pace inside the current window: the average so far compared with an even
 * spread of the plan. Too early in a window the average says nothing, so no
 * estimate is made before a twentieth of it (about eight hours of a week).
 */
export function usagePace(window: UsageWindow, now = Date.now()): UsagePace | null {
  const duration = usageWindowDurationMs(window);
  const reset = window.resetsAt ? Date.parse(window.resetsAt) : NaN;
  const used = window.usedPercent;
  if (!duration || !Number.isFinite(reset) || used === null || !Number.isFinite(used) || reset <= now) return null;
  const elapsed = duration - (reset - now);
  if (elapsed <= 0 || elapsed > duration || elapsed < duration / 20) return null;
  const unit = duration >= 2 * DAY ? "day" : "hour";
  const unitMs = unit === "day" ? DAY : 60 * MINUTE;
  const usedPercent = Math.min(100, Math.max(0, used));
  const averagePerUnit = (usedPercent / elapsed) * unitMs;
  const budgetPerUnit = (100 / duration) * unitMs;
  const projected = (usedPercent / elapsed) * duration;
  const base = {
    label: window.label, usedPercent, averagePerUnit, budgetPerUnit, unit,
    projectedPercent: Math.min(999, Math.round(projected)), resetsAt: new Date(reset).toISOString(),
  } as const;
  if (usedPercent >= 100) return { ...base, status: "exhausted" };
  if (projected > 100) {
    const runsOut = now + ((100 - usedPercent) / usedPercent) * elapsed;
    return { ...base, status: "over", ...(runsOut < reset ? { runsOutAt: new Date(runsOut).toISOString() } : {}) };
  }
  return { ...base, status: projected < 70 ? "under" : "on_track" };
}

/**
 * The long window describes the plan best ("the last days"): prefer the main
 * weekly limit, then the longest window with a usable estimate.
 */
export function selectUsagePace(windows: ReadonlyArray<UsageWindow>, now = Date.now()): UsagePace | null {
  const candidates = windows
    .map((window) => ({ window, duration: usageWindowDurationMs(window) ?? 0, pace: usagePace(window, now) }))
    .filter((item): item is { window: UsageWindow; duration: number; pace: UsagePace } => Boolean(item.pace));
  const main = candidates.find((item) => item.window.label.trim().toLowerCase() === "weekly");
  if (main) return main.pace;
  return candidates.sort((a, b) => b.duration - a.duration)[0]?.pace ?? null;
}

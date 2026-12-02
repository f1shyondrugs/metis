import { config } from "@/server/runtime/config";
import { readPackageDiagnostics } from "@/server/updates/package-update-diagnostics";
import { readUpdateHistory } from "@/server/updates/update-history";

type HostLog = { ts: number } & (
  | { source: "update-history"; detail: "preparing" | "ready" | "failed" }
  | { source: "package-updater"; detail: string; code?: string }
);

/** Project only structured host-maintenance metadata; never return a stored entry as-is. */
export async function queryHostLogSummary(since: number, limit: number): Promise<HostLog[]> {
  const now = Date.now();
  const cutoff = Math.max(now - 7 * 86_400_000, since);
  const [history, diagnostics] = await Promise.all([
    readUpdateHistory(), readPackageDiagnostics(config.dataDir),
  ]);
  const logs: HostLog[] = [
    ...history.map(({ finishedAt, startedAt, status }): HostLog => ({
      ts: Date.parse(finishedAt ?? startedAt), source: "update-history", detail: status,
    })),
    ...diagnostics.events.map(({ time, phase, code }): HostLog => ({
      ts: Date.parse(time), source: "package-updater",
      detail: phase.startsWith("cleanup-") && phase !== "cleanup-deferred" ? "cleanup" : phase,
      ...(code ? { code } : {}),
    })),
  ];
  return logs
    .filter(({ ts }) => ts >= cutoff && ts <= now)
    .sort((a, b) => b.ts - a.ts)
    .slice(0, Math.max(1, Math.min(50, Math.trunc(limit) || 50)));
}

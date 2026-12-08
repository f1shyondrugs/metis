import { execFile } from "node:child_process";
import { promisify } from "node:util";

type Service = "web" | "worker" | "gateway";
type Level = "error" | "warn" | "info";
export type ServiceLog = { ts: number; source: "service-journal"; service: Service; detail: Level };
type JournalStatus = "available" | "unavailable";
const run = promisify(execFile);

export function serviceUnits(base: string): Map<string, Service> {
  const name = base.replace(/\.service$/u, "");
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,80}$/u.test(name)) return new Map();
  return new Map([[name + ".service", "web"], [name + "-worker.service", "worker"], [name + "-mcp.service", "gateway"]]);
}

/** A journal row may contain prompts, tokens and stdout. Project only attribution, time and severity. */
export function projectServiceJournal(stdout: string, units: ReadonlyMap<string, Service>, cutoff: number, now: number): ServiceLog[] {
  return stdout.split("\n").flatMap(line => {
    try {
      const row = JSON.parse(line) as Record<string, unknown> | null;
      if (!row || typeof row._SYSTEMD_UNIT !== "string" || typeof row.__REALTIME_TIMESTAMP !== "string" ||
          typeof row.PRIORITY !== "string" || !/^[0-7]$/u.test(row.PRIORITY) || !/^\d{1,17}$/u.test(row.__REALTIME_TIMESTAMP)) return [];
      const service = units.get(row._SYSTEMD_UNIT);
      const ts = Math.floor(Number(row.__REALTIME_TIMESTAMP) / 1000);
      if (!service || !Number.isSafeInteger(ts) || ts < cutoff || ts > now) return [];
      const priority = Number(row.PRIORITY);
      const detail: Level = priority <= 3 ? "error" : priority === 4 ? "warn" : "info";
      return [{ ts, source: "service-journal" as const, service, detail }];
    } catch { return []; }
  }).sort((a, b) => b.ts - a.ts).slice(0, 50);
}

export async function readServiceJournal(serviceName: string, cutoff: number, now: number): Promise<{ status: JournalStatus; logs: ServiceLog[] }> {
  const units = serviceUnits(serviceName);
  if (process.platform !== "linux" || !units.size) return { status: "unavailable", logs: [] };
  try {
    const { stdout, stderr } = await run("/usr/bin/journalctl", [
      "--no-pager", "--system", "--reverse", "--output=json", "--output-fields=__REALTIME_TIMESTAMP,_SYSTEMD_UNIT,PRIORITY",
      "--lines=50", "--priority=info", "--since=@" + Math.floor(cutoff / 1000),
      ...[...units.keys()].flatMap(unit => ["--unit", unit]),
    ], { timeout: 1750, maxBuffer: 128 * 1024, encoding: "utf8", windowsHide: true });
    if (/permission|not seeing|no journal files/i.test(stderr)) return { status: "unavailable", logs: [] };
    return { status: "available", logs: projectServiceJournal(stdout, units, cutoff, now) };
  } catch { return { status: "unavailable", logs: [] }; }
}

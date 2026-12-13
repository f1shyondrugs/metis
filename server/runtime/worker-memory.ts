import { readFile } from "node:fs/promises";
import { freemem, totalmem } from "node:os";
import path from "node:path";

const MiB = 1024 * 1024;
const GiB = 1024 * MiB;
export const WORKER_MEMORY_STARTUP_RESERVE_MS = 30_000;

export function countStartingJobs(startedAt: Iterable<number>, now = Date.now()) {
  let count = 0;
  for (const time of startedAt) if (now - time < WORKER_MEMORY_STARTUP_RESERVE_MS) count++;
  return count;
}
export type MemoryConstraint = { limitBytes: number; usedBytes: number };
export type WorkerMemoryState = { totalBytes: number; availableBytes: number; constraints: MemoryConstraint[] };

const readText = (file: string) => readFile(file, "utf8").catch(() => "");
function finiteLimit(raw: string) {
  const n = Number(raw.trim());
  return Number.isFinite(n) && n > 0 ? n : Infinity;
}
let cgroupPaths: Promise<string[]> | undefined;
async function workerCgroupPaths() {
  if (process.platform !== "linux") return [];
  cgroupPaths ??= readText("/proc/self/cgroup").then(text => {
    const group = text.split("\n").find(line => line.startsWith("0::"))?.slice(3);
    if (group === undefined) return [];
    const base = "/sys/fs/cgroup";
    let current = path.resolve(base, "." + group);
    if (current !== base && !current.startsWith(base + "/")) return [];
    const paths: string[] = [];
    while (current.startsWith(base)) {
      paths.push(current);
      if (current === base) break;
      current = path.dirname(current);
    }
    return paths;
  });
  return cgroupPaths;
}

/** Reads the worker's own cgroup and ancestors; no shell, subprocess or provider call. */
export async function readWorkerMemoryState(): Promise<WorkerMemoryState> {
  const state: WorkerMemoryState = { totalBytes: totalmem(), availableBytes: freemem(), constraints: [] };
  if (process.platform !== "linux") return state;
  const [meminfo, groups] = await Promise.all([readText(process.env.METIS_MEMORY_INFO_FILE || "/proc/meminfo"), workerCgroupPaths()]);
  const available = meminfo.match(/^MemAvailable:\s+(\d+)\s+kB/m);
  if (available) state.availableBytes = Number(available[1]) * 1024;
  const constraints = await Promise.all(groups.map(async group => {
    const [max, high, current, stat] = await Promise.all([
      readText(path.join(group, "memory.max")), readText(path.join(group, "memory.high")),
      readText(path.join(group, "memory.current")), readText(path.join(group, "memory.stat")),
    ]);
    const limitBytes = Math.min(finiteLimit(max), finiteLimit(high));
    const currentBytes = Number(current);
    if (!Number.isFinite(limitBytes) || !current.trim() || !Number.isFinite(currentBytes) || currentBytes < 0) return null;
    // File cache can be reclaimed; do not confuse cached database pages with live agent heaps.
    const inactiveFile = Number(stat.match(/^inactive_file\s+(\d+)/m)?.[1] || 0);
    return { limitBytes, usedBytes: Math.max(0, currentBytes - inactiveFile) };
  }));
  state.constraints = constraints.filter((value): value is MemoryConstraint => value !== null);
  return state;
}

/** Host memory that stays free for other programs unless an operator sets another value. */
export const WORKER_MEMORY_DEFAULT_FREE_FLOOR_MB = 1024;
export const WORKER_MEMORY_MIN_FREE_FLOOR_MB = 128;

/**
 * Metis may use any memory the host reports as available, except a configurable
 * floor that stays free for the rest of the system. A floor larger than half of a
 * small host is clamped so a tiny installation can still start a job.
 */
export function workerMemoryFreeFloorBytes(totalBytes: number, freeFloorRaw?: string | number | null) {
  const configured = Number(freeFloorRaw);
  const explicit = freeFloorRaw !== undefined && freeFloorRaw !== null && `${freeFloorRaw}`.trim() !== "" && Number.isFinite(configured) && configured > 0;
  const wanted = (explicit ? Math.max(WORKER_MEMORY_MIN_FREE_FLOOR_MB, configured) : WORKER_MEMORY_DEFAULT_FREE_FLOOR_MB) * MiB;
  // Default floor: at most a quarter of a small host. Explicit floor: at most half of it.
  return Math.min(wanted, totalBytes / (explicit ? 2 : 4));
}

export type WorkerMemoryAdmission = {
  additionalJobs: number;
  availableBytes: number;
  perJobBytes: number;
  freeFloorBytes: number;
  /** Host memory above the free floor, after reserving memory for starting jobs. */
  hostHeadroomBytes: number;
  /** Smallest headroom of the worker's cgroup limits, or null when no limit applies. */
  cgroupHeadroomBytes: number | null;
  pendingReservationBytes: number;
  startingJobs: number;
  limitedBy: "host free memory floor" | "worker memory limit";
};

export function workerMemoryAdmission(
  state: WorkerMemoryState,
  startingJobs: number,
  perJobRaw = process.env.AI_CHAT_WORKER_MEMORY_PER_JOB_MB,
  freeFloorRaw: string | number | null | undefined = process.env.AI_CHAT_WORKER_MEMORY_FREE_FLOOR_MB,
): WorkerMemoryAdmission {
  const total = Math.min(state.totalBytes, ...state.constraints.map(c => c.limitBytes));
  const configured = Number(perJobRaw);
  const perJobBytes = Number.isFinite(configured) && configured > 0
    ? Math.max(64 * MiB, configured * MiB)
    : Math.min(GiB, Math.max(128 * MiB, total / 4));
  const starting = Math.max(0, startingJobs);
  const freeFloorBytes = workerMemoryFreeFloorBytes(state.totalBytes, freeFloorRaw);
  // Reserve capacity for newly spawned jobs before their RSS has grown. Otherwise
  // a fast claim loop can admit every job against the same still-free RAM.
  // After startup, actual cgroup usage replaces the reservation. Long-lived
  // parents waiting for child agents must not monopolize hypothetical RAM.
  const pendingReservationBytes = starting * perJobBytes;
  const hostHeadroomBytes = state.availableBytes - freeFloorBytes - pendingReservationBytes;
  let cgroupHeadroomBytes: number | null = null;
  for (const constraint of state.constraints) {
    const reserve = Math.min(constraint.limitBytes / 4, Math.max(128 * MiB, constraint.limitBytes * .1));
    const headroom = constraint.limitBytes - constraint.usedBytes - pendingReservationBytes - reserve;
    cgroupHeadroomBytes = cgroupHeadroomBytes === null ? headroom : Math.min(cgroupHeadroomBytes, headroom);
  }
  const availableBytes = cgroupHeadroomBytes === null ? hostHeadroomBytes : Math.min(hostHeadroomBytes, cgroupHeadroomBytes);
  return {
    additionalJobs: Math.max(0, Math.floor(availableBytes / perJobBytes)),
    availableBytes,
    perJobBytes,
    freeFloorBytes,
    hostHeadroomBytes,
    cgroupHeadroomBytes,
    pendingReservationBytes,
    startingJobs: starting,
    limitedBy: cgroupHeadroomBytes !== null && cgroupHeadroomBytes < hostHeadroomBytes ? "worker memory limit" : "host free memory floor",
  };
}

const mib = (bytes: number) => `${Math.round(bytes / MiB)} MiB`;
/** One traceable line with every number that drove an admission decision. */
export function describeWorkerMemoryAdmission(state: WorkerMemoryState, admission: WorkerMemoryAdmission) {
  const limit = admission.cgroupHeadroomBytes === null ? "none" : mib(admission.cgroupHeadroomBytes);
  return `host available ${mib(state.availableBytes)} of ${mib(state.totalBytes)}, free floor ${mib(admission.freeFloorBytes)}, `
    + `per job ${mib(admission.perJobBytes)}, starting ${admission.startingJobs} (${mib(admission.pendingReservationBytes)} reserved), `
    + `host headroom ${mib(admission.hostHeadroomBytes)}, worker-limit headroom ${limit}, `
    + `additional jobs ${admission.additionalJobs}, limited by ${admission.limitedBy}`;
}

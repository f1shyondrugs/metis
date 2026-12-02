import { readWorkerMemoryState, type WorkerMemoryState } from "../runtime/worker-memory";

const MiB = 1024 ** 2;
type Resource = "context" | "tab" | "pdf";

export const BROWSER_CAPACITY_CODE = "browser_capacity";
export class BrowserCapacityError extends Error {
  readonly code = BROWSER_CAPACITY_CODE;
  constructor() {
    super("Browser capacity is temporarily full. Close unused tabs or wait a few seconds, then try again.");
  }
}

export function isBrowserCapacityError(error: unknown): error is BrowserCapacityError {
  return error instanceof Error && "code" in error && error.code === BROWSER_CAPACITY_CODE;
}

export function browserLimit(name: string, fallback: number, min: number, max: number) {
  const value = Number(process.env[name]);
  return Number.isInteger(value) && value >= min && value <= max ? value : fallback;
}

export function hasBrowserMemory(state: WorkerMemoryState, reserved: number, requested: number) {
  const hostReserve = Math.min(state.totalBytes / 4, Math.max(256 * MiB, state.totalBytes * .15), 4096 * MiB);
  if (state.availableBytes - hostReserve < reserved + requested) return false;
  return state.constraints.every(({limitBytes, usedBytes}) => {
    const webReserve = Math.min(limitBytes / 4, Math.max(256 * MiB, limitBytes * .18));
    return limitBytes - usedBytes - webReserve >= reserved + requested;
  });
}

export class BrowserBudget {
  private used = { context: 0, tab: 0, pdf: 0 };
  private starting = { context: 0, tab: 0, pdf: 0 };
  constructor(private readMemory = readWorkerMemoryState) {}

  async reserve(kind: Resource) {
    const state = await this.readMemory();
    const cost = { context: 320 * MiB, tab: 160 * MiB, pdf: 256 * MiB };
    const limits = {
      context: browserLimit("METIS_BROWSER_MAX_CONTEXTS", 3, 1, 32),
      tab: browserLimit("METIS_BROWSER_MAX_TABS", 6, 1, 256),
      pdf: browserLimit("METIS_PDF_MAX_CONCURRENT", 1, 1, 4),
    };
    const launchLimit = browserLimit("METIS_BROWSER_MAX_STARTS", 1, 1, 8);
    const reserved = (Object.keys(cost) as Resource[]).reduce((sum, item) => sum + cost[item] * this.starting[item], 0);
    // No yield between checking and booking: simultaneous callers cannot spend
    // the same slot or startup headroom. PDFs share pressure, not profile slots.
    if (this.used[kind] >= limits[kind]
      || (kind !== "tab" && this.starting.context + this.starting.pdf >= launchLimit)
      || !hasBrowserMemory(state, reserved, cost[kind])) {
      throw new BrowserCapacityError();
    }
    this.used[kind]++;
    this.starting[kind]++;
    let waiting = true, held = true;
    const started = () => {
      if (!waiting) return;
      waiting = false;
      this.starting[kind]--;
    };
    return {
      started,
      release: () => {
        if (!held) return;
        held = false;
        started();
        this.used[kind]--;
      },
    };
  }
}

// The custom server and Next-bundled PDF route live in the same Node process.
const globalBudget = globalThis as typeof globalThis & { __metisBrowserBudget?: BrowserBudget };
export const browserBudget = globalBudget.__metisBrowserBudget ??= new BrowserBudget();
export type BrowserReservation = Awaited<ReturnType<BrowserBudget["reserve"]>>;

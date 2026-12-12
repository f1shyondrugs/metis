import { getDatabase } from "@/server/db/sqlite";
import { CONTAINER_UPDATE_UNSUPPORTED, isContainerRuntime } from "../../shared/contracts/container-runtime";
import { config } from "@/server/runtime/config";
import { logError } from "@/server/runtime/error-logs";
import { checkForUpdate, resolveGithubRepo } from "@/server/updates/github-releases";
import { buildUpdateJobRange } from "@/server/updates/update-history";
import { getUpdateJob, startInstallerUpdateJob } from "@/server/updates/update-job";

export type UpdateSchedule = {
  enabled: boolean;
  time: string;
  timezone: string;
  lastRunKey?: string;
};

const KEY = "system:update-schedule";
const DEFAULT: UpdateSchedule = { enabled: false, time: "03:00", timezone: "UTC" };
const LOG_LABEL = "update-scheduler";
const TICK_MS = 30_000;
const JOB_POLL_MS = 2_000;
const JOB_DEADLINE_MS = 40 * 60_000;

export function isUpdateScheduleTime(value: unknown): value is string {
  return typeof value === "string" && /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/.test(value);
}

/** True when the runtime can resolve the IANA zone. An unresolvable zone makes every date lookup throw. */
export function isValidTimezone(value: unknown): value is string {
  if (typeof value !== "string" || !value.trim()) return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

export function getUpdateSchedule(): UpdateSchedule {
  const row = getDatabase().prepare("SELECT data FROM settings WHERE key = ?").get(KEY) as { data?: string } | undefined;
  try {
    const value = JSON.parse(row?.data || "{}") as Partial<UpdateSchedule>;
    return {
      enabled: value.enabled === true,
      time: isUpdateScheduleTime(value.time) ? value.time : DEFAULT.time,
      // A stored zone the runtime cannot resolve must not disable the scheduler: fall back to UTC.
      timezone: isValidTimezone(value.timezone) ? value.timezone : DEFAULT.timezone,
      ...(value.lastRunKey ? { lastRunKey: value.lastRunKey } : {}),
    };
  } catch {
    return { ...DEFAULT };
  }
}

export function saveUpdateSchedule(input: Partial<UpdateSchedule>) {
  const current = getUpdateSchedule();
  const next: UpdateSchedule = {
    enabled: input.enabled ?? current.enabled,
    time: isUpdateScheduleTime(input.time) ? input.time : current.time,
    timezone: isValidTimezone(input.timezone) ? input.timezone : current.timezone,
    ...((input.lastRunKey || current.lastRunKey) ? { lastRunKey: input.lastRunKey || current.lastRunKey } : {}),
  };
  getDatabase().prepare("INSERT OR REPLACE INTO settings (key, owner_id, data) VALUES (?, NULL, ?)").run(KEY, JSON.stringify(next));
  return next;
}

function parts(date: Date, timezone: string) {
  return Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(date).filter((part) => part.type !== "literal").map((part) => [part.type, part.value]),
  );
}

export function nextUpdateAt(schedule = getUpdateSchedule(), from = new Date()) {
  const [hour, minute] = schedule.time.split(":").map(Number);
  try {
    for (let offset = 0; offset < 48 * 60; offset += 1) {
      const candidate = new Date(from.getTime() + offset * 60_000);
      const p = parts(candidate, schedule.timezone);
      if (Number(p.hour) === hour && Number(p.minute) === minute) return candidate.toISOString();
    }
  } catch {
    // Unresolvable timezone: there is no meaningful next run.
    return null;
  }
  return null;
}

export type UpdateScheduleTickOutcome =
  | "disabled"
  | "busy"
  | "not-due"
  | "already-ran"
  | "no-update"
  | "updated"
  | "failed"
  | "timeout";

export type UpdateScheduleTickDeps = {
  now: () => Date;
  sleep: (ms: number) => Promise<void>;
  checkForUpdate: typeof checkForUpdate;
  resolveGithubRepo: typeof resolveGithubRepo;
  startInstallerUpdateJob: typeof startInstallerUpdateJob;
  getUpdateJob: typeof getUpdateJob;
  pollMs: number;
  deadlineMs: number;
};

const DEFAULT_DEPS: UpdateScheduleTickDeps = {
  now: () => new Date(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  checkForUpdate,
  resolveGithubRepo,
  startInstallerUpdateJob,
  getUpdateJob,
  pollMs: JOB_POLL_MS,
  deadlineMs: JOB_DEADLINE_MS,
};

function logScheduler(level: "error" | "warn" | "info", message: string, context: Record<string, unknown>) {
  logError({ level, source: "system", sessionLabel: LOG_LABEL, message, context });
}

function describeError(error: unknown) {
  const text = error instanceof Error ? error.message : String(error || "");
  return text.trim() || "Unknown error";
}

let timer: NodeJS.Timeout | undefined;
let running = false;

/**
 * One scheduler evaluation. Never throws: every failure is logged with its cause and the next step, because the
 * scheduler runs unattended and a swallowed error would leave an operator without any trace of a missed update.
 * The day's run key is recorded BEFORE the update starts so a crash loop cannot repeat the same update every 30 s.
 */
export async function runUpdateScheduleTick(overrides: Partial<UpdateScheduleTickDeps> = {}): Promise<UpdateScheduleTickOutcome> {
  const deps: UpdateScheduleTickDeps = { ...DEFAULT_DEPS, ...overrides };
  let schedule: UpdateSchedule;
  let runKey = "";
  if (isContainerRuntime()) return "disabled";
  try {
    schedule = getUpdateSchedule();
    if (!schedule.enabled) return "disabled";
    if (running) return "busy";
    const p = parts(deps.now(), schedule.timezone);
    const [hour, minute] = schedule.time.split(":").map(Number);
    runKey = `${p.year}-${p.month}-${p.day} ${schedule.time}`;
    if (Number(p.hour) !== hour || Number(p.minute) !== minute) return "not-due";
    if (schedule.lastRunKey === runKey) return "already-ran";
  } catch (error) {
    logScheduler(
      "error",
      `The update scheduler could not read its schedule: ${describeError(error)}. No automatic update was started; open Settings → Updates to check the schedule or update manually.`,
      { runKey: runKey || null },
    );
    return "failed";
  }

  running = true;
  const retryHint = `The next attempt is tomorrow at ${schedule.time} (${schedule.timezone}); to update sooner, open Settings → Updates and install manually.`;
  let tag = "";
  let jobId = "";
  try {
    saveUpdateSchedule({ lastRunKey: runKey });
    const update = await deps.checkForUpdate(config.root, fetch, "releases");
    if (!update.updateAvailable) return "no-update";
    tag = update.latestTag;
    const job = await deps.startInstallerUpdateJob(
      {
        root: config.root,
        installDir: config.installDir,
        repository: await deps.resolveGithubRepo(config.installDir),
        docker: config.docker,
        channel: "releases",
        tag: update.latestTag,
        serviceName: config.serviceName,
        dataDir: config.dataDir,
      },
      buildUpdateJobRange({
        channel: "releases",
        currentRef: update.currentRef,
        currentTag: update.currentManifest.tag,
        currentVersion: update.currentManifest.version,
        currentCommit: update.currentManifest.commit || update.currentRef,
        tag: update.latestTag,
      }),
    );
    jobId = job.jobId;
    logScheduler("info", `Scheduled update to ${tag} started (job ${jobId}, run ${runKey}).`, { runKey, tag, jobId });

    let waited = 0;
    while (waited < deps.deadlineMs) {
      await deps.sleep(deps.pollMs);
      waited += deps.pollMs;
      const current = deps.getUpdateJob(jobId);
      if (current?.status === "failed") {
        throw new Error(current.error || "The installer update job reported a failure without details.");
      }
      if (current?.status === "ready") {
        logScheduler("info", `Scheduled update to ${tag} finished (job ${jobId}).`, { runKey, tag, jobId });
        return "updated";
      }
    }
    logScheduler(
      "warn",
      `Scheduled update to ${tag} did not finish within ${Math.round(deps.deadlineMs / 60_000)} minutes (job ${jobId}). The installer job may still be running or may have been lost by a restart; open Settings → Updates → Logs to check its state before retrying.`,
      { runKey, tag, jobId, deadlineMs: deps.deadlineMs },
    );
    return "timeout";
  } catch (error) {
    logScheduler(
      "error",
      `Scheduled update at ${schedule.time} ${schedule.timezone} failed${tag ? ` for ${tag}` : ""}: ${describeError(error)}. ${retryHint}`,
      { runKey, tag: tag || null, jobId: jobId || null, timezone: schedule.timezone },
    );
    return "failed";
  } finally {
    running = false;
  }
}

export function startUpdateScheduler() {
  if (isContainerRuntime()) {
    logScheduler("info", `${CONTAINER_UPDATE_UNSUPPORTED.code}: the update scheduler stays off in the container runtime.`, { code: CONTAINER_UPDATE_UNSUPPORTED.code });
    return;
  }
  if (timer) return;
  const tick = () => {
    void runUpdateScheduleTick().catch((error) => {
      logScheduler("error", `The update scheduler tick crashed: ${describeError(error)}.`, {});
    });
  };
  timer = setInterval(tick, TICK_MS);
  tick();
}

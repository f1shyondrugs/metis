import { isSqliteBusyError } from "../db/sqlite";

/**
 * Turns the observer's lock collisions into few, traceable messages: a short lock
 * is summarised, a lasting one is escalated once (and then reminded), and every
 * other error stays visible, rate limited per message.
 */

export type ObserverLog = { level: "info" | "warn" | "error"; message: string; context: Record<string, unknown> };
export type ObserverHealthOptions = { escalateMs?: number; reminderMs?: number; summaryMs?: number };

type Episode = { since: number; attempts: number; phases: Set<string>; reportedAt?: number };
type Window = {
  since: number; until: number; attempts: number; phases: Set<string>;
  episodes: number; longestMs: number;
};

const iso = (ms: number) => new Date(ms).toISOString();
const seconds = (ms: number) => (ms / 1000).toFixed(1);

export function createObserverHealth(
  emit: (log: ObserverLog) => void,
  options: ObserverHealthOptions & { now?: () => number } = {},
) {
  const { escalateMs = 30_000, reminderMs = 15 * 60_000, summaryMs = 5 * 60_000, now = Date.now } = options;
  let episode: Episode | undefined;
  let window: Window | undefined;
  let lastSummaryAt = -Infinity;
  const failing = new Set<string>();
  const errors = new Map<string, { loggedAt: number; suppressed: number }>();

  const context = (since: number, until: number, attempts: number, phases: Set<string>) => ({
    cause: "database is locked", phases: [...phases], attempts,
    firstAt: iso(since), lastAt: iso(until), waitedMs: until - since,
  });

  function add(since: number, until: number, attempts: number, phases: Iterable<string>) {
    window ??= { since, until, attempts: 0, phases: new Set(), episodes: 0, longestMs: 0 };
    window.since = Math.min(window.since, since);
    window.until = Math.max(window.until, until);
    window.attempts += attempts;
    for (const phase of phases) window.phases.add(phase);
    window.episodes++;
    window.longestMs = Math.max(window.longestMs, until - since);
  }

  function ok(phase: string) {
    if (!failing.delete(phase) || failing.size || !episode) return;
    const done = episode;
    const at = now();
    episode = undefined;
    if (done.reportedAt === undefined) return add(done.since, at, done.attempts, done.phases);
    emit({
      level: "warn",
      message: `recovered after the database was locked for ${seconds(at - done.since)} s (${done.attempts} attempts)`,
      context: context(done.since, at, done.attempts, done.phases),
    });
  }

  return {
    get busy() { return failing.size > 0; },
    ok,
    fail(phase: string, error: unknown) {
      const at = now();
      if (isSqliteBusyError(error)) {
        episode ??= { since: at, attempts: 0, phases: new Set() };
        episode.attempts++;
        episode.phases.add(phase);
        failing.add(phase);
        if (at - episode.since >= escalateMs && (episode.reportedAt === undefined || at - episode.reportedAt >= reminderMs)) {
          episode.reportedAt = at;
          emit({
            level: "error",
            message: `failed: database stayed locked for ${seconds(at - episode.since)} s (${episode.attempts} attempts, phases: ${[...episode.phases].join(", ")})`,
            context: context(episode.since, at, episode.attempts, episode.phases),
          });
        }
        return;
      }
      // Reaching any other error means this phase got past the lock.
      ok(phase);
      const cause = error instanceof Error ? error.message : String(error);
      const entry = errors.get(cause);
      if (entry && at - entry.loggedAt < summaryMs) {
        entry.suppressed++;
        return;
      }
      errors.set(cause, { loggedAt: at, suppressed: 0 });
      emit({
        level: "error",
        message: `failed: ${cause}`,
        context: { cause, phase, at: iso(at), stack: error instanceof Error ? error.stack : undefined, suppressed: entry?.suppressed ?? 0 },
      });
    },
    /** Emits what has accumulated; `force` (shutdown) ignores the rate limits. */
    flush(force = false) {
      const at = now();
      if (window && (force || (!episode && at - lastSummaryAt >= summaryMs))) {
        emit({
          level: "info",
          message: `waited for a locked database: ${window.episodes} episode(s), ${window.attempts} attempts, longest ${seconds(window.longestMs)} s`,
          context: {
            ...context(window.since, window.until, window.attempts, window.phases),
            waitedMs: window.longestMs, episodes: window.episodes,
          },
        });
        window = undefined;
        lastSummaryAt = at;
      }
      if (force && episode) {
        // Emitted before clearing so `busy` still tells the caller not to write to the database.
        emit({
          level: "warn",
          message: `stopped while the database was still locked (${episode.attempts} attempts, ${seconds(at - episode.since)} s)`,
          context: context(episode.since, at, episode.attempts, episode.phases),
        });
        episode = undefined;
        failing.clear();
      }
      for (const [cause, entry] of errors) {
        if (!force && at - entry.loggedAt < summaryMs) continue;
        if (!entry.suppressed) {
          if (!force) errors.delete(cause);
          continue;
        }
        emit({
          level: "error",
          message: `failed: ${cause} (repeated ${entry.suppressed} times)`,
          context: { cause, at: iso(at), since: iso(entry.loggedAt), repeated: entry.suppressed },
        });
        errors.set(cause, { loggedAt: at, suppressed: 0 });
      }
    },
  };
}

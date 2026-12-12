import { setTimeout as sleep } from "node:timers/promises";
import { canAccessChat } from "@/server/projects/project-access";
import { notificationDatabase, createNotification, getNotificationPrefs, isAgentFinishedNotification, type NotificationRecord } from "@/server/account/notification-store";
import { readyNotificationSessions, sendQueuedNotification, type ReadyNotificationSession } from "@/server/account/notification-remote";
import { isSqliteBusyError, transaction } from "@/server/db/sqlite";
import { remoteNotificationAllowed } from "@/shared/domain/account/notification-preferences";

type RunNotification = { ownerId: string; chatId: string; title: string; body: string; sourceKey: string; createdAt: string };

// Pure classification: no database access, so it never runs under a lock.
function runNotification(event: Record<string, unknown>): RunNotification | null {
  const ownerId = String(event.user_id || "");
  if (!ownerId) return null;
  let data: Record<string, unknown> = {};
  try { const parsed = JSON.parse(String(event.data)); if (parsed && typeof parsed === "object") data = parsed; } catch {}
  const kind = String(event.event);
  const notify = (title: string, body: string, source: string): RunNotification =>
    ({ ownerId, chatId: String(event.chat_id), title, body, sourceKey: `run:${ownerId}:${source}`, createdAt: String(event.created_at) });
  if (kind === "status") {
    if (data.status !== "waiting_provider_limit" || typeof data.resetAt !== "string" || !Number.isFinite(Date.parse(data.resetAt))) return null;
    const resetAt = new Date(data.resetAt).toISOString();
    return notify("Provider limit reached", `The run will continue automatically after ${resetAt}.`,
      `provider-limit:${String(event.job_id)}:${resetAt}`);
  }
  if (kind === "workspace") {
    const workspace = data.workspace as Record<string, unknown> | undefined;
    if (!workspace || workspace.type !== "plan" || typeof workspace.id !== "string") return null;
    return notify("Plan ready", "Open the chat to review the plan.", `plan:${String(event.job_id)}:${workspace.id}`);
  }
  if (kind === "done" && typeof data.status === "string" &&
      !["finished", "completed", "success", "succeeded", "done"].includes(data.status.toLowerCase())) return null;
  // Never copy run output/tool payloads or error stacks into OS notifications.
  const title = kind === "done" ? "Run completed" : kind === "error" ? "Run failed" : "Answer needed";
  const body = kind === "question" ? "A question is waiting for your answer in the chat." : kind === "error" ? "Open the chat for details." : "The result is available in the chat.";
  return notify(title, body, `${kind}:${kind === "question" ? String(data.questionId || event.id) : String(event.job_id)}`);
}

const EVENT_LIMIT = 500;
// Events that notify nobody only move the cursor this often: every write
// competes with running chats for SQLite's single writer lock.
const CURSOR_STEP = 500;

// A durable cursor and source keys make replay/restart idempotent across processes.
export function observeNotificationEvents() {
  const db = notificationDatabase();
  const { cursor } = db.prepare("SELECT cursor FROM notification_observer WHERE key='runs'").get() as {cursor:number};
  const { tail } = db.prepare("SELECT COALESCE(MAX(id),0) AS tail FROM run_events").get() as {tail:number};
  if (tail <= cursor) return 0;
  // run_events rows are never updated and AUTOINCREMENT ids are committed in
  // order, so reading them needs no transaction.
  const events = db.prepare(`SELECT e.id,e.job_id,e.chat_id,e.user_id,e.event,e.data,e.created_at
    FROM run_events e WHERE e.id>? AND e.id<=? AND e.event IN ('done','error','question','status','workspace') ORDER BY e.id LIMIT ${EVENT_LIMIT}`)
    .all(cursor,tail) as Array<Record<string, unknown>>;
  const found = events.map(runNotification).filter(notification => notification !== null);
  const nextCursor = events.length === EVENT_LIMIT ? Number(events[events.length - 1].id) : tail;
  if (!found.length && nextCursor - cursor < CURSOR_STEP) return events.length;
  transaction(() => {
    for (const { ownerId, sourceKey, createdAt, ...input } of found) {
      if (canAccessChat(input.chatId, ownerId)) createNotification(ownerId, input, sourceKey, createdAt);
    }
    db.prepare("UPDATE notification_observer SET cursor=? WHERE key='runs' AND cursor<?").run(nextCursor, nextCursor);
  });
  return events.length;
}
export type SendQueuedNotification = (target: ReadyNotificationSession, notification: NotificationRecord, agentFinished: boolean) => Promise<boolean | null>;
type Delivery = NotificationRecord & { sourceKey: string | null; retryAt: number };
const BATCH_LIMIT = 32;
const RETRY_MS = 30000;

export type WritePhase = "prune" | "claim" | "complete";
export type DispatchHooks = {
  /** A write collided with another writer; it is retried. */
  locked?: (phase: WritePhase, error: unknown) => void;
  /** The writer lock was available again for these phases. */
  free?: (...phases: WritePhase[]) => void;
};
/** Defaults give up after about 12 s, well inside the RETRY_MS reservation. */
export type RetryOptions = { attempts?: number; baseMs?: number };
const ALL_PHASES: WritePhase[] = ["prune", "claim", "complete"];

// Deliberately leave the records and acknowledged rows in place. There is
// no device FK on deliveries: deleting a device must not erase its ACK history.
function prunePendingDeliveries(cutoff: string): boolean {
  const db = notificationDatabase();
  const stale = `acknowledged_at IS NULL AND EXISTS (
    SELECT 1 FROM notification_records n
    WHERE n.id=notification_deliveries.notification_id
      AND (julianday(n.created_at) IS NULL OR julianday(n.created_at)<=julianday(?) OR NOT EXISTS (
        SELECT 1 FROM remote_clients c WHERE c.id=notification_deliveries.client_id AND c.owner_id=n.owner_id
          AND c.revoked_at IS NULL AND c.status<>'revoked'
      ))
  )`;
  if (!db.prepare(`SELECT 1 FROM notification_deliveries WHERE ${stale} LIMIT 1`).get(cutoff)) return false;
  db.prepare(`DELETE FROM notification_deliveries WHERE ${stale}`).run(cutoff);
  return true;
}

export function createNotificationDispatcher(hooks: DispatchHooks = {}, { attempts = 8, baseMs = 100 }: RetryOptions = {}) {
  const inFlight = new Set<string>();
  let lastServed: string | undefined;
  // Results of finished pushes that could not be stored yet. They are written
  // before anything is claimed again, so a long lock does not push twice.
  const unsaved: Array<() => unknown> = [];
  // One claim at a time: every write that hits a lock blocks this thread for the
  // whole busy_timeout. `stuck` remembers that claiming gave up.
  let claiming = false;
  let stuck = false;

  // One write attempt. Undefined means the writer lock is held elsewhere.
  function tryWrite<T>(phase: WritePhase, write: () => T): { value: T } | undefined {
    try {
      const value = write();
      hooks.free?.(...ALL_PHASES);
      return { value };
    } catch (error) {
      if (!isSqliteBusyError(error)) throw error;
      hooks.locked?.(phase, error);
      return undefined;
    }
  }

  // Further attempts after a failed one, with backoff and jitter; undefined
  // when the lock outlasted all of them.
  async function retryWrite<T>(phase: WritePhase, write: () => T): Promise<{ value: T } | undefined> {
    for (let attempt = 1; attempt < attempts; attempt++) {
      await sleep(Math.min(baseMs * 40, baseMs * 2 ** (attempt - 1)) * (0.75 + Math.random() / 2));
      const done = tryWrite(phase, write);
      if (done) return done;
    }
    return undefined;
  }

  return async function dispatch(
    ready = readyNotificationSessions(),
    send: SendQueuedNotification = sendQueuedNotification,
  ) {
    const db = notificationDatabase();
    const now = Date.now();
    const cutoff = new Date(now - 86400000).toISOString();
    if (claiming) return;
    if (stuck) {
      // Only a free writer lock ends the failed claim episode.
      try {
        db.exec("BEGIN IMMEDIATE");
        db.exec("ROLLBACK");
      } catch (error) {
        if (!isSqliteBusyError(error)) throw error;
        hooks.locked?.("claim", error);
        return;
      }
      stuck = false;
      hooks.free?.(...ALL_PHASES);
    }
    while (unsaved.length) {
      try {
        unsaved[0]();
      } catch (error) {
        if (!isSqliteBusyError(error)) {
          unsaved.shift();
          throw error;
        }
        hooks.locked?.("complete", error);
        return;
      }
      unsaved.shift();
      hooks.free?.(...ALL_PHASES);
    }
    try {
      // Not inside the call: `hooks.free?.(...)` would skip pruning without hooks.
      const pruned = prunePendingDeliveries(cutoff);
      hooks.free?.(...(pruned ? ALL_PHASES : ["prune" as const]));
    } catch (error) {
      if (!isSqliteBusyError(error)) throw error;
      // Housekeeping only: the query below skips stale rows anyway.
      hooks.locked?.("prune", error);
    }
    const slots = BATCH_LIMIT - inFlight.size;
    if (slots <= 0 || !ready.length) return;

    // Rotate by stable device ID (even if the previously served device
    // disappears). A slow device occupies at most one slot across polls.
    const ordered = [...ready].sort((a, b) => a.clientId < b.clientId ? -1 : a.clientId > b.clientId ? 1 : 0);
    const after = lastServed;
    const start = ordered.findIndex(target => after === undefined || target.clientId > after);
    const offset = start < 0 ? 0 : start;
    const find = db.prepare(`SELECT n.id,n.sequence,n.title,n.body,n.chat_id AS chatId,n.created_at AS createdAt,
      n.source_key AS sourceKey,d.retry_at AS retryAt
      FROM notification_deliveries d JOIN notification_records n ON n.id=d.notification_id
      JOIN remote_clients c ON c.id=d.client_id AND c.owner_id=n.owner_id
      WHERE d.client_id=? AND n.owner_id=? AND c.revoked_at IS NULL AND c.status<>'revoked'
        AND d.acknowledged_at IS NULL AND d.retry_at<=? AND julianday(n.created_at)>julianday(?)
        AND (? OR n.source_key IS NULL OR substr(n.source_key,1,length(?))<>?)
      ORDER BY n.sequence LIMIT 1`);
    const claim = db.prepare(`UPDATE notification_deliveries SET retry_at=?
      WHERE notification_id=? AND client_id=? AND retry_at=? AND acknowledged_at IS NULL`);
    const complete = db.prepare(`UPDATE notification_deliveries SET attempts=attempts+1,acknowledged_at=?
      WHERE notification_id=? AND client_id=? AND retry_at=? AND acknowledged_at IS NULL`);
    const deliveries: Promise<void>[] = [];
    claiming = true;
    try {
      for (let index = 0; index < ordered.length && deliveries.length < slots; index++) {
        const target = ordered[(offset + index) % ordered.length];
        const { ownerId, clientId } = target;
        if (inFlight.has(clientId)) continue;
        const prefs = getNotificationPrefs(ownerId);
        if (!remoteNotificationAllowed(prefs,false,clientId)) continue;
        const prefix = `run:${ownerId}:done:`;
        const row = find.get(clientId,ownerId,now,cutoff,Number(prefs.agentFinishedEnabled),prefix,prefix) as Delivery | undefined;
        if (!row) continue;
        const { retryAt, sourceKey, ...notification } = row;
        inFlight.add(clientId);
        lastServed = clientId;
        let reservedUntil = 0;
        let claimed: { value: number | bigint } | undefined;
        try {
          const reserve = () => claim.run(reservedUntil = Date.now() + RETRY_MS, row.id, clientId, retryAt).changes;
          // No await while the lock is free: all claims and sends start in one tick.
          claimed = tryWrite("claim", reserve) ?? await retryWrite("claim", reserve);
        } catch (error) {
          inFlight.delete(clientId);
          throw error;
        }
        if (!claimed?.value) {
          inFlight.delete(clientId);
          if (claimed) continue;
          stuck = true;
          break;
        }
        deliveries.push((async () => {
          const outcome = await Promise.resolve()
            .then(() => send(target, notification, isAgentFinishedNotification(ownerId, sourceKey)))
            .catch(() => false);
          const acknowledgedAt = outcome ? new Date().toISOString() : null;
          const save = () => outcome === null
            ? claim.run(retryAt, row.id, clientId, reservedUntil)
            : complete.run(acknowledgedAt, row.id, clientId, reservedUntil);
          if (!tryWrite("complete", save) && !await retryWrite("complete", save)) unsaved.push(save);
        })().finally(() => { inFlight.delete(clientId); }));
      }
    } finally {
      claiming = false;
      // Observe all completion errors even if claiming another row throws.
      const outcomes = await Promise.allSettled(deliveries);
      for (const outcome of outcomes) if (outcome.status === "rejected") throw outcome.reason;
    }
  };
}

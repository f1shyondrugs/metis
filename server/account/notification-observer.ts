import { canAccessChat } from "@/server/projects/project-access";
import { notificationDatabase, createNotification, getNotificationPrefs, isAgentFinishedNotification, type NotificationRecord } from "@/server/account/notification-store";
import { readyNotificationSessions, sendQueuedNotification, type ReadyNotificationSession } from "@/server/account/notification-remote";
import { transaction } from "@/server/db/sqlite";
import { remoteNotificationAllowed } from "@/shared/domain/account/notification-preferences";

// A durable cursor and source keys make replay/restart idempotent across processes.
export function observeNotificationEvents() {
  const db = notificationDatabase();
  const current = db.prepare("SELECT cursor FROM notification_observer WHERE key='runs'").get() as {cursor:number};
  const tail = db.prepare("SELECT COALESCE(MAX(id),0) AS tail FROM run_events").get() as {tail:number};
  if (tail.tail <= current.cursor) return 0;
  return transaction(() => {
    const { cursor } = db.prepare("SELECT cursor FROM notification_observer WHERE key='runs'").get() as {cursor:number};
    const { tail } = db.prepare("SELECT COALESCE(MAX(id),0) AS tail FROM run_events").get() as {tail:number};
    const events = db.prepare(`SELECT e.id,e.job_id,e.chat_id,e.user_id,e.event,e.data,e.created_at
      FROM run_events e WHERE e.id>? AND e.id<=? AND e.event IN ('done','error','question','status','workspace') ORDER BY e.id LIMIT 500`).all(cursor,tail) as Array<Record<string, unknown>>;
    for (const event of events) {
      const ownerId = String(event.user_id || "");
      if (!ownerId || !["done", "error", "question", "status", "workspace"].includes(String(event.event))) continue;
      if (!canAccessChat(String(event.chat_id), ownerId)) continue;
      let data: Record<string, unknown> = {};
      try { const parsed = JSON.parse(String(event.data)); if (parsed && typeof parsed === "object") data = parsed; } catch {}
      const kind = String(event.event);
      if (kind === "status") {
        if (data.status !== "waiting_provider_limit" || typeof data.resetAt !== "string" || !Number.isFinite(Date.parse(data.resetAt))) continue;
        const resetAt = new Date(data.resetAt).toISOString();
        createNotification(ownerId, {
          title: "Provider limit reached",
          body: `The run will continue automatically after ${resetAt}.`,
          chatId: String(event.chat_id),
        }, `run:${ownerId}:provider-limit:${String(event.job_id)}:${resetAt}`, String(event.created_at));
        continue;
      }
      if (kind === "workspace") {
        const workspace = data.workspace as Record<string, unknown> | undefined;
        if (!workspace || workspace.type !== "plan" || typeof workspace.id !== "string") continue;
        createNotification(ownerId, { title: "Plan ready", body: "Open the chat to review the plan.", chatId: String(event.chat_id) },
          `run:${ownerId}:plan:${String(event.job_id)}:${workspace.id}`, String(event.created_at));
        continue;
      }
      if (kind === "done" && typeof data.status === "string" &&
          !["finished", "completed", "success", "succeeded", "done"].includes(data.status.toLowerCase())) continue;
      // Never copy run output/tool payloads or error stacks into OS notifications.
      const title = kind === "done" ? "Run completed" : kind === "error" ? "Run failed" : "Answer needed";
      const body = kind === "question" ? "A question is waiting for your answer in the chat." : kind === "error" ? "Open the chat for details." : "The result is available in the chat.";
      const source = kind === "question" ? String(data.questionId || event.id) : String(event.job_id);
      createNotification(ownerId, { title, body, chatId: String(event.chat_id) }, `run:${ownerId}:${kind}:${source}`, String(event.created_at));
    }
    const nextCursor = events.length === 500 ? Number(events[events.length - 1].id) : Math.max(cursor,tail);
    db.prepare("UPDATE notification_observer SET cursor=? WHERE key='runs'").run(nextCursor);
    return events.length;
  });
}
export type SendQueuedNotification = (target: ReadyNotificationSession, notification: NotificationRecord, agentFinished: boolean) => Promise<boolean | null>;
type Delivery = NotificationRecord & { sourceKey: string | null; retryAt: number };
const BATCH_LIMIT = 32;
const RETRY_MS = 30000;

// Deliberately leave the records and acknowledged rows in place. There is
// no device FK on deliveries: deleting a device must not erase its ACK history.
function prunePendingDeliveries(cutoff: string) {
  const db = notificationDatabase();
  const stale = `acknowledged_at IS NULL AND EXISTS (
    SELECT 1 FROM notification_records n
    WHERE n.id=notification_deliveries.notification_id
      AND (julianday(n.created_at) IS NULL OR julianday(n.created_at)<=julianday(?) OR NOT EXISTS (
        SELECT 1 FROM remote_clients c WHERE c.id=notification_deliveries.client_id AND c.owner_id=n.owner_id
          AND c.revoked_at IS NULL AND c.status<>'revoked'
      ))
  )`;
  if (db.prepare(`SELECT 1 FROM notification_deliveries WHERE ${stale} LIMIT 1`).get(cutoff))
    db.prepare(`DELETE FROM notification_deliveries WHERE ${stale}`).run(cutoff);
}

export function createNotificationDispatcher() {
  const inFlight = new Set<string>();
  let lastServed: string | undefined;
  return async function dispatch(
    ready = readyNotificationSessions(),
    send: SendQueuedNotification = sendQueuedNotification,
  ) {
    const db = notificationDatabase();
    const now = Date.now();
    const cutoff = new Date(now - 86400000).toISOString();
    prunePendingDeliveries(cutoff);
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
        const reservedUntil = now + RETRY_MS;
        if (!claim.run(reservedUntil,row.id,clientId,retryAt).changes) continue;
        inFlight.add(clientId);
        lastServed = clientId;
        deliveries.push(Promise.resolve().then(() => send(target,notification,isAgentFinishedNotification(ownerId,sourceKey)))
          .catch(() => false).then(outcome => {
            if (outcome === null) claim.run(retryAt,row.id,clientId,reservedUntil);
            else complete.run(outcome ? new Date().toISOString() : null,row.id,clientId,reservedUntil);
          }).finally(() => { inFlight.delete(clientId); }));
      }
    } finally {
      // Observe all completion errors even if claiming another row throws.
      const outcomes = await Promise.allSettled(deliveries);
      for (const outcome of outcomes) if (outcome.status === "rejected") throw outcome.reason;
    }
  };
}

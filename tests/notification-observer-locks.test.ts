// Regression tests for "[notifications] Observer failed database is locked".
// Lock windows are opened and released by events, never by wall-clock timing.
import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

const root = mkdtempSync(path.join(os.tmpdir(), "metis-observer-locks-"));
Object.assign(process.env, {
  AI_CHAT_ROOT: root,
  CHAT_DATA_DIR: root,
  CHAT_DB_PATH: path.join(root, "test.sqlite"),
  AGENT_CWD: root,
});

test("notification observer under a locked database", async t => {
  const store = await import("../server/account/notification-store");
  const observer = await import("../server/account/notification-observer");
  const { createObserverHealth } = await import("../server/account/notification-observer-health");
  const db = store.notificationDatabase();
  const now = new Date().toISOString();
  db.prepare("INSERT INTO users(id,username,password_hash,created_at) VALUES ('alice','alice','not-a-real-password',?)").run(now);
  db.prepare("INSERT INTO remote_clients(id,owner_id,name,created_at,updated_at) VALUES ('pc','alice','PC',?,?)").run(now, now);
  // Fail fast on the writer lock so only the code under test decides about retries.
  db.exec("PRAGMA busy_timeout=1");
  const lock = new DatabaseSync(process.env.CHAT_DB_PATH!);
  let held = false;
  const acquire = () => { lock.exec("BEGIN IMMEDIATE"); held = true; };
  const release = () => { if (held) { lock.exec("ROLLBACK"); held = false; } };
  t.after(() => { release(); lock.close(); db.close(); rmSync(root, { recursive: true, force: true }); });

  const ready = [{ clientId: "pc", ownerId: "alice", sessionId: "session" }];
  const delivery = (notificationId: string) => db
    .prepare("SELECT attempts,acknowledged_at AS acked FROM notification_deliveries WHERE notification_id=?")
    .get(notificationId) as { attempts: number; acked: string | null };

  await t.test("a held write lock is retried and the delivery succeeds", async () => {
    const notification = store.createNotification("alice", { title: "held lock" });
    const failures: string[] = [];
    const freed: string[] = [];
    const sent: string[] = [];
    const dispatch = observer.createNotificationDispatcher({
      locked: phase => { failures.push(phase); if (failures.length === 2) release(); },
      free: (...phases) => freed.push(...phases),
    }, { attempts: 8, baseMs: 1 });
    acquire();
    await dispatch(ready, async (_target, item) => { sent.push(item.id); return true; });
    assert.deepEqual(failures, ["claim", "claim"]);
    assert.ok(freed.includes("claim"));
    assert.deepEqual(sent, [notification.id]);
    assert.ok(delivery(notification.id).acked);
  });

  await t.test("an ACK is retried while the lock outlasts the send", async () => {
    const notification = store.createNotification("alice", { title: "slow ack" });
    const failures: string[] = [];
    let sends = 0;
    const dispatch = observer.createNotificationDispatcher({
      locked: phase => { failures.push(phase); if (failures.length === 2) release(); },
    }, { attempts: 8, baseMs: 1 });
    await dispatch(ready, async () => { sends++; acquire(); return true; });
    assert.deepEqual(failures, ["complete", "complete"]);
    assert.equal(sends, 1);
    assert.ok(delivery(notification.id).acked);
    assert.equal(delivery(notification.id).attempts, 1);
  });

  await t.test("an ACK survives exhausted retries and is saved later without a second push", async () => {
    const notification = store.createNotification("alice", { title: "kept ack" });
    let sends = 0;
    const send = async () => { sends++; acquire(); return true; };
    const dispatch = observer.createNotificationDispatcher({}, { attempts: 2, baseMs: 1 });
    await dispatch(ready, send);
    assert.equal(delivery(notification.id).acked, null);
    await dispatch(ready, send); // Still locked: the ACK stays queued.
    release();
    await dispatch(ready, send);
    assert.ok(delivery(notification.id).acked);
    assert.equal(delivery(notification.id).attempts, 1);
    assert.equal(sends, 1);
  });

  await t.test("a permanent lock is reported once and then as recovered", async () => {
    const notification = store.createNotification("alice", { title: "permanent lock" });
    const logs: Array<{ level: string; message: string; context: Record<string, unknown> }> = [];
    const health = createObserverHealth(log => logs.push(log), { escalateMs: 0 });
    const dispatch = observer.createNotificationDispatcher({
      locked: (phase, error) => health.fail(phase, error),
      free: (...phases) => phases.forEach(phase => health.ok(phase)),
    }, { attempts: 2, baseMs: 1 });
    let sends = 0;
    const send = async () => { sends++; return true; };
    acquire();
    for (let pass = 0; pass < 5; pass++) await dispatch(ready, send);
    assert.equal(sends, 0);
    assert.deepEqual(logs.map(log => log.level), ["error"]);
    assert.match(logs[0].message, /database stayed locked/);
    release();
    await dispatch(ready, send);
    assert.equal(sends, 1);
    assert.ok(delivery(notification.id).acked);
    assert.deepEqual(logs.map(log => log.level), ["error", "warn"]);
    assert.match(logs[1].message, /recovered/);
    // Two claims in the first pass plus one probe in each of the four others.
    assert.equal(logs[1].context.attempts, 6);
    assert.equal(logs[1].context.cause, "database is locked");
  });

  await t.test("events that notify nobody never ask for the write lock", () => {
    db.prepare("INSERT INTO chats(id,owner_id,data,created_at,updated_at) VALUES ('chat','alice',?,?,?)").run(JSON.stringify({ id: "chat", title: "Chat" }), now, now);
    db.prepare("INSERT INTO jobs(id,chat_id,user_id,data,status,updated_at) VALUES ('job','chat','alice',?,'running',?)").run(JSON.stringify({ id: "job", userId: "alice", chatId: "chat" }), now);
    db.prepare("INSERT INTO run_events(job_id,chat_id,user_id,event,data,created_at) VALUES ('job','chat','alice','text','{}',?)").run(now);
    acquire();
    assert.doesNotThrow(() => observer.observeNotificationEvents());
    release();
  });

  await t.test("errors stay rate limited and are repeated only as reminders", () => {
    let clock = 0;
    const logs: Array<{ level: string }> = [];
    const health = createObserverHealth(log => logs.push(log), { escalateMs: 30_000, reminderMs: 60_000, now: () => clock });
    const busy = new Error("database is locked");
    for (clock = 0; clock < 30_000; clock += 1_000) health.fail("claim", busy);
    assert.equal(logs.length, 0, "a short lock is not an error");
    for (; clock < 90_000; clock += 1_000) health.fail("claim", busy);
    assert.deepEqual(logs.map(log => log.level), ["error"]);
    health.fail("claim", busy);
    assert.deepEqual(logs.map(log => log.level), ["error", "error"]);
    health.ok("claim");
    assert.deepEqual(logs.map(log => log.level), ["error", "error", "warn"]);
  });
});

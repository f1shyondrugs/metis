import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { DatabaseSync } from "node:sqlite";
import { WebSocketServer } from "ws";
// @ts-expect-error — the standalone remote client is untyped JavaScript.
import { startRemoteClient } from "../remote-client/client.mjs";
import type { ObserverLog } from "../server/account/notification-observer-health";

const root = mkdtempSync(path.join(os.tmpdir(), "metis-observer-thread-"));
Object.assign(process.env, {
  AI_CHAT_ROOT: root, CHAT_DATA_DIR: root, CHAT_DB_PATH: path.join(root, "test.sqlite"),
  AGENT_CWD: root, CHAT_PASSWORD: "", METIS_AI_BOOTSTRAP_PASSWORD: "",
});
async function until(predicate: () => boolean, timeout = 10000) {
  const deadline = Date.now() + timeout;
  while (!predicate()) {
    assert.ok(Date.now() < deadline, "condition timed out");
    await delay(20);
  }
}

test("two isolated native clients ACK through the worker without blocking each other; replay stays idempotent", async () => {
  const store = await import("../server/account/notification-store");
  const { getDatabase } = await import("../server/db/sqlite");
  const { startNotificationObserver } = await import("../server/account/notification-observer-thread");
  const { createEnrollmentToken, registerRemoteClient } = await import("../server/devices/remote-clients");
  const { authenticateClientMessage, attachRemoteClient } = await import("../server/devices/remote-client-gateway");
  const { readyNotificationSessions } = await import("../server/account/notification-remote");
  const { stopRemotePresenceWriter } = await import("../server/devices/remote-presence");
  const db = getDatabase();
  store.notificationDatabase();
  const now = new Date().toISOString();
  db.prepare("INSERT INTO users(id,username,password_hash,created_at) VALUES ('alice','alice','test',?)").run(now);
  db.prepare("INSERT INTO chats(id,owner_id,data,created_at,updated_at) VALUES ('chat','alice',?,?,?)")
    .run(JSON.stringify({id:"chat",ownerId:"alice"}),now,now);
  db.prepare("INSERT INTO jobs(id,chat_id,user_id,data,status,updated_at) VALUES ('job','chat','alice','{}','running',?)").run(now);
  const devices = ["slow", "fast"].map(name => {
    const registration = registerRemoteClient(createEnrollmentToken("alice").token, { name });
    assert.ok(registration?.client);
    return { id: registration.client.id, credential: registration.credential };
  });
  const server = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  await new Promise(resolve => server.once("listening", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  server.on("connection", socket => {
    socket.once("message", raw => {
      const auth = authenticateClientMessage(JSON.parse(String(raw)));
      if (!auth) return socket.close();
      attachRemoteClient(socket, auth.clientId, auth.ownerId);
      socket.send(JSON.stringify({ type: "authenticated", clientId: auth.clientId }));
    });
  });
  const displayed: Array<[string, string]> = [];
  const lock = new DatabaseSync(process.env.CHAT_DB_PATH!);
  let lockOn = "";
  let release: () => void = () => {};
  const slow = new Promise<void>(resolve => { release = resolve; });
  const clients = devices.map(({ id, credential }, index) => startRemoteClient({
    configPath: path.join(root, id + ".json"),
    config: { server: "http://127.0.0.1:" + address.port, clientId: id, credential },
    nativeNotificationsAvailable: () => true,
    showNotification: async ({ title }: { title: string }) => {
      displayed.push([id, title]);
        if (title === lockOn) {
          lockOn = "";
          lock.exec("BEGIN IMMEDIATE");
        }
      if (index === 0 && title === "Run completed") await slow;
    },
  }));
  let ready = 0;
  const logs: ObserverLog[] = [];
  const logged = (level: ObserverLog["level"], text: string) =>
    logs.filter(log => log.level === level && log.message.includes(text)).length;
  const options = {
    intervalMs: 30,
    // Generous: a worker blocked on the lock must still answer the stop message itself.
    stopTimeoutMs: 10_000,
    // Report a held lock immediately instead of after the production threshold.
    health: { escalateMs: 0 },
    onReady: () => { ready++; },
    onLog: (log: ObserverLog) => { logs.push(log); },
  };
  let stop = startNotificationObserver(options);

  try {
    await until(() => ready === 1 && readyNotificationSessions().length === 2);
    db.prepare("INSERT INTO run_events (job_id,chat_id,user_id,event,data,created_at) VALUES ('job','chat','alice','done','{}',?)").run(new Date().toISOString());
    const acked = (clientId: string) => Number((db.prepare("SELECT COUNT(*) AS n FROM notification_deliveries WHERE client_id=? AND acknowledged_at IS NOT NULL").get(clientId) as { n: number }).n);
    const shown = (title: string) => displayed.filter(entry => entry[1] === title).map(entry => entry[0]).sort();
    const both = [devices[1].id, devices[0].id].sort();
    // Counted per title: after a lock the two devices may store their ACKs at different times.
    const ackedTitle = (title: string) => Number((db.prepare("SELECT COUNT(*) AS n FROM notification_deliveries d JOIN notification_records n ON n.id=d.notification_id WHERE n.title=? AND d.acknowledged_at IS NOT NULL").get(title) as { n: number }).n);
    // Proof that the observer completed a further round: a new notification reached both devices.
    const delivered = async (title: string) => {
      store.createNotification("alice", { title });
      await until(() => ackedTitle(title) === 2);
    };
    await until(() => displayed.length === 2 && acked(devices[1].id) === 1);
    assert.equal(acked(devices[0].id), 0);

    store.createNotification("alice", { title: "Follow-up" });
    await until(() => acked(devices[1].id) === 2);
    assert.equal(displayed.length, 3, "slow client is not sent concurrent work");
    assert.deepEqual(displayed.at(-1), [devices[1].id, "Follow-up"]);
    release();
    await until(() => acked(devices[0].id) === 2);

    await stop();
    db.prepare("UPDATE notification_observer SET cursor=0").run();
    stop = startNotificationObserver(options);
    await until(() => ready === 2);
    await until(() => Number(db.prepare("SELECT cursor FROM notification_observer").get()?.cursor)
      === Number(db.prepare("SELECT MAX(id) AS id FROM run_events").get()?.id));
    await delivered("After replay");
    assert.equal(displayed.length, 6, "durable deliveries do not replay");
    assert.equal(store.getNotificationFeed("alice", 0).notifications.length, 3);

    store.setNotificationPrefs("alice", { remoteEnabled: false });
    store.createNotification("alice", { title: "muted" });
    store.setNotificationPrefs("alice", { remoteEnabled: true });
    await delivered("After mute");
    assert.deepEqual(shown("muted"), []);

    // The lock is taken after the send and before the ACK can be written, and held until reported.
    lockOn = "Locked ACK";
    store.createNotification("alice", { title: "Locked ACK" });
    await until(() => logged("error", "database stayed locked") === 1);
    let ticks = 0;
    const heartbeat = setInterval(() => { ticks++; }, 20);
    try { await until(() => ticks >= 15); } finally { clearInterval(heartbeat); }
    lock.exec("ROLLBACK");
    await until(() => logged("warn", "recovered after the database was locked") === 1);
    await until(() => ackedTitle("Locked ACK") === 2);
    await delivered("After lock");
    assert.deepEqual(shown("Locked ACK"), both, "the ACK is saved later without a second push");
    assert.equal(logged("error", ""), 1);

    // A lock that never clears: one error, and shutdown still completes.
    const from = logs.length;
    lockOn = "Permanent lock";
    store.createNotification("alice", { title: "Permanent lock" });
    await until(() => logged("error", "database stayed locked") === 2);
    await stop();
    await until(() => logged("warn", "stopped while the database was still locked") === 1);
    assert.equal(logs.slice(from).filter(log => log.level === "error").length, 1);
    lock.exec("ROLLBACK");
    await stop(); // Idempotent cleanup.
    assert.ok(logs.every(log => log.context.cause === "database is locked"), JSON.stringify(logs));
  } finally {
    release();
    const closed = Array.from(server.clients, socket => new Promise<void>(resolve => {
      socket.once("close", () => resolve());
      socket.terminate();
    }));
    for (const client of clients) client.stop();
    await Promise.all(closed);
    await new Promise<void>(resolve => server.close(() => resolve()));
    await stopRemotePresenceWriter();
    try { lock.exec("ROLLBACK"); } catch {}
    lock.close();
    await stop();
    db.close();
    rmSync(root,{recursive:true,force:true});
  }
});

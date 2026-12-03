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
  let release: () => void = () => {};
  const slow = new Promise<void>(resolve => { release = resolve; });
  const clients = devices.map(({ id, credential }, index) => startRemoteClient({
    configPath: path.join(root, id + ".json"),
    config: { server: "http://127.0.0.1:" + address.port, clientId: id, credential },
    nativeNotificationsAvailable: () => true,
    showNotification: async ({ title }: { title: string }) => {
      displayed.push([id, title]);
      if (index === 0 && title === "Run completed") await slow;
    },
  }));
  let ready = 0;
  const errors: string[] = [];
  const options = {
    intervalMs: 30,
    stopTimeoutMs: 150,
    onReady: () => { ready++; },
    onError: (message: string) => { errors.push(message); console.error(message); },
  };
  let stop = startNotificationObserver(options);
  const lock = new DatabaseSync(process.env.CHAT_DB_PATH!);
  try {
    await until(() => ready === 1 && readyNotificationSessions().length === 2);
    db.prepare("INSERT INTO run_events(job_id,chat_id,user_id,event,data,created_at) VALUES ('job','chat','alice','done','{}',?)").run(now);
    const acked = (clientId: string) => Number((db.prepare("SELECT count(*) AS n FROM notification_deliveries WHERE client_id=? AND acknowledged_at IS NOT NULL").get(clientId) as {n:number}).n);
    await until(() => displayed.length === 2 && acked(devices[1].id) === 1);
    assert.equal(acked(devices[0].id), 0);
    store.createNotification("alice", { title: "Follow-up" });
    await until(() => acked(devices[1].id) === 2);
    assert.equal(displayed.length, 3);
    assert.deepEqual(displayed.at(-1), [devices[1].id, "Follow-up"]);
    release();
    await until(() => acked(devices[0].id) === 2);
    await stop();
    // Durable replay after a worker restart must not duplicate records or sends.
    db.prepare("UPDATE notification_observer SET cursor=0").run();
    stop = startNotificationObserver(options);
    await until(() => ready === 2);
    await delay(200);
    assert.equal(displayed.length,4);
    assert.equal(store.getNotificationFeed("alice",0).notifications.length,2);
    // Muted delivery remains muted when processed in the worker.
    store.setNotificationPrefs("alice",{remoteEnabled:false});
    store.createNotification("alice",{title:"muted"});
    await delay(100);
    assert.equal(displayed.length,4);
    lock.exec("BEGIN IMMEDIATE");
    let ticks = 0;
    const heartbeat = setInterval(() => { ticks++; }, 10);
    const began = Date.now();
    await delay(350);
    clearInterval(heartbeat);
    assert.ok(ticks >= 15, `parent timer stalled: ${ticks} ticks`);
    assert.ok(Date.now()-began < 1500, "parent event loop blocked on SQLite");
    const stopBegan = Date.now();
    await stop();
    assert.ok(Date.now()-stopBegan < 1500, "stop must terminate a worker blocked on SQLite");
    lock.exec("ROLLBACK");
    await stop(); // Idempotent cleanup.
    assert.ok(errors.every(message => /locked|busy/i.test(message)), errors.join("\n"));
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

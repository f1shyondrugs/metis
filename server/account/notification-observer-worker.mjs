// Portable source entrypoint, matching chat-page-worker.mjs.
import { parentPort, workerData } from "node:worker_threads";
import {importWorkerModule} from "../runtime/worker-module.mjs";
process.env.CHAT_DB_PATH = workerData.databasePath;
const { initialize, maintain, observeNotificationEvents, createNotificationDispatcher, createObserverHealth, logError } =
  await importWorkerModule("../account/notification-observer-worker.ts");
const interval = workerData.intervalMs;
let stopped = false;
let persist = true;
let lockedTicks = 0;
let timer;
let sequence = 0;
const pending = new Map();
// Persisting blocks for seconds while the database is locked, so entries wait here.
const unsaved = [];
function persistLog(entry) {
  unsaved.push({ ...entry, ts: Date.now() });
  if (unsaved.length > 20) unsaved.shift();
  saveLogs();
}
function saveLogs() {
  while (persist && !health.busy && unsaved.length) {
    const { level, message, context, ts } = unsaved[0];
    if (!logError({ level, source: "worker", message: `[notifications] Observer ${message}`, context, ts })) return;
    unsaved.shift();
  }
}
const health = createObserverHealth(log => {
  // The console copy is immediate, also while the database is locked.
  parentPort.postMessage({ type: "log", log });
  persistLog(log);
}, workerData.health);
const dispatch = createNotificationDispatcher({
  locked: (phase, error) => health.fail(phase, error),
  free: (...phases) => phases.forEach(phase => health.ok(phase)),
});
function request(type, payload, fallback, timeoutMs) {
  if (stopped) return Promise.resolve(fallback);
  const id = ++sequence;
  return new Promise(resolve => {
    const timeout = setTimeout(() => {
      pending.delete(id);
      resolve(fallback);
    }, timeoutMs);
    pending.set(id, { resolve, timeout, fallback });
    parentPort.postMessage({ type, id, ...payload });
  });
}
parentPort.on("message", message => {
  if (message.type === "result") {
    const request = pending.get(message.id);
    if (!request) return;
    pending.delete(message.id);
    clearTimeout(request.timeout);
    request.resolve(message.value);
  } else if (message.type === "stop") {
    stopped = true;
    clearTimeout(timer);
    // Do not delay shutdown by writing the log into a database that is locked.
    persist = !health.busy;
    health.flush(true);
    for (const request of pending.values()) {
      clearTimeout(request.timeout);
      request.resolve(request.fallback);
    }
    pending.clear();
    parentPort.close();
  }
});
function attempt(phase, run) {
  try {
    run();
    health.ok(phase);
  } catch (error) {
    health.fail(phase, error);
  }
}
// Back off with jitter while the database stays locked, at most 5 s.
function nextDelay() {
  lockedTicks = health.busy ? lockedTicks + 1 : 0;
  if (!lockedTicks) return interval;
  const cap = Math.max(interval, Math.min(5000, interval * 16));
  return Math.min(cap, interval * 2 ** Math.min(lockedTicks, 10)) * (0.75 + Math.random() / 2);
}
async function tick() {
  if (stopped) return;
  try {
    attempt("maintenance", maintain);
    attempt("observe", observeNotificationEvents);
    const ready = await request("snapshot", {}, [], 2000);
    if (!stopped) void dispatch(ready, (target, notification, agentFinished) =>
      request("send", { target, notification, agentFinished }, false, 12000))
      .then(() => { if (!stopped) health.ok("delivery"); }, error => { if (!stopped) health.fail("delivery", error); });
    health.ok("tick");
    if (!stopped) {
      health.flush();
      saveLogs();
    }
  } catch (error) {
    health.fail("tick", error);
  } finally {
    if (!stopped) timer = setTimeout(tick, nextDelay());
  }
}
initialize();
if (workerData.previousFailure) persistLog(workerData.previousFailure);
parentPort.postMessage({ type: "ready" });
timer = setTimeout(tick, interval);

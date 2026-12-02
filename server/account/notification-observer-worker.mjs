// Portable source entrypoint, matching chat-page-worker.mjs.
import { parentPort, workerData } from "node:worker_threads";
import {importWorkerModule} from "../runtime/worker-module.mjs";
process.env.CHAT_DB_PATH = workerData.databasePath;
const { initialize, maintain, observeNotificationEvents, createNotificationDispatcher } =
  await importWorkerModule("../account/notification-observer-worker.ts");
let stopped = false;
let timer;
let sequence = 0;
const pending = new Map();
const dispatch = createNotificationDispatcher();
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
    for (const request of pending.values()) {
      clearTimeout(request.timeout);
      request.resolve(request.fallback);
    }
    pending.clear();
    parentPort.close();
  }
});
function warn(error) {
  if (!stopped) parentPort.postMessage({ type: "warning", error: String(error?.message || error) });
}
async function tick() {
  if (stopped) return;
  try {
    maintain();
    observeNotificationEvents();
    const ready = await request("snapshot", {}, [], 2000);
    if (!stopped) void dispatch(ready, (target, notification, agentFinished) =>
      request("send", { target, notification, agentFinished }, false, 12000)).catch(warn);
  } catch (error) {
    warn(error);
  } finally {
    if (!stopped) timer = setTimeout(tick, workerData.intervalMs);
  }
}
initialize();
parentPort.postMessage({ type: "ready" });
timer = setTimeout(tick, workerData.intervalMs);

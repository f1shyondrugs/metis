import { Worker } from "node:worker_threads";
import { config } from "../runtime/config";
import { notificationDatabase } from "./notification-store";
import { readyNotificationSessions, sendQueuedNotification } from "./notification-remote";
import type { ObserverHealthOptions, ObserverLog } from "./notification-observer-health";

type Options = {
  intervalMs?: number;
  restartMs?: number;
  stopTimeoutMs?: number;
  health?: ObserverHealthOptions;
  onReady?: () => void;
  onLog?: (log: ObserverLog) => void;
};

/** SQLite polling stays in the worker; authenticated sockets stay in the parent. */
export function startNotificationObserver(options: Options = {}) {
  // Establish the first-install cursor before accepting requests or new events.
  notificationDatabase();
  let worker: Worker | undefined;
  let restart: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  let inFlight = 0;
  let stopping: Promise<void> | undefined;
  const report = options.onLog ?? (({ level, message, context }: ObserverLog) =>
    console[level](`[notifications] Observer ${message}`, JSON.stringify(context)));
  // A crashed worker cannot write its own log; its successor persists this entry.
  let previousFailure: ObserverLog | undefined;
  let crashCause: string | undefined;
  function launch() {
    if (stopped) return;
    const current = new Worker(new URL("./notification-observer-worker.mjs", import.meta.url), {
      workerData: { databasePath: config.databasePath, intervalMs: options.intervalMs ?? 1000, health: options.health, previousFailure },
      execArgv: [],
    });
    worker = current;
    current.unref();
    current.on("message", message => {
      // Also reported while stopping: the worker flushes its summary then.
      if (message.type === "log") return report(message.log);
      if (stopped || worker !== current) return;
      if (message.type === "ready") options.onReady?.();
      else if (message.type === "snapshot") {
        current.postMessage({ type: "result", id: message.id, value: readyNotificationSessions() });
      } else if (message.type === "send") {
        if (inFlight >= 32) {
          current.postMessage({ type: "result", id: message.id, value: null });
          return;
        }
        inFlight++;
        void sendQueuedNotification(message.target, message.notification, message.agentFinished)
          .catch(() => null).then(value => {
            inFlight--;
            if (!stopped && worker === current)
              current.postMessage({ type: "result", id: message.id, value });
          });
      }
    });
    current.on("error", error => {
      crashCause = error.message;
      report({ level: "error", message: `failed: ${error.message}`, context: { cause: error.message, at: new Date().toISOString() } });
    });
    current.on("exit", code => {
      if (worker === current) worker = undefined;
      if (!stopped) {
        previousFailure = {
          level: "error",
          message: `failed: worker exited (${code}); restarting`,
          context: { exitCode: code, cause: crashCause, at: new Date().toISOString() },
        };
        report(previousFailure);
        restart = setTimeout(launch, options.restartMs ?? 1000);
        restart.unref();
      }
    });
  }
  launch();
  return function stop(): Promise<void> {
    if (stopping) return stopping;
    stopped = true;
    clearTimeout(restart);
    const current = worker;
    if (!current) return stopping = Promise.resolve();
    current.ref();
    stopping = new Promise(resolve => {
      const deadline = setTimeout(() => { void current.terminate(); }, options.stopTimeoutMs ?? 1500);
      deadline.unref();
      current.once("exit", () => { clearTimeout(deadline); resolve(); });
      current.postMessage({ type: "stop" });
    });
    return stopping;
  };
}

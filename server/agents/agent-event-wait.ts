import type { EventEmitter } from "node:events";
import { matchesBrowserLiveEvent } from "@/server/workspaces/browser-live-filter";
import type { BrowserEventPayload } from "@/server/workspaces/server-browser";
import { getJob } from "@/server/db/db-jobs";

type WaitTarget = {
  event: "subagent.terminal" | "browser.download.completed";
  targetId: string;
  timeoutMs: number;
};

export function parseAgentEventWait(body: Record<string, unknown>): WaitTarget | null {
  const { event, targetId, timeoutMs = 10_000 } = body;
  if (Object.keys(body).some(key => !["action", "event", "targetId", "timeoutMs"].includes(key))
    || (event !== "subagent.terminal" && event !== "browser.download.completed")
    || typeof targetId !== "string" || !/^[\w-]{1,128}$/.test(targetId)
    || typeof timeoutMs !== "number" || !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30_000) {
    return null;
  }
  return { event, targetId, timeoutMs };
}

const TERMINAL = new Set(["completed", "error", "cancelled", "interrupted"]);
const RECHECK_MS = 250;

export function waitForAgentEvent(options: WaitTarget & {
  ownerId: string;
  chatId: string;
  jobId: string;
  isActive: () => boolean;
  signal: AbortSignal;
  browserEvents?: EventEmitter;
}) {
  const { event, targetId, timeoutMs, ownerId, chatId, jobId, signal, isActive, browserEvents } = options;
  const deadline = performance.now() + timeoutMs;
  return new Promise<{ outcome: "matched" | "timed_out" | "cancelled" | "not_found"; event: WaitTarget["event"]; targetId: string; status?: string }>((resolve, reject) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let done = false;

    function cleanup() {
      done = true;
      clearTimeout(timer);
      browserEvents?.removeListener("browser-event", onBrowserEvent);
      signal.removeEventListener("abort", cancel);
    }
    function finish(outcome: "matched" | "timed_out" | "cancelled" | "not_found", status?: string) {
      if (done) return;
      cleanup();
      resolve({ outcome, event, targetId, ...(status ? { status } : {}) });
    }
    function cancel() { finish("cancelled"); }
    function checkActive() {
      if (done) return false;
      if (signal.aborted || !isActive()) { cancel(); return false; }
      return true;
    }
    function onBrowserEvent(observed: BrowserEventPayload) {
      if (observed.type !== "action" || observed.action !== "download"
        || !matchesBrowserLiveEvent(observed, ownerId, chatId, targetId)) return;
      try {
        if (!checkActive()) return;
        if (performance.now() >= deadline) finish("timed_out");
        else finish("matched");
      } catch (error) {
        cleanup();
        reject(error);
      }
    }
    function check(initial = false) {
      try {
        if (!checkActive()) return;
        if (!initial && performance.now() >= deadline) return finish("timed_out");
        if (event === "subagent.terminal") {
          const child = getJob(targetId);
          // Do not disclose whether an out-of-scope job exists.
          if (!child || child.userId !== ownerId || child.parentJobId !== jobId || child.parentChatId !== chatId || child.incognito) {
            return finish("not_found");
          }
          if (TERMINAL.has(child.status)) return finish("matched", child.status);
        }
        const remaining = deadline - performance.now();
        if (remaining <= 0) return finish("timed_out");
        timer = setTimeout(check, Math.min(RECHECK_MS, remaining));
      } catch (error) {
        cleanup();
        reject(error);
      }
    }

    signal.addEventListener("abort", cancel, { once: true });
    browserEvents?.on("browser-event", onBrowserEvent);
    check(true);
  });
}

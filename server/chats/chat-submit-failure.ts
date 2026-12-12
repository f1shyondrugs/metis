import { randomUUID } from "node:crypto";
import { redactSensitiveData } from "@/server/agents/agent-trace";
import { sanitizeDiagnostic } from "@/server/providers/claude-code/diagnostic-text";
import { logError, type ErrorLogEntry } from "@/server/runtime/error-logs";

export const BUSY_MESSAGE = "Message submission is busy. Retry shortly.";
const DEFERRED_LIMIT = 20;
const deferred: ErrorLogEntry[] = [];
let dropped = 0;

/** The submission worker's bounded queue is full. The only retryable "busy" case. */
export class ChatWorkerBusyError extends Error {
  readonly code = "CHAT_SUBMIT_QUEUE_FULL";
  constructor() {
    super("Chat history preparation is busy. Retry shortly.");
    this.name = "ChatWorkerBusyError";
  }
}

/** Submitted text must not reach logs, even when an exception quotes it. */
function safeMessage(error: unknown, body: unknown): string {
  // JSON parser messages quote the input they failed on.
  if (error instanceof SyntaxError || (error as Error)?.name === "SyntaxError") return "[omitted: parser message quotes input]";
  let text = error instanceof Error ? error.message : String(error);
  const submitted: string[] = [];
  const collect = (value: unknown, depth: number) => {
    if (typeof value === "string") { if (value.trim().length >= 8) submitted.push(value, value.trim()); }
    else if (value && typeof value === "object" && depth < 4) Object.values(value).slice(0, 50).forEach((item) => collect(item, depth + 1));
  };
  collect(body, 0);
  for (const value of submitted.sort((a, b) => b.length - a.length)) text = text.split(value).join("[input]");
  return sanitizeDiagnostic(redactSensitiveData(text), 200);
}

function write(entry: ErrorLogEntry) {
  logError(entry);
}

/** Called once the worker has answered, so the database is unlikely to be locked. */
export function flushSubmitFailures() {
  if (!deferred.length) return;
  for (const entry of deferred.splice(0)) write(entry);
  if (dropped) write({ level: "warn", source: "api", message: `${dropped} chat submission failures were only logged to the console`, context: { route: "/api/chat" } });
  dropped = 0;
}

export function reportSubmitFailure(
  error: unknown,
  input: { stage: "request" | "submit"; chatId?: string; userId?: string; body?: unknown },
) {
  const busy = error instanceof ChatWorkerBusyError;
  const rawCode = (error as { code?: unknown } | null)?.code;
  const errorClass = error instanceof Error ? error.name || "Error" : typeof error;
  const code = typeof rawCode === "string" && /^[A-Z][A-Z0-9_]{2,60}$/.test(rawCode) ? rawCode : "CHAT_SUBMIT_FAILED";
  const correlationId = randomUUID();
  const message = safeMessage(error, input.body);
  const stack = error instanceof Error
    ? error.stack?.split("\n").filter((line) => /^\s+at /.test(line)).slice(0, 12).join("\n")
    : undefined;
  const entry: ErrorLogEntry = {
    ts: Date.now(),
    level: busy ? "warn" : "error",
    source: "api",
    chatId: input.chatId?.slice(0, 120),
    userId: input.userId,
    message: `Could not send message [${code}] ${errorClass}: ${message}`,
    stack,
    context: { route: "/api/chat", stage: input.stage, code, errorClass, correlationId },
  };
  console[busy ? "warn" : "error"](JSON.stringify({ ts: new Date(entry.ts!).toISOString(), event: "chat.submit.failed", chatId: entry.chatId, stage: input.stage, code, errorClass, correlationId, message }));
  // A synchronous write under a database lock would stall the HTTP thread for many seconds.
  if (input.stage === "request" && (busy || /database (table )?is (locked|busy)/i.test(message))) {
    if (deferred.length < DEFERRED_LIMIT) deferred.push(entry);
    else dropped++;
  } else write(entry);
  return { busy, code, correlationId };
}

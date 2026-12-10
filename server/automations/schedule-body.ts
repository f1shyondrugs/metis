import type { AutomationSchedule } from "@/server/automations/automations";

/** Optional schedule in a PATCH/MCP body: undefined when the key is absent. */
export function scheduleFromBody(body: Record<string, unknown>): AutomationSchedule | undefined {
  if (!("schedule" in body)) return undefined;
  const schedule = body.schedule;
  if (!schedule || typeof schedule !== "object") throw new Error("Invalid schedule.");
  const value = schedule as Record<string, unknown>;
  if (value.kind === "once" && typeof value.at === "string") return { kind: "once", at: value.at };
  if (value.kind === "interval") return { kind: "interval", everyMinutes: Number(value.everyMinutes) };
  if (value.kind === "days") return { kind: "days", everyDays: Number(value.everyDays) };
  if (value.kind === "monthly") return { kind: "monthly", dayOfMonth: Number(value.dayOfMonth) };
  throw new Error("Unsupported schedule.");
}

/** Required schedule for creation (POST /api/automations); keeps its distinct error messages. */
export function requiredScheduleFromBody(body: Record<string, unknown>): AutomationSchedule {
  const schedule = body.schedule;
  if (!schedule || typeof schedule !== "object") throw new Error("A schedule is required.");
  const value = schedule as Record<string, unknown>;
  if (value.kind === "once") {
    if (typeof value.at !== "string") throw new Error("A one-time schedule needs an ISO timestamp.");
    return { kind: "once", at: value.at };
  }
  if (value.kind === "interval") return { kind: "interval", everyMinutes: Number(value.everyMinutes) };
  if (value.kind === "days") return { kind: "days", everyDays: Number(value.everyDays) };
  if (value.kind === "monthly") return { kind: "monthly", dayOfMonth: Number(value.dayOfMonth) };
  throw new Error("Unsupported schedule kind.");
}

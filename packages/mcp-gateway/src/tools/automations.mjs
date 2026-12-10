// Automation tools: create, list, update, run, pause, resume and delete automations.
// Handlers receive (args, ctx); ctx carries the dispatcher state resolved before the handler lookup.
import { internalLeaseHeaders, INTERNAL_AUTOMATION_URL } from "../dispatch/runtime-config.mjs";
import { readInternalJson } from "../dispatch/execution-context.mjs";
import { asText } from "../dispatch/result-helpers.mjs";

async function handle_create_automation(args, ctx) {
  const { name, context } = ctx;
  const action = name === "create_automation"
    ? "create"
    : name === "list_automations"
      ? "list"
      : name === "update_automation"
        ? "update"
        : name.replace("_automation", "");
  const response = await fetch(INTERNAL_AUTOMATION_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${String(process.env.MCP_BEARER_TOKEN || "").trim()}`,
      "X-AI-Chat-Id": String(context.chatId || ""),
      "X-AI-Chat-User-Id": String(context.userId || ""),
      "X-AI-Chat-Job-Id": String(context.jobId || ""),
      ...internalLeaseHeaders(context),
    },
    body: JSON.stringify({ ...args, action }),
    signal: AbortSignal.timeout(30_000),
  });
  return asText(await readInternalJson(response, "Automation"));
}

export const automationsHandlers = {
  create_automation: handle_create_automation,
  list_automations: handle_create_automation,
  update_automation: handle_create_automation,
  run_automation: handle_create_automation,
  pause_automation: handle_create_automation,
  resume_automation: handle_create_automation,
  delete_automation: handle_create_automation,
};

// Workspace tools: checklists, plans and canvases of the current chat.
// Handlers receive (args, ctx); ctx carries the dispatcher state resolved before the handler lookup.
import { internalLeaseHeaders, INTERNAL_WORKSPACE_URL } from "../dispatch/runtime-config.mjs";
import { writeWorkspace, readInternalJson } from "../dispatch/execution-context.mjs";
import { asText } from "../dispatch/result-helpers.mjs";

async function handle_write_todos(args, ctx) {
  const todos = Array.isArray(args.todos) ? args.todos.slice(0, 40).map((item, index) => {
    const entry = item && typeof item === "object" ? item : { content: String(item || "") };
    const content = String(entry.content || "").trim().slice(0, 300);
    if (!content) return null;
    const status = ["pending", "in_progress", "completed"].includes(String(entry.status || ""))
      ? String(entry.status)
      : "pending";
    return {
      id: String(entry.id || `todo-${index + 1}`).slice(0, 80),
      content,
      status,
    };
  }).filter(Boolean) : [];
  if (!todos.length) throw new Error("write_todos requires at least one todo with content");
  return asText({ todos });
}

async function handle_list_workspaces(args, ctx) {
  const { name, context } = ctx;
  const chatId = String(context.chatId || "").trim();
  const jobId = String(context.jobId || "").trim();
  if (!chatId || !jobId) throw new Error(`${name} requires a chat session context`);
  const type = name === "delete_plan" ? "plan" : name === "delete_canvas" ? "canvas" : args.type;
  const action = name === "list_workspaces" ? "list" : "delete";
  const response = await fetch(INTERNAL_WORKSPACE_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${String(process.env.MCP_BEARER_TOKEN || "").trim()}`,
      "X-AI-Chat-Id": chatId,
      "X-AI-Chat-User-Id": String(context.userId || ""),
      "X-AI-Chat-Job-Id": jobId,
      ...internalLeaseHeaders(context),
      "X-AI-Chat-Incognito": context.incognito ? "1" : "0",
    },
    body: JSON.stringify({ action, type, ...(action === "delete" ? { id: String(args.id || "") } : {}) }),
    signal: AbortSignal.timeout(30_000),
  });
  return asText(await readInternalJson(response, "Workspace"));
}

async function handle_create_plan(args, ctx) {
  const { name, context } = ctx;
  const type = name.endsWith("plan") ? "plan" : "canvas";
  const title = String(args.title || (type === "plan" ? "Plan" : "Canvas")).trim().slice(0, 200);
  const content = typeof args.content === "string" ? args.content : "";
  const chatId = String(context.chatId || "").trim();
  const jobId = String(context.jobId || "").trim();
  if (!chatId || !jobId) throw new Error(`${name} requires a chat session context`);
  return asText(await writeWorkspace({
    type,
    title,
    content,
    idempotencyKey: String(args.idempotencyKey || `${jobId}:${name}:${title}`).slice(0, 200),
    ...(name.startsWith("edit_") ? { action: "edit", id: String(args.id || "") } : {}),
  }, context));
}

export const workspacesHandlers = {
  write_todos: handle_write_todos,
  list_workspaces: handle_list_workspaces,
  delete_plan: handle_list_workspaces,
  delete_canvas: handle_list_workspaces,
  create_plan: handle_create_plan,
  create_canvas: handle_create_plan,
  edit_plan: handle_create_plan,
  edit_canvas: handle_create_plan,
};

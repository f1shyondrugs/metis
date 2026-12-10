// Project rules, chat metadata and chat-to-project tools.
// Handlers receive (args, ctx); ctx carries the dispatcher state resolved before the handler lookup.
import { internalLeaseHeaders, INTERNAL_CHAT_URL } from "../dispatch/runtime-config.mjs";
import { readInternalJson } from "../dispatch/execution-context.mjs";
import { asText } from "../dispatch/result-helpers.mjs";

async function handle_list_project_rules(args, ctx) {
  const { name, context } = ctx;
  if (!context.chatId || !context.jobId || !context.userId) {
    throw new Error("Project rules require an account-bound active chat run.");
  }
  const response = await fetch(INTERNAL_CHAT_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${String(process.env.MCP_BEARER_TOKEN || "").trim()}`,
      "X-AI-Chat-Id": context.chatId,
      "X-AI-Chat-User-Id": context.userId,
      "X-AI-Chat-Job-Id": context.jobId,
      ...internalLeaseHeaders(context),
    },
    body: JSON.stringify({ ...args, action: name === "save_project_rule" ? "save-project-rule" : "list-project-rules" }),
    signal: AbortSignal.timeout(30_000),
  });
  return asText(await readInternalJson(response, "Project rules"));
}

async function handle_update_chat_title(args, ctx) {
  const { name, context } = ctx;
  const chatId = String(context.chatId || "").trim();
  const jobId = String(context.jobId || "").trim();
  if (!chatId || !jobId) throw new Error(`${name} requires a chat session context`);
  if (name === "update_chat_title") {
    const title = String(args.title || "").trim().slice(0, 80);
    if (!title) throw new Error("title is required");
    const answer = await fetch(INTERNAL_CHAT_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${String(process.env.MCP_BEARER_TOKEN || "").trim()}`,
        "X-AI-Chat-Id": chatId,
        "X-AI-Chat-User-Id": String(context.userId || ""),
        "X-AI-Chat-Job-Id": jobId,
        ...internalLeaseHeaders(context),
      },
      body: JSON.stringify({ action: "title", title }),
      signal: AbortSignal.timeout(30_000),
    });
    const body = await answer.text();
    if (!answer.ok) throw new Error(`Chat title update failed (HTTP ${answer.status}): ${body.slice(0, 500)}`);
    try { return asText(JSON.parse(body)); } catch { return asText({ result: body }); }
  }
  const response = await fetch(INTERNAL_CHAT_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${String(process.env.MCP_BEARER_TOKEN || "").trim()}`,
      "X-AI-Chat-Id": chatId,
      "X-AI-Chat-User-Id": String(context.userId || ""),
      "X-AI-Chat-Job-Id": jobId,
      "X-AI-Chat-Incognito": context.incognito ? "1" : "0",
      ...internalLeaseHeaders(context),
    },
    body: JSON.stringify({
      ...args,
      action: name === "search_chats" ? "search" : name === "list_chat_titles" ? "list-titles" : name === "list_projects" ? "projects" : name === "move_chat_to_project" ? "move-project" : "update",
    }),
    signal: AbortSignal.timeout(30_000),
  });
  const body = await response.text();
  if (!response.ok) throw new Error(`Chat metadata endpoint failed (HTTP ${response.status}): ${body.slice(0, 500)}`);
  return asText(JSON.parse(body));
}

export const projectChatsHandlers = {
  list_project_rules: handle_list_project_rules,
  save_project_rule: handle_list_project_rules,
  update_chat_title: handle_update_chat_title,
  update_chat_keywords: handle_update_chat_title,
  search_chats: handle_update_chat_title,
  list_chat_titles: handle_update_chat_title,
  list_projects: handle_update_chat_title,
  move_chat_to_project: handle_update_chat_title,
};

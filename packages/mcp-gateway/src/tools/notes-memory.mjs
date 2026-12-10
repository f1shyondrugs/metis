// Notes, context hub and durable memory tools.
// Handlers receive (args, ctx); ctx carries the dispatcher state resolved before the handler lookup.
import { localServiceUrl } from "../../../../shared/contracts/local-service-ports.mjs";
import { internalLeaseHeaders, INTERNAL_NOTES_URL, INTERNAL_MEMORY_URL } from "../dispatch/runtime-config.mjs";
import { asText } from "../dispatch/result-helpers.mjs";
import { contextHubUnreachable, noteBrainGlobalFallback } from "../dispatch/context-hub-fallback.mjs";

async function handle_list_notes(args, ctx) {
  const { name, context } = ctx;
  const chatId = String(context.chatId || "").trim();
  const jobId = String(context.jobId || "").trim();
  if (!chatId || !jobId) throw new Error(`${name} requires a chat session context`);
  const action = name === "list_notes"
    ? "list"
    : name === "search_notes"
      ? "search"
      : name === "create_note"
        ? "create"
        : "update";
  const response = await fetch(INTERNAL_NOTES_URL, {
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
    body: JSON.stringify({ ...args, action }),
    signal: AbortSignal.timeout(30_000),
  });
  const body = await response.text();
  if (!response.ok) throw new Error(`Notes endpoint failed (HTTP ${response.status}): ${body.slice(0, 500)}`);
  return asText(JSON.parse(body));
}

async function handle_context_search(args, ctx) {
  const { name, context } = ctx;
  if (name === "context_remember" && context.incognito) {
    throw new Error("context_remember is unavailable in Incognito.");
  }
  // Personal context is global memory too. Check the live project policy
  // through the same leased endpoint before reading or writing the hub.
  const policyResponse = await fetch(INTERNAL_MEMORY_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${process.env.MCP_BEARER_TOKEN || ""}`,
      "X-AI-Chat-Id": String(context.chatId || ""),
      "X-AI-Chat-User-Id": String(context.userId || ""),
      "X-AI-Chat-Job-Id": String(context.jobId || ""),
      ...internalLeaseHeaders(context),
      "X-AI-Chat-Incognito": context.incognito ? "1" : "0",
    },
    body: JSON.stringify({ action: "access", scope: "global" }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!policyResponse.ok) {
    throw new Error(`Global memory access denied (HTTP ${policyResponse.status}): ${(await policyResponse.text()).slice(0, 300)}`);
  }
  const hubBase = localServiceUrl("context").replace(/\/+$/, "");
  const hubPath = name === "context_search" ? "/v1/context" : name === "context_profile" ? "/v1/profile" : "/v1/facts";
  const payload = name === "context_search"
    ? {
        query: String(args.query || ""),
        project_name: typeof args.project_name === "string" ? args.project_name : "",
        max_chars: Number.isFinite(args.max_chars) ? Math.min(Math.max(Number(args.max_chars), 500), 12000) : 4000,
      }
    : name === "context_profile"
      ? undefined
      : {
          id: String(args.fact_id || ""),
          text: String(args.text || ""),
          category: typeof args.category === "string" && args.category ? args.category : "general",
          scope: typeof args.scope === "string" && args.scope ? args.scope : "global",
          tags: Array.isArray(args.tags) ? args.tags.map((tag) => String(tag)) : [],
          priority: Number.isFinite(args.priority) ? Number(args.priority) : 60,
          source: "metis",
        };
  if (!hubPath) throw new Error("Unknown context hub tool");
  if (name === "context_search" && !payload.query) throw new Error("query is required");
  if (name === "context_remember" && (!payload.id || !payload.text)) throw new Error("fact_id and text are required");
  let response;
  try {
    response = await fetch(hubBase + hubPath, {
      method: payload ? "POST" : "GET",
      headers: { "Content-Type": "application/json" },
      body: payload ? JSON.stringify(payload) : undefined,
      signal: AbortSignal.timeout(30_000),
    });
  } catch (error) {
    // The context hub is an optional external service. Without it, the
    // owner's global Note Brain is the account-wide memory: answer from
    // it through the same leased, policy-checked memory endpoint.
    if (!contextHubUnreachable(error)) throw error;
    return noteBrainGlobalFallback(name, args, payload, context);
  }
  const body = await response.text();
  if (!response.ok) throw new Error(`Context hub failed (HTTP ${response.status}): ${body.slice(0, 300)}`);
  return asText((() => { try { return JSON.parse(body); } catch { return { raw: body.slice(0, 2000) }; } })());
}

async function handle_list_memories(args, ctx) {
  const { name, context } = ctx;
  const chatId = String(context.chatId || "").trim();
  const jobId = String(context.jobId || "").trim();
  if (!chatId || !jobId) throw new Error(`${name} requires a chat session context`);
  const action = name === "list_memories" ? "list" : name === "add_memory" ? "add" : name === "edit_memory" ? "edit" : "delete";
  const response = await fetch(INTERNAL_MEMORY_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${String(process.env.MCP_BEARER_TOKEN || "").trim()}`,
      "X-AI-Chat-Id": chatId,
      "X-AI-Chat-User-Id": String(context.userId || ""),
      "X-AI-Chat-Job-Id": jobId,
      ...internalLeaseHeaders(context),
    },
    body: JSON.stringify({ ...args, action }),
    signal: AbortSignal.timeout(30_000),
  });
  const body = await response.text();
  if (!response.ok) throw new Error(`Memory endpoint failed (HTTP ${response.status}): ${body.slice(0, 500)}`);
  const result = JSON.parse(body);
  const output = asText(result);
  return result.status === "review_required" ? { ...output, isError: true } : output;
}

export const notesMemoryHandlers = {
  list_notes: handle_list_notes,
  search_notes: handle_list_notes,
  create_note: handle_list_notes,
  update_note: handle_list_notes,
  context_search: handle_context_search,
  context_profile: handle_context_search,
  context_remember: handle_context_search,
  list_memories: handle_list_memories,
  add_memory: handle_list_memories,
  edit_memory: handle_list_memories,
  delete_memory: handle_list_memories,
};

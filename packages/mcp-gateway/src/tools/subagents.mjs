// Sub-chat, subagent, project handoff and goal/wait tools.
// Handlers receive (args, ctx); ctx carries the dispatcher state resolved before the handler lookup.
import { normalizeAgentRuntimeMs } from "../../../../shared/contracts/agent-runtime-policy.mjs";
import { APP_NAME, internalLeaseHeaders, agentRuntimeDispatcher, INTERNAL_SUBAGENT_URL, requestSignal, readableErrorBody, INTERNAL_PROJECT_HANDOFF_URL, INTERNAL_AGENT_STATE_URL } from "../dispatch/runtime-config.mjs";
import { assertModePolicy } from "../policy/capability-policy.mjs";
import { asText } from "../dispatch/result-helpers.mjs";

async function handle_delegate_subagent(args, ctx) {
  const { name, context } = ctx;
  if (name === "subchat_send" || name === "subchat_configure") assertModePolicy("delegate_subagent", context);
  const chatId = String(context.chatId || "").trim();
  const jobId = String(context.jobId || "").trim();
  if (!chatId || !jobId) throw new Error(`${name} requires a ${APP_NAME} session context`);
  const token = String(process.env.MCP_BEARER_TOKEN || "").trim();
  const timeoutMs = args.timeoutMs == null ? undefined : normalizeAgentRuntimeMs(args.timeoutMs);
  const response = await fetch(INTERNAL_SUBAGENT_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      "X-AI-Chat-Id": chatId,
      "X-AI-Chat-User-Id": String(context.userId || ""),
      "X-AI-Chat-Job-Id": jobId,
      ...internalLeaseHeaders(context),
    },
    body: JSON.stringify({
      ...(name === "subchat_search"
        ? { action: "search", query: args.query, chatId: args.chatId, before: args.before, offset: args.offset }
        : name === "subchat_configure" ? { action:"configure", chatId:args.chatId, modelId:args.modelId, modelOptions:args.modelOptions }
        : name === "subchat_send"
          ? { action: "send", modelId:args.modelId, modelOptions:args.modelOptions, chatId: args.chatId, requestId: args.requestId, prompt: args.prompt, wait: args.wait, timeoutMs }
          : { title: args.title, prompt: args.prompt, modelId: args.modelId, modelOptions:args.modelOptions, modeId: args.modeId, wait: args.wait, timeoutMs }),
    }),
    dispatcher: agentRuntimeDispatcher,
    signal: name === "subchat_search" || name === "subchat_configure" || args.wait === false ? requestSignal(context.signal, 30_000) : context.signal,
  });
  const responseBody = await response.text();
  if (!response.ok) throw new Error(`${APP_NAME} subagent endpoint failed (HTTP ${response.status}): ${readableErrorBody(responseBody, 1000)}`);
  try { return asText(JSON.parse(responseBody)); }
  catch { return asText(responseBody); }
}

async function handle_project_handoff(args, ctx) {
  const { context } = ctx;
  const chatId = String(context.chatId || "").trim();
  const jobId = String(context.jobId || "").trim();
  if (!chatId || !jobId) throw new Error("project_handoff requires a Metis session context");
  const response = await fetch(INTERNAL_PROJECT_HANDOFF_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${String(process.env.MCP_BEARER_TOKEN || "").trim()}`,
      "X-AI-Chat-Id": chatId,
      "X-AI-Chat-User-Id": String(context.userId || ""),
      "X-AI-Chat-Job-Id": jobId,
      ...internalLeaseHeaders(context),
    },
    body: JSON.stringify(args),
    dispatcher: agentRuntimeDispatcher,
    signal: args.wait === false || ![undefined, "delegate", "retry"].includes(args.action) ? requestSignal(context.signal, 30_000) : context.signal,
  });
  const responseBody = await response.text();
  if (!response.ok) throw new Error(`Project handoff failed (HTTP ${response.status}): ${responseBody.slice(0, 1000)}`);
  try { return asText(JSON.parse(responseBody)); } catch { return asText(responseBody); }
}

async function handle_wait(args, ctx) {
  const { name, options, context } = ctx;
  const chatId = String(context.chatId || "").trim();
  const jobId = String(context.jobId || "").trim();
  if (!chatId || !jobId) throw new Error(`${name} requires a ${APP_NAME} session context`);
  const token = String(process.env.MCP_BEARER_TOKEN || "").trim();
  const headers = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${token}`,
    "X-AI-Chat-Id": chatId,
    "X-AI-Chat-User-Id": String(context.userId || ""),
    "X-AI-Chat-Job-Id": jobId,
    ...internalLeaseHeaders(context),
  };
  const body = name === "complete_goal"
    ? { action: "complete_goal", token: args.token, verification: args.verification }
    : name === "wait_for"
    ? { ...args, action: "wait_for" }
    : name === "wait"
    ? {
        action: "wait",
        duration: args.duration,
        durationMs: args.durationMs,
        reason: args.reason,
      }
    : {
        action: name === "subagent_cancel" ? "cancel" : "status",
        agentId: args.agentId,
        waitMs: args.waitMs,
        afterEventId: args.afterEventId,
      };
  const response = await fetch(INTERNAL_AGENT_STATE_URL, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    // A status long-poll may legitimately take its full waitMs (up to 5 min):
    // allow that plus headroom, and no undici header timeout on the way.
    dispatcher: agentRuntimeDispatcher,
    signal: name === "complete_goal" || name === "wait_for"
      ? requestSignal(options.signal, 35_000)
      : AbortSignal.timeout(name === "wait" ? 16 * 60 * 1000 : Math.min(Math.max(Number(args.waitMs) || 0, 0), 300_000) + 60_000),
  });
  const responseBody = await response.text();
  if (!response.ok) throw new Error(`${APP_NAME} agent state endpoint failed (HTTP ${response.status}): ${readableErrorBody(responseBody)}`);
  try { return asText(JSON.parse(responseBody)); }
  catch { return asText(responseBody); }
}

export const subagentsHandlers = {
  delegate_subagent: handle_delegate_subagent,
  subchat_search: handle_delegate_subagent,
  subchat_send: handle_delegate_subagent,
  subchat_configure: handle_delegate_subagent,
  project_handoff: handle_project_handoff,
  wait: handle_wait,
  wait_for: handle_wait,
  subagent_status: handle_wait,
  subagent_cancel: handle_wait,
  complete_goal: handle_wait,
};

// Notifications, protected credential/console input, ask_user and mode-change tools.
// Handlers receive (args, ctx); ctx carries the dispatcher state resolved before the handler lookup.
import { RUNTIME_MODES } from "../policy/runtime-permissions.mjs";
import { assertOrdinaryQuestionSafe } from "../policy/credential-question-policy.mjs";
import { APP_NAME, internalLeaseHeaders, INTERNAL_URL, agentRuntimeDispatcher } from "../dispatch/runtime-config.mjs";
import { asText } from "../dispatch/result-helpers.mjs";
import { childResultText } from "../registry/child-registry.mjs";

async function handle_notify(args, ctx) {
  const { options, context } = ctx;
  const chatId = String(context.chatId || "").trim();
  const jobId = String(context.jobId || "").trim();
  if (!chatId || !jobId || !context.userId) throw new Error("notify requires an owner/run/chat context");
  const response = await fetch(INTERNAL_URL.replace("/api/internal/mcp-question", "/api/internal/mcp-notifications"), {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${String(process.env.MCP_BEARER_TOKEN || "").trim()}`,
      "X-AI-Chat-Id": chatId, "X-AI-Chat-User-Id": String(context.userId), "X-AI-Chat-Job-Id": jobId, ...internalLeaseHeaders(context) },
    body: JSON.stringify(args), signal: options.signal,
  });
  if (!response.ok) throw new Error(`Notification endpoint failed (HTTP ${response.status})`);
  return asText(await response.json());
}

async function handle_credential_vault_list(args, ctx) {
  const { options, context } = ctx;
  if(Object.keys(args).length)throw Error("Credential vault listing takes no arguments");
  if(!context.chatId||!context.jobId||!context.userId)throw Error("Credential vault listing requires an owner/run/chat context");
  const response=await fetch(INTERNAL_URL.replace("/api/internal/mcp-question","/api/internal/mcp-credentials"),{method:"POST",headers:{"Content-Type":"application/json",Authorization:`Bearer ${String(process.env.MCP_BEARER_TOKEN||"").trim()}`,"X-AI-Chat-Id":String(context.chatId),"X-AI-Chat-User-Id":String(context.userId),"X-AI-Chat-Job-Id":String(context.jobId),...internalLeaseHeaders(context)},body:"{}",signal:options.signal,dispatcher:agentRuntimeDispatcher});
  if(!response.ok)throw Error("Credential vault listing unavailable");
  return asText(await response.json());
}

async function handle_console_command(args, ctx) {
  const { name, options, context } = ctx;
  const operation=name==="console_command"?"console_input":name;
  const response=await fetch(INTERNAL_URL.replace("/api/internal/mcp-question","/api/internal/mcp-console"),{method:"POST",headers:{"Content-Type":"application/json",Authorization:`Bearer ${String(process.env.MCP_BEARER_TOKEN||"").trim()}`,"X-AI-Chat-Id":String(context.chatId||""),"X-AI-Chat-User-Id":String(context.userId||""),"X-AI-Chat-Job-Id":String(context.jobId||""),...internalLeaseHeaders(context)},body:JSON.stringify({operation,...(name==="console_command"?{command:args.command}:{}),...(name==="console_read"?{waitMs:args.wait_ms}:{})}),signal:options.signal,dispatcher:agentRuntimeDispatcher});
  if(!response.ok)throw Error("Secure console operation denied");return asText(await response.json());
}

async function handle_ask_user(args, ctx) {
  const { name, options, context } = ctx;
  if (name === "ask_user") assertOrdinaryQuestionSafe(args);
  if (name === "request_runtime_mode_change" && (!RUNTIME_MODES.includes(args.runtimeMode) || Object.keys(args).some(key => !["runtimeMode", "reason"].includes(key)) || (args.reason !== undefined && (typeof args.reason !== "string" || args.reason.length > 1000)))) throw new Error("Invalid runtime permission request");
  const chatId = String(context.chatId || "").trim();
  const jobId = String(context.jobId || "").trim();
  if (!chatId || !jobId) throw new Error(`ask_user requires a ${APP_NAME} session context`);
  const baseUrl = INTERNAL_URL;
  const token = String(process.env.MCP_BEARER_TOKEN || "").trim();
  const response = await fetch(baseUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      "X-AI-Chat-Id": chatId,
      "X-AI-Chat-User-Id": String(context.userId || ""),
      "X-AI-Chat-Job-Id": jobId,
      ...internalLeaseHeaders(context),
      "X-AI-Chat-Automation": context.automation ? "1" : "0",
      ...(name === "request_runtime_mode_change" || options.modeChangeQuestion
        ? { "X-AI-Chat-Control-Tool": options.modeChangeQuestion ? "request_mode_change" : name } : {}),
    },
    body: JSON.stringify(name==="request_runtime_mode_change"?{runtimeModeChange:args}:name==="mcp_request_credentials"?{mcpInput:args}:name.startsWith("console_")?{consoleLogin:{...args,action:name==="console_connect"?"connect":name==="console_authenticate"?"authenticate":"request_password",...(name==="console_request_password"?{replace:true}:{})}}:name === "browser_request_login" ? {browserLogin:{tabId:args.tab_id,selector:args.selector,usernameSelector:args.username_selector,emailSelector:args.email_selector,fields:args.fields,replace:args.replace,credentialId:args.credential_id,credentialRefs:args.credential_refs}} : args),
    signal: options.signal,
    dispatcher: agentRuntimeDispatcher,
  });
  const body = await response.text();
  if (!response.ok) throw new Error(`${APP_NAME} question endpoint failed (HTTP ${response.status}): ${body.slice(0, 500)}`);
  let result;
  try { result = JSON.parse(body); }
  catch {
    if (name === "request_runtime_mode_change") throw new Error("Invalid runtime permission response");
    return asText(body);
  }
  if (name === "request_runtime_mode_change" && result.switched === true && RUNTIME_MODES.includes(result.runtimeMode)) context.runtimeMode = result.runtimeMode;
  return asText(result);
}

async function handle_request_mode_change(args, ctx) {
  const { options, context, dispatchGatewayTool } = ctx;
  const modeId = String(args.modeId || "").trim();
  if (!modeId) throw new Error("modeId is required");
  const answer = await dispatchGatewayTool("ask_user", {
    questions: [{
      question: `Switch this chat to mode "${modeId}"?${args.reason ? `\n\nReason: ${String(args.reason).slice(0, 1_000)}` : ""}`,
      options: ["Accept", "Cancel"],
    }],
  }, { context, auditCall: false, signal: options.signal, modeChangeQuestion: true });
  const answerText = childResultText(answer);
  if (!/\baccept\b/i.test(answerText) || /\bcancel\b/i.test(answerText)) return asText({ switched: false, modeId });
  const response = await fetch(INTERNAL_URL.replace("/api/internal/mcp-question", "/api/internal/mcp-mode"), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${String(process.env.MCP_BEARER_TOKEN || "").trim()}`,
      "X-AI-Chat-Id": String(context.chatId || ""),
      "X-AI-Chat-User-Id": String(context.userId || ""),
      "X-AI-Chat-Job-Id": String(context.jobId || ""),
      ...internalLeaseHeaders(context),
    },
    body: JSON.stringify({ modeId }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw new Error(`Mode switch failed (HTTP ${response.status})`);
  const switched = await response.json().catch(() => ({}));
  const switchedMode = switched?.mode;
  if (switchedMode && typeof switchedMode === "object") {
    context.modeId = String(switchedMode.id || modeId);
    context.modePolicy = JSON.stringify({
      allowedCategories: Array.isArray(switchedMode.allowedCategories) ? switchedMode.allowedCategories : [],
      toolOverrides: switchedMode.toolOverrides || {},
    });
  }
  return asText({ switched: true, modeId, currentRun: true, instruction: "Continue the original request now using the newly allowed tools." });
}

export const userInteractionHandlers = {
  notify: handle_notify,
  credential_vault_list: handle_credential_vault_list,
  console_command: handle_console_command,
  console_read: handle_console_command,
  console_close: handle_console_command,
  ask_user: handle_ask_user,
  request_runtime_mode_change: handle_ask_user,
  mcp_request_credentials: handle_ask_user,
  browser_request_login: handle_ask_user,
  console_connect: handle_ask_user,
  console_authenticate: handle_ask_user,
  console_request_password: handle_ask_user,
  request_mode_change: handle_request_mode_change,
};

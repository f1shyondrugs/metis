import { startGatewayHttp } from "../transport/http-server.mjs";
import { createToolCatalog } from "./tool-catalog.mjs";
import { FILE_EDIT_DESCRIPTION, FILE_EDIT_PROPERTIES } from "../../../../remote-client/file-edit.mjs";
import { storeFileEditSnapshot } from "../tools/files/file-edit-snapshots.mjs";
import { requiresProtectedCredentials, CREDENTIAL_QUESTION_ERROR } from "../policy/credential-question-policy.mjs";
import { MEMORY_SCOPES } from "../../../../shared/contracts/memory-scopes.mjs";
import { ISSUE_ACTIONS, ISSUE_TOOLS } from "../tools/notebooks/issue-tools.mjs";
import { CALENDAR_ACTIONS, CALENDAR_TOOLS } from "../tools/calendar/calendar-tools.mjs";
import { randomUUID } from "node:crypto";
import { AGENT_RUNTIME_SCHEMA } from "../../../../shared/contracts/agent-runtime-policy.mjs";
import { awaitUserQuestionGate, withUserQuestionBarrier } from "../policy/user-question-gate.mjs";
import { hostRuleForTool, HOST_TOOL_GROUPS } from "../policy/host-tool-policy.mjs";
import { ASK_USER_INPUT_SCHEMA, ASK_USER_DESCRIPTION } from "../tools/conversation/question-schema.mjs";
import { RUNTIME_PERMISSION_TOOL, RUNTIME_PERMISSION_PROMPT } from "../policy/runtime-permissions.mjs";
import { WORKSPACE_SEARCH_TOOLS } from "../tools/files/workspace-search.mjs";
import { DEVICE_ROUTING_PROMPT, DEVICE_TOOL_DESCRIPTIONS } from "../tools/devices/device-routing.mjs";
import { DESKTOP_OVERLAY_INPUT_SCHEMA, normalizeDesktopOverlay, summarizeDesktopOverlay } from "../tools/devices/desktop-overlay.mjs";
import { selectWindowsClient, windowsClientCommand, windowsClientJobResult } from "../tools/devices/windows-client-bridge.mjs";
import { isDirectExecution } from "../transport/entrypoint.mjs";
import { RESEARCH_TOOLS, createResearchTools } from "../tools/research/research-tools.mjs";
import { RESEARCH_WORKFLOW_TOOLS, createResearchWorkflow } from "../tools/research/research-workflow.mjs";
import { researchCanvasArtifact } from "../tools/research/research-canvas-artifact.mjs";
import { MEMORY_SCOPE_GUIDANCE } from "../tools/conversation/memory-instructions.mjs";
import { researchSearchResults, researchFetchResults } from "../tools/research/research-web-results.mjs";
import { usesMappedLinuxFileAccess } from "../../../../shared/contracts/os-file-access.mjs";
import { STATE_DIR, HOSTS, APP_NAME, INTERNAL_REMOTE_CLIENT_URL, internalLeaseHeaders, INTERNAL_URL, agentRuntimeDispatcher, LOCAL_FILE_TOOLS, INTERNAL_CALENDAR_URL, INTERNAL_ISSUES_URL, requestSignal, env, INTERNAL_ORIGIN, PORT, LISTEN_HOST } from "./runtime-config.mjs";
import { writeWorkspace, executionContext, resolveExecutionIdentity, assertExplicitRootOutput, targetInfo, currentIdentity, currentWorkspace, isInsideWorkspace } from "./execution-context.mjs";
import { StreamableHTTPServerTransport, isInitializeRequest, Server, StdioServerTransport, ListToolsRequestSchema, CallToolRequestSchema } from "./mcp-sdk.mjs";
import { capabilityAllowsTool, assertToolPolicy, childCacheKey } from "../policy/capability-policy.mjs";
import { asText, audit } from "./result-helpers.mjs";
import { runWindowsJob } from "../tools/command/shell-runner.mjs";
import { canonicalToolName, modeToolCategory, runtimeModeRequiresApproval, shouldAutoApprove } from "../policy/tool-categories.mjs";
import { ensureRuntimeApproval } from "../policy/runtime-approval.mjs";
import { loadRegistry, ensureState } from "../registry/child-registry.mjs";
import { TOOL_HANDLERS } from "../tools/handlers.mjs";
export { removeMcpServer, listMcpCredentialTargets, getMcpEnvironment, updateMcpEnvironment } from "../registry/child-registry.mjs";
export { readableErrorBody } from "./runtime-config.mjs";
export { contextHubUnreachable, noteBrainFallbackRequest, boundedMemoryAnswer } from "./context-hub-fallback.mjs";

const dispatchResearch = createResearchTools({
  stateDir: STATE_DIR,
  search: async (options, context) => researchSearchResults(await dispatchGatewayTool("web_search", {
    query: options.query, num_results: options.numResults,
  }, { context, auditCall: false })),
  fetchPages: async (options, context) => researchFetchResults(await dispatchGatewayTool("web_fetch", {
    urls: options.urls, maxChars: options.maxChars,
  }, { context, auditCall: false }), options.urls[0]),
});
const researchWorkflow = createResearchWorkflow({
  stateDir: STATE_DIR,
  ask: async (form, context, options) => {
    const result = await dispatchGatewayTool("ask_user", form, { context, signal: options.signal, auditCall: false });
    if (result.isError) throw new Error(result.content?.[0]?.text || "Research plan approval failed");
    return JSON.parse(result.content[0].text);
  },
  attachReport: async (report, context) => {
    const canvas = await writeWorkspace({ type: "canvas", action: "research_report", title: report.title, content: report.content,
      idempotencyKey: `${String(context.jobId || "").trim()}:research_report` }, context);
    return researchCanvasArtifact(canvas);
  },
  evidence: context => dispatchResearch("research_sources", {}, context),
});

const tools = createToolCatalog(HOSTS);

function createServerForSession(context = {}) {
  const server = new Server(
    { name: `${APP_NAME} Universal MCP Gateway`, version: "4.0.0" },
    {
      capabilities: { tools: {} },
      instructions: `This single remote MCP endpoint is the universal tool gateway. Call known tools directly (read_file, edit_file, execute_command, …). Do not start ordinary tasks with gateway_status or search_tools. search_tools is only for unknown child-MCP capabilities. If a needed child capability is missing, call ensure_capability: it searches the complete mirrored official MCP Registry, provisions a supported server in a restricted runtime, probes its MCP handshake and tools, and makes it available without changing the client URL. Then use call_mcp_tool. Core tools handle current web search, Context7 docs, server/laptop/Windows administration, and interactive Windows/Electron testing. Use workflow_save/list/get/delete to manage durable multi-step routines and workflow_run with dry_run first to validate them; workflows run only allowlisted core tools and stop on failure. Device and Remote Control routing:\n${DEVICE_ROUTING_PROMPT}\nUse assistant_status only for Metis infrastructure diagnostics. If the active agent mode does not allow an action the user requested, you MUST call request_mode_change to open a user confirmation prompt; never tell the user to switch modes manually without making that tool call. ${RUNTIME_PERMISSION_PROMPT} File rule: whenever the user asks to attach, send, share, export, or provide a file, you MUST call provide_file for every file; writing a file, mentioning its path, or placing it in the workspace does not attach it. Static gateway host mapping (not the account Remote Devices list): ${Object.entries(HOSTS).map(([k,v]) => `${k} = ${v.label}`).join("; ")}. For an Electron app, run electron_test action full, launch it, inspect every window and feature with windows_ui, capture screenshots, and iterate on failures. Never invent missing third-party credentials and do not claim complete coverage without reporting which scripts, windows, and flows were actually exercised.`,
    },
  );
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: visibleToolsForContext(context) }));
  server.setRequestHandler(
    CallToolRequestSchema,
    async (request, extra) =>
      dispatchNativeRunTool(request.params.name, request.params.arguments || {}, {
        context,
        signal: extra?.signal,
      }),
  );
  return server;
}

async function callRemoteClientFromGateway(clientId, action, params, context, options = {}) {
  const token = String(process.env.MCP_BEARER_TOKEN || "").trim();
  const response = await fetch(INTERNAL_REMOTE_CLIENT_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      "X-AI-Chat-User-Id": String(context.userId || ""),
      "X-AI-Chat-Job-Id": String(context.jobId || ""),
      ...internalLeaseHeaders(context),
    },
    body: JSON.stringify({
      clientId,
      action,
      params,
      runId: context.jobId,
      toolCallId: context.toolCallId,
      source: context.source === "agent" ? "agent" : "user",
      ...(options.approvalId ? { approvalId: options.approvalId } : {}),
      ...(options.timeoutMs ? { timeoutMs: options.timeoutMs } : {}),
    }),
    signal: AbortSignal.timeout(300_000),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = body.error || `Remote client request failed (HTTP ${response.status})`;
    if (body.approvalId) throw new Error(`${message} (approval ID: ${body.approvalId})`);
    throw new Error(message);
  }
  return body.events ? { result: body.result, events: body.events } : body.result;
}

async function runWindowsJobForContext(job, context, clientId, approvalId) {
  if (HOSTS.pc && !clientId) return runWindowsJob(job);
  if (!context.userId) throw new Error("Windows client tools require an authenticated account");
  const response = await fetch(INTERNAL_REMOTE_CLIENT_URL, {
    headers: {
      Authorization: `Bearer ${String(process.env.MCP_BEARER_TOKEN || "").trim()}`,
      "X-AI-Chat-User-Id": String(context.userId),
    },
    signal: AbortSignal.timeout(15_000),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || "Failed to list Windows clients");
  const client = selectWindowsClient(body.clients, clientId);
  const timeoutMs = Math.min(Math.max(1_000, Number(job.timeout || 120) * 1_000), 270_000);
  const result = await callRemoteClientFromGateway(client.id, "execute_command", {
    command: windowsClientCommand(job),
    ...(job.cwd ? { cwd: job.cwd } : {}),
    timeout: timeoutMs,
  }, context, { approvalId, timeoutMs: Math.min(timeoutMs + 15_000, 285_000) });
  return windowsClientJobResult(job, result);
}

function visibleToolsForContext(context = {}) {
  // Discovery must use the same manifest gate as execution. A malformed or
  // tampered manifest fails closed instead of silently widening the catalog.
  return tools.filter((tool) => capabilityAllowsTool(tool.name, context));
}

async function dispatchGatewayTool(name, args = {}, options = {}) {
  name = canonicalToolName(name);
  if (!executionContext.getStore()) {
    const context = options.context || {};
    return executionContext.run(
      { identity: resolveExecutionIdentity(context), context },
      () => dispatchGatewayTool(name, args, options),
    );
  }
  const { auditCall = true, context = {} } = options;
  if (!options.questionGuarded) {
    return withUserQuestionBarrier(name, context, () => dispatchGatewayTool(name, args, { ...options, questionGuarded: true }), options.signal);
  }
    if (name === "desktop_overlay") normalizeDesktopOverlay(args, { tool: true });
    if (auditCall) await audit(name, name === "desktop_overlay" ? summarizeDesktopOverlay(args) : args);
    try {
      assertToolPolicy(name, context, args);
      if (name === "ask_user" && requiresProtectedCredentials(args)) throw new Error(CREDENTIAL_QUESTION_ERROR);
      await researchWorkflow.assertAllowed(name, context);
      const gate = () => awaitUserQuestionGate({ context, url: INTERNAL_URL, token: String(process.env.MCP_BEARER_TOKEN || "").trim(), leaseHeaders: internalLeaseHeaders(context), signal: options.signal, dispatcher: agentRuntimeDispatcher });
      const policy = await gate();
      if (hostRuleForTool(policy, name) === "block") throw new Error(`${name} is blocked by the host tool policy.`);
      await assertExplicitRootOutput(name, args, context);
      const approved = await ensureRuntimeApproval(name, args, context, options.signal, policy);
      if (approved && Object.values(HOST_TOOL_GROUPS).some(names => names.includes(name))) {
        const current = await gate();
        if (hostRuleForTool(current, name) === "block" || (current?.revision ?? 0) !== (policy?.revision ?? 0)) {
          throw new Error("Host tool policy changed while awaiting approval. Retry under the current policy.");
        }
      }
      if (
        LOCAL_FILE_TOOLS.has(name) &&
        !String(args.target || "server").startsWith("client:") &&
        String(args.target || "server") === "server" &&
        !(targetInfo("server").mode === "local" && usesMappedLinuxFileAccess(currentIdentity()))
      ) {
        const workspace = currentWorkspace();
        const filePath = typeof args.path === "string" ? args.path : "";
        const cwd = typeof args.cwd === "string" ? args.cwd : workspace;
        if (workspace && filePath && !isInsideWorkspace(workspace, filePath)) {
          throw new Error("Path must be inside the agent workspace.");
        }
        if (workspace && cwd && !isInsideWorkspace(workspace, cwd)) {
          throw new Error("Path must be inside the agent workspace.");
        }
      }
      if (name === "desktop_overlay") {
        if (!context.userId) throw new Error("desktop_overlay requires an authenticated account");
        const params = normalizeDesktopOverlay(args, { tool: true });
        return asText(await callRemoteClientFromGateway(args.client_id, "desktop_overlay", params, context));
      }
      if (name === "list_remote_clients") {
        if (!context.userId) throw new Error("Remote Devices discovery requires an authenticated account; device availability is unknown.");
        const response = await fetch(INTERNAL_REMOTE_CLIENT_URL, {
          headers: {
            Authorization: `Bearer ${String(process.env.MCP_BEARER_TOKEN || "").trim()}`,
            "X-AI-Chat-User-Id": String(context.userId || ""),
          },
          signal: AbortSignal.timeout(15_000),
        });
        const body = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(body.error || "Failed to list remote clients");
        if (!Array.isArray(body.clients)) throw new Error("Remote Devices discovery returned invalid data; device availability is unknown.");
        return asText(body.clients);
      }
      if (name === "computer_use") {
        const clientId = String(args.client_id || "").trim();
        if (!clientId || !context.userId) throw new Error("A connected client and authenticated account are required");
        const params = {
          operation: args.operation,
          windowId: args.window_id,
          observationId: args.observation_id,
          elementId: args.element_id,
          x: args.x, y: args.y, toX: args.to_x, toY: args.to_y,
          button: args.button, count: args.count, deltaY: args.delta_y,
          key: args.key, text: args.text,
        };
        const result = await callRemoteClientFromGateway(clientId, "computer_use", params, context);
        if (args.operation === "observe" && result?.png) {
          const { png, ...metadata } = result;
          return { content: [
            { type: "text", text: JSON.stringify(metadata) },
            { type: "image", data: png, mimeType: "image/png" },
          ] };
        }
        return asText(result);
      }
      if (name === "remote_client_terminal") {
        const clientId = String(args.client_id || "").trim();
        const action = String(args.action || "");
        if (!clientId || !["open", "input", "close"].includes(action)) {
          throw new Error("client_id and a valid terminal action are required");
        }
        const remoteAction = action === "open" ? "pty_open" : action === "input" ? "pty_input" : "pty_close";
        const result = await callRemoteClientFromGateway(clientId, remoteAction, {
          ...(typeof args.cwd === "string" ? { cwd: args.cwd } : {}),
          ...(typeof args.session_id === "string" ? { sessionId: args.session_id } : {}),
          ...(typeof args.data === "string" ? { data: args.data } : {}),
        }, context);
        return asText(result);
      }
      if (typeof args.target === "string" && args.target.startsWith("client:")) {
        const clientId = args.target.slice("client:".length).trim();
        if (!clientId || !context.userId) throw new Error("A client target and authenticated account are required");
        const remoteAction =
          name === "system_info" ? "get_info" :
          name === "execute_command" ? "execute_command" :
          name === "list_directory" ? "list_directory" :
          name === "read_file" ? "read_file" :
          name === "write_file" ? "write_file" :
          name === "edit_file" ? "edit_file" :
          name === "delete_file" ? "delete_file" : null;
        if (!remoteAction) throw new Error(`Tool ${name} is not supported for remote clients`);
        const result = await callRemoteClientFromGateway(clientId, remoteAction, name === "system_info"
          ? {}
          : name === "read_file"
            ? { path: args.path, offset: args.offset, limit: args.limit }
            : args, context);
        return asText(["write_file", "edit_file"].includes(name)
          ? storeFileEditSnapshot(result, context, args.target) : result);
      }
      const handler = Object.hasOwn(TOOL_HANDLERS, name) ? TOOL_HANDLERS[name] : null;
      if (handler) return await handler(args, { name, options, context, auditCall, gate, policy, approved, dispatchGatewayTool, researchWorkflow, dispatchResearch, tools, runWindowsJobForContext });
      if (Object.hasOwn(CALENDAR_ACTIONS, name)) {
        if(!context.userId||!context.chatId||!context.jobId)throw Error("Calendar tools require an account-bound active chat run.");
        const response=await fetch(INTERNAL_CALENDAR_URL,{method:"POST",headers:{"Content-Type":"application/json",Authorization:`Bearer ${String(process.env.MCP_BEARER_TOKEN||"").trim()}`,"X-AI-Chat-Id":context.chatId,"X-AI-Chat-User-Id":context.userId,"X-AI-Chat-Job-Id":context.jobId,...internalLeaseHeaders(context),"X-AI-Chat-Incognito":context.incognito?"1":"0"},body:JSON.stringify({...args,action:CALENDAR_ACTIONS[name]}),signal:AbortSignal.timeout(30000)});
        const body=await response.json();if(!response.ok)throw Error(body.error||"Calendar request failed.");return asText(body);
      }
      if (Object.hasOwn(ISSUE_ACTIONS, name)) {
        const chatId = String(context.chatId || "").trim();
        const jobId = String(context.jobId || "").trim();
        if (!chatId || !jobId) throw new Error(`${name} requires a chat session context`);
        const response = await fetch(INTERNAL_ISSUES_URL, {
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
          body: JSON.stringify({ ...args, action: ISSUE_ACTIONS[name] }),
          signal: AbortSignal.timeout(30_000),
        });
        const body = await response.text();
        if (!response.ok) throw new Error(`Issues endpoint failed (HTTP ${response.status}): ${body.slice(0, 500)}`);
        return asText(JSON.parse(body));
      }
      if (RESEARCH_TOOLS.some(tool => tool.name === name)) {
        const result = await dispatchResearch(name, args, context);
        return asText({ ...result, research: await researchWorkflow.snapshot(context) });
      }




      return asText({ error: `Unknown tool: ${name}` });
    } catch (err) {
      await audit(name, args, `error:${err.message}`);
      return { isError: true, content: [{ type: "text", text: `Error: ${err.message}` }] };
    }
}

export async function startGateway() {
  await startGatewayHttp({
    ensureState, loadRegistry, createServerForSession,
    internalOrigin: INTERNAL_ORIGIN,
    extraOrigin: () => env("MCP_CORS_ORIGIN"),
    port: PORT, host: LISTEN_HOST, appName: APP_NAME,
    StreamableHTTPServerTransport, isInitializeRequest,
  });
}

function compressGatewayText(value, mode = "stacked") {
  let text = String(value ?? "").replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, "");
  if (mode === "rtk" || mode === "stacked") {
    const lines = text.split(/\r?\n/);
    const output = [];
    let previous = "";
    let repeats = 0;
    for (const line of lines) {
      const trimmed = line.replace(/[ \t]+$/g, "");
      const normalized = trimmed.trim();
      if (/^(?:progress|downloading|installing)\b.*(?:\d+%|\|)/i.test(normalized)) continue;
      if (normalized && normalized === previous && ++repeats > 1 && !/\b(error|fail|warning|exception)\b/i.test(normalized)) continue;
      if (normalized !== previous) repeats = 0;
      if (normalized) previous = normalized;
      output.push(trimmed);
    }
    text = output.join("\n").replace(/\n{3,}/g, "\n\n");
  }
  if (mode !== "rtk") {
    text = text
      .replace(/\bplease\s+/gi, "")
      .replace(/\bin order to\b/gi, "to")
      .replace(/\bdue to the fact that\b/gi, "because")
      .replace(/\bcurrently\b/gi, "now")
      .replace(/[ \t]{2,}/g, " ")
      .replace(/\n{3,}/g, "\n\n");
  }
  return text;
}

function compressGatewayResult(result, context) {
  if (!context?.compressionEnabled || context?.compressionToolResults === false || context?.incognito || !result || typeof result !== "object") return result;
  const mode = context.compressionMode || "stacked";
  if (!Array.isArray(result.content)) return result;
  return {
    ...result,
    content: result.content.map((item) =>
      item?.type === "text" && typeof item.text === "string"
        ? { ...item, text: compressGatewayText(item.text, mode) }
        : item,
    ),
  };
}

// Native providers cannot accept a new user turn mid-stream without changing
// provider state. A completed Metis tool is their next safe delivery boundary.
export async function dispatchNativeRunTool(name, args = {}, options = {}, dispatch = dispatchGatewayTool) {
  const result = await dispatch(name, args, options);
  const context = options.context || {};
  const lease = internalLeaseHeaders(context);
  if (!Array.isArray(result?.content) || context.incognito || context.automation ||
      !context.jobId || !context.chatId || !context.userId || options.signal?.aborted ||
      !lease["X-AI-Chat-Worker-Id"] || !lease["X-AI-Chat-Lease-Token"]) return result;
  try {
    const response = await fetch(new URL("run-context", INTERNAL_URL), {
      method: "POST",
      headers: {
        Authorization: `Bearer ${String(process.env.MCP_BEARER_TOKEN || "").trim()}`,
        "X-AI-Chat-Id": String(context.chatId),
        "X-AI-Chat-User-Id": String(context.userId),
        "X-AI-Chat-Job-Id": String(context.jobId),
        ...lease,
      },
      signal: requestSignal(options.signal, 1_000),
    });
    if (!response.ok) return result;
    const body = await response.json();
    if (typeof body.context !== "string" || !body.context || body.context.length > 26_000) return result;
    return { ...result, content: [...result.content, { type: "text", text: body.context }] };
  } catch {
    // An unavailable supplementary channel must never fail the original tool.
    return result;
  }
}

async function dispatchGatewayToolCompressed(name, args = {}, options = {}) {
  const result = await dispatchGatewayTool(name, args, options);
  // Research excerpts and quotations must remain verbatim.
  if (RESEARCH_TOOLS.some(tool => tool.name === name)) return result;
  return compressGatewayResult(result, options.context || {});
}

export {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  Server,
  StdioServerTransport,
  childCacheKey,
  modeToolCategory,
  runtimeModeRequiresApproval,
  shouldAutoApprove,
  tools,
  visibleToolsForContext,
  dispatchGatewayToolCompressed as dispatchGatewayTool,
};

if (isDirectExecution(import.meta.url)) {
  startGateway().catch((err) => { console.error("Fatal", err); process.exit(1); });
}

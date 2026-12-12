import {ordinaryLogin} from "@/server/workspaces/ordinary-login-adapter";
import {loginDeploymentMode,questionBackend} from "@/services/browser-login/deployment-mode";
import { questionAgentAttachments } from "@/server/agents/question-uploads";
import { appendRunEvent, getJob, updateJob } from "@/server/db/db-jobs";
import { internalRunContextAuthorized } from "@/server/runtime/internal-run-lease";
import { createPendingQuestion, getPendingQuestion } from "@/server/db/db-questions";
import { canTransitionRunStatus, getChat, updateChat } from "@/server/db/db-store";
import { normalizeAskUserInput, type AskUserInput } from "@/shared/domain/chat/question-contract";
import { performSharedBrowserAction } from "@/server/workspaces/shared-browser-client";
import { z } from "zod";
import { RUNTIME_MODES, RUNTIME_MODE_DETAILS } from "@/packages/mcp-gateway/src/policy/runtime-permissions.mjs";
import { runtimeModeForChat, type RuntimeMode } from "@/shared/contracts/runtime-mode";
import {prepareMcpInput} from "@/server/runtime/mcp-protected-input";
import {credentialField, loginReferences} from "@/shared/contracts/credential-reference";
import {parseProtectedLoginReply,type ProtectedLoginReply} from "@/server/auth/protected-login-contract";
import {consoleVaultDescription,prepareProtectedConsole} from "@/server/auth/protected-console-login";
import { ProtectedLoginError, protectedLoginFailure } from "@/server/auth/protected-login-errors";
import { logContainerUnsupported } from "@/server/runtime/container-runtime";
import { CONTAINER_FEATURE_UNSUPPORTED, isContainerRuntime } from "@/shared/contracts/container-runtime";
import { assertOrdinaryQuestionSafe } from "@/packages/mcp-gateway/src/policy/credential-question-policy.mjs";
import { sleepModeActive } from "@/server/runtime/sleep-mode-policy";
import type { Chat } from "@/server/db/types";

export type McpQuestionContext = { req: Request; chat: Chat; chatId: string; userId: string | undefined; jobId: string; automation: boolean };
export type PreparedMcpQuestion = { input: AskUserInput; ordinaryUploads: boolean; runtimeModeChange?: { previous: RuntimeMode; target: RuntimeMode }; secureBrowserInput: ProtectedLoginReply["secureInput"] };

/**
 * Validates an ask_user style request and builds its form. Returns a Response for early
 * replies; throws validation errors, which the route maps to HTTP 400.
 */
export async function prepareMcpQuestion(ctx: McpQuestionContext): Promise<Response | PreparedMcpQuestion> {
  const { req, chat, chatId, userId, jobId, automation } = ctx;
  let input: AskUserInput;
  let ordinaryUploads = false;
  let runtimeModeChange: { previous: RuntimeMode; target: RuntimeMode } | undefined;
  let secureBrowserInput: ProtectedLoginReply["secureInput"];
    const raw=await req.json();
    if (raw.runtimeModeChange) {
      // Generic ask_user arguments must not tunnel around a disabled control tool.
      if (req.headers.get("x-ai-chat-control-tool") !== "request_runtime_mode_change") return Response.json({ error: "Use the runtime permission control tool." }, { status: 403 });
      const job = getJob(jobId);
      if (automation || job?.automationId || job?.parentJobId || job?.projectHandoffId) return Response.json({ error: "Runtime permission changes require the interactive parent chat." }, { status: 403 });
      const change = z.object({ runtimeModeChange: z.object({ runtimeMode: z.enum(RUNTIME_MODES), reason: z.string().max(1000).optional() }).strict() }).strict().parse(raw).runtimeModeChange;
      const previous = runtimeModeForChat(chat);
      if (previous === change.runtimeMode) return Response.json({ switched: false, runtimeMode: previous, reason: "already_active" });
      runtimeModeChange = { previous, target: change.runtimeMode };
      const current = RUNTIME_MODE_DETAILS[previous];
      const target = RUNTIME_MODE_DETAILS[change.runtimeMode];
      input = normalizeAskUserInput({
        title: "Change runtime permissions",
        description: `Current: ${current.label}.\nRequested: ${target.label}. ${target.description}${change.reason ? "\nReason: " + change.reason : ""}\nThis changes this chat only, not Agent/Plan/Ask, account or Remote Device restrictions.`,
        submitLabel: "Submit decision",
        questions: [{
          key: "decision", type: "radio", question: `Switch to ${target.label}?`, required: true, icon: "shield",
          options: [{ label: `Accept ${target.label}`, value: "approve" }, { label: "Keep current permissions", value: "deny" }],
        }],
      });
    } else if(raw.mcpInput){
      if(automation)return Response.json({error:"MCP credential changes require interactive protected input."},{status:403});
      secureBrowserInput=await prepareMcpInput(userId!,chatId,jobId,raw.mcpInput);
      input=normalizeAskUserInput({title:"Configure MCP credentials securely",description:`Connection: ${secureBrowserInput.origin}`,questions:[{key:"secure_login",type:"text",question:"Protected MCP input",required:false}],responseTemplate:"MCP credentials configured securely."});
    }else if(raw.consoleLogin){
      const consoleInput=z.object({consoleLogin:z.object({action:z.enum(["connect","authenticate","request_password"]),method:z.enum(["ssh","sudo","su"]).optional(),user:z.string().regex(/^[a-z_][a-z0-9_.-]{0,63}$/).optional(),host:z.string().max(253).optional(),port:z.number().int().min(1).max(65535).optional(),replace:z.boolean().optional(),credential_id:z.string().uuid().optional(),credential_refs:z.array(z.string().max(220)).length(1).optional()}).strict()}).strict().parse(raw).consoleLogin;
      if(consoleInput.action!=="request_password"&&(!consoleInput.method||!consoleInput.user))throw Error("Account and method required");
      const {credential_id,credential_refs,...consoleArgs}=consoleInput;
      const referenceId=credential_refs?loginReferences(credential_refs,"console",["password"]):undefined;
      if(credential_refs&&(!referenceId||credential_id))throw Error("Choose one valid console password reference.");
      const credentialId=referenceId||credential_id;
      if(credentialId&&(consoleArgs.action!=="connect"||consoleArgs.replace))throw Error("Use a named entry only for protected console reuse");
      const prepared=await prepareProtectedConsole(userId!,chatId,{...consoleArgs,...(credentialId?{credentialId}:{})});
      if(prepared.status!=="input_required"||!prepared.secureInput)return Response.json(prepared);
      if(automation)return Response.json({status:"input_required",vaultStatus:prepared.vaultStatus,error:"This console requires interactive protected input."},{status:403});
      secureBrowserInput=prepared.secureInput;
      input=normalizeAskUserInput({title:"Enter console password securely",description:`${secureBrowserInput.origin}\n${consoleVaultDescription(prepared.vaultStatus)}`,questions:[{key:"secure_login",type:"text",question:"Protected login",required:false}],responseTemplate:"Password entered securely in the console."});
    }else if(raw.browserLogin) {
      if (isContainerRuntime()) {
        logContainerUnsupported("protected browser login", CONTAINER_FEATURE_UNSUPPORTED.code);
        return Response.json(protectedLoginFailure(new ProtectedLoginError("isolation_required")), { status: 409 });
      }
      const login=z.object({browserLogin:z.object({tabId:z.string().max(200).optional(),selector:z.string().max(500).optional(),usernameSelector:z.string().max(500).optional(),emailSelector:z.string().max(500).optional(),fields:z.array(z.enum(credentialField)).min(1).max(3).optional(),replace:z.boolean().optional(),credentialId:z.string().uuid().optional(),credentialRefs:z.array(z.string().max(220)).min(1).max(3).optional()}).strict()}).strict().parse(raw).browserLogin;
      const {credentialRefs,...loginArgs}=login;
      const referenceId=credentialRefs?loginReferences(credentialRefs,"browser",login.fields??["password"]):undefined;
      if(credentialRefs&&(!referenceId||login.credentialId))throw Error("Use references for the requested fields of one website entry.");
      const credentialId=referenceId||login.credentialId;
      if(credentialId&&login.replace)throw Error("Use a named entry only for protected login reuse");
      let prepared: ProtectedLoginReply;
      try {
        prepared=parseProtectedLoginReply(await performSharedBrowserAction(userId!,chatId,{action:credentialId?"secure_input_prepare_named":"secure_input_prepare",...loginArgs,credentialId,source:"agent",includeScreenshot:false}));
      } catch (error) {
        return Response.json(protectedLoginFailure(error), { status: 502 });
      }
      if(prepared.status==="filled_saved")return Response.json({status:"password_filled_from_saved_login",origin:prepared.origin});
      if(prepared.status==="protected_browser_ready"&&loginDeploymentMode()==="legacy")return Response.json(prepared);
      if(prepared.status==="login_fields_not_visible"&&loginDeploymentMode()==="native-private")return Response.json({status:prepared.status,missingFields:prepared.missingFields,message:"Continue the public login steps in the current tab, then request the visible credential fields. No credentials were entered."});
      if(prepared.status!=="input_required")return Response.json(protectedLoginFailure(undefined),{status:502});
      secureBrowserInput=prepared.secureInput;
      if(!secureBrowserInput || secureBrowserInput.kind)return Response.json(protectedLoginFailure(undefined), { status: 502 });
      const backend=questionBackend(secureBrowserInput.browserMode);
      if(automation){
        if(backend==="native-private")ordinaryLogin.cancel(userId!,chatId,secureBrowserInput.requestId);
        return Response.json({error:"A saved website login is required. Request its secure password dialog in an interactive chat first."},{status:403});
      }
      input=normalizeAskUserInput({title:secureBrowserInput.fields&&!secureBrowserInput.fields.includes("password")?"Enter credentials securely":"Enter password securely",description:`Website: ${secureBrowserInput.origin}`,questions:[{key:"secure_login",type:"text",question:"Protected login",required:false}],responseTemplate:"Credentials entered securely."});
    }else {
      if(automation)return Response.json({error:"User questions are unavailable during automation runs."},{status:403});
      assertOrdinaryQuestionSafe(raw);
      input=normalizeAskUserInput(raw);
      // This gate is for discretionary ask_user forms, not typed control,
      // approval, or protected credential flows. No wait state is created.
      if (req.headers.get("x-ai-chat-control-tool") !== "request_mode_change" && sleepModeActive(userId)) {
        return Response.json({
          code: "sleep_mode",
          error: "Sleep Mode is active. Continue independent work and report any remaining blocker without opening an ordinary question.",
        }, { status: 409 });
      }
      ordinaryUploads = !req.headers.has("x-ai-chat-control-tool");
    }
  return { input, ordinaryUploads, runtimeModeChange, secureBrowserInput };
}

/** Creates the pending question, waits for the user and maps the outcome to the MCP response. */
export async function runMcpQuestion(ctx: McpQuestionContext, prepared: PreparedMcpQuestion): Promise<Response> {
  const { req, chatId, userId, jobId } = ctx;
  const { input, ordinaryUploads, runtimeModeChange, secureBrowserInput } = prepared;
  const pending = createPendingQuestion(input, chatId, userId, { jobId, runId: jobId, secureBrowserInput, ordinaryUploads });
  const { questions: _questions, ...form } = input;
  void _questions;
  updateJob(jobId, { status: "waiting_input", runId: jobId });
  updateChat(chatId, {
    runStatus: "waiting_for_user",
    pendingQuestion: {
      ...form,
      questionId: pending.questionId,
      jobId,
      runId: jobId,
      version: pending.version,
      status: "waiting_for_user",
      ...(ordinaryUploads && userId ? { ordinaryUploads: true } : {}),
      ...(secureBrowserInput?{secureBrowserInput}:{}),
      questions: pending.questions,
    },
  }, userId);
  appendRunEvent(jobId, chatId, userId, "question", {
    ...form,
    questionId: pending.questionId,
    jobId,
    runId: jobId,
    version: pending.version,
    questions: pending.questions,
    ...(ordinaryUploads && userId ? { ordinaryUploads: true } : {}),
    ...(secureBrowserInput?{secureBrowserInput}:{}),
  });

  let removeAbortListener = () => {};
  const aborted = new Promise<{ type: "aborted" }>((resolve) => {
    const onAbort = () => resolve({ type: "aborted" });
    if (req.signal.aborted) {
      onAbort();
      return;
    }
    req.signal.addEventListener("abort", onAbort, { once: true });
    removeAbortListener = () => req.signal.removeEventListener("abort", onAbort);
  });
  const outcome = await Promise.race([
    pending.promise.then((answers) => ({ type: "answered" as const, answers })),
    aborted,
  ]);
  removeAbortListener();
  if (outcome.type === "aborted") {
    pending.stop();
    return new Response(null, { status: 499 });
  }
  const answers = outcome.answers;
  const resolved = getPendingQuestion(pending.questionId, userId);
  // Renewal already interrupted the exact durable wait. A late transport must
  // not interrupt a newer attempt or publish a second terminal event.
  if (resolved?.status === "expired" && resolved.secureBrowserInput?.expiresAt === null && !resolved.secureBrowserInput.kind)
    return Response.json({error:"The original protected form expired. Request a fresh form to continue."},{status:409});
  if (!resolved || resolved.status !== "answered" && !resolved.cancelled) {
    const nextJobStatus = resolved?.status === "cancelled" ? "cancelled" : "interrupted";
    const currentJob = getJob(jobId);
    if (currentJob && ["queued", "running", "switching", "waiting_input", "waiting_for_user"].includes(currentJob.status)) {
      updateJob(jobId, {
        status: nextJobStatus,
        error: resolved?.status === "expired" ? "The question expired before it was answered." : "The question was cancelled.",
      });
    }
    const currentChat = getChat(chatId, userId);
    if (
      currentChat?.pendingQuestion?.questionId === pending.questionId &&
      canTransitionRunStatus(currentChat.runStatus || "idle", nextJobStatus)
    ) {
      updateChat(chatId, { runStatus: nextJobStatus, pendingQuestion: null }, userId);
    }
    appendRunEvent(jobId, chatId, userId, "status", { status: resolved?.status || "interrupted", questionId: pending.questionId });
    throw new Error(resolved?.status === "expired" ? "The user question expired." : "The user question was cancelled.");
  }
  // A concurrent Stop or expired lease always wins over a late form response.
  if (!internalRunContextAuthorized(req, jobId)) return new Response(null, { status: 499 });
  updateJob(jobId, { status: "running" });
  updateChat(chatId, { runStatus: "running", pendingQuestion: null }, userId);
  if (runtimeModeChange) {
    const latest = getChat(chatId, userId);
    if (!latest) return Response.json({ error: "Chat not found" }, { status: 404 });
    const current = runtimeModeForChat(latest);
    // Only the exact typed answer to this server-built form can authorize the
    // captured target. Custom prose, cancellation and stale forms never elevate.
    if (resolved.cancelled || resolved.status !== "answered" || resolved.values?.decision !== "approve") {
      return Response.json({ questionId: pending.questionId, switched: false, runtimeMode: current, cancelled: Boolean(resolved.cancelled), reason: "not_approved" });
    }
    if (current !== runtimeModeChange.previous) return Response.json({ questionId: pending.questionId, switched: false, runtimeMode: current, reason: "permissions_changed_while_waiting" });
    const updated = updateChat(chatId, { runtimeMode: runtimeModeChange.target }, userId);
    if (!updated) return Response.json({ error: "Chat not found" }, { status: 404 });
    appendRunEvent(jobId, chatId, userId, "runtime_mode_changed", { runtimeMode: runtimeModeChange.target, previousRuntimeMode: current, questionId: pending.questionId });
    return Response.json({ questionId: pending.questionId, switched: true, runtimeMode: runtimeModeChange.target, previousRuntimeMode: current, currentRun: true, instruction: "Continue the original task using Metis tools. The gateway applies the confirmed permission level now; native provider sandbox settings refresh on the next run. Other security policies remain in force." });
  }
  return Response.json({ questionId: pending.questionId, answers, values: resolved.values, summary: resolved.summary, attachments: questionAgentAttachments(chatId, userId, resolved.attachments), ...(resolved.cancelled ? { status: "cancelled", cancelled: true } : {}) });
}

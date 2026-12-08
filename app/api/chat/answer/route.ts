import { getAuthenticatedUserId, isAuthenticated } from "@/server/auth/auth";
import { getPendingQuestion, resolveQuestion, cancelQuestionAsResponse } from "@/server/db/db-questions";
import { queueUserInputResume, releaseUserInputWait } from "@/server/db/db-jobs";
import { appendIndexedMessageInTransaction, getChat, getChatMessage, getChatMetadata, updateChat } from "@/server/db/db-store";

import { normalizeQuestionAnswers, questionAnswerDisplay, QuestionValidationError } from "@/features/chat/transcript/question-contract";
import { questionAnswerAnchor } from "@/features/chat/transcript/question-transcript";
import { userInputProgress } from "@/server/agents/user-input-progress";
import { transaction } from "@/server/db/sqlite";
import {questionBackend} from "@/services/browser-login/deployment-mode";
import {ordinaryLogin} from "@/server/workspaces/ordinary-login-adapter";
import { browserLoginRequest, browserLoginSameOrigin } from "@/server/workspaces/browser-login-client";
import { requiresProtectedCredentials } from "@/packages/mcp-gateway/src/policy/credential-question-policy.mjs";
import { resolveQuestionUploads, questionAgentAttachments, parseQuestionUploadIds } from "@/server/agents/question-uploads";
import type { StoredAttachment } from "@/server/chats/uploads";
import {mcpInputStatus} from "@/server/runtime/mcp-protected-input";

export const runtime = "nodejs";

export async function POST(req: Request) {
  if (!(await isAuthenticated(req))) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: { questionId?: unknown; answers?: unknown; values?: unknown; version?: unknown; cancelled?: unknown; uploadIds?: unknown };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const questionId =
    typeof body.questionId === "string" ? body.questionId.trim() : "";
  const version = typeof body.version === "number" && Number.isInteger(body.version) ? body.version : undefined;
  if (!questionId) return Response.json({ error: "Invalid question ID" }, { status: 400 });
  const userId = (await getAuthenticatedUserId(req)) ?? undefined;
  const pending = getPendingQuestion(questionId, userId);
  if (!pending) return Response.json({ error: "Question not found" }, { status: 404 });
  if (body.cancelled !== undefined && typeof body.cancelled !== "boolean") return Response.json({ error: "Invalid cancellation" }, { status: 400 });
  const cancelled = body.cancelled === true;
  if (body.uploadIds !== undefined && (!userId || cancelled || !pending.ordinaryUploads || pending.secureBrowserInput)) {
    return Response.json({ error: "Question uploads are not available" }, { status: 400 });
  }
  if (body.uploadIds !== undefined && pending.status === "answered") {
    try {
      const ids = parseQuestionUploadIds(body.uploadIds);
      if (JSON.stringify(ids) !== JSON.stringify((pending.attachments ?? []).map(file => file.id))) throw new Error();
    } catch { return Response.json({ error: "Invalid or unavailable question uploads." }, { status: 400 }); }
  }
  if (pending.status !== "waiting_for_user" && !(cancelled ? pending.cancelled : pending.status === "answered")) {
    return Response.json({ error: "This form is no longer available. Refresh the chat." }, { status: 409 });
  }
  if (!cancelled && !pending.secureBrowserInput && requiresProtectedCredentials(pending)) {
    return Response.json({error:"Enter credentials only in the protected login form. Start the login again.",code:"secure_credentials_required"},{status:409});
  }
  let input = body.values ?? body.answers;
  const secure=pending.secureBrowserInput;
  if(!cancelled && secure && pending.status!=="answered") {
    if(!req.headers.get("cookie") || !browserLoginSameOrigin(req))return Response.json({error:"Forbidden"},{status:403});
    try {
      const status=secure.kind==="mcp"?mcpInputStatus(userId!,pending.chatId,pending.jobId!,secure.requestId):secure.kind==="console"?await browserLoginRequest(userId!,pending.chatId,"console_status",{requestId:secure.requestId},true):questionBackend(secure.browserMode)==="legacy"?await browserLoginRequest(userId!,pending.chatId,"status",{requestId:secure.requestId},true):ordinaryLogin.status(userId!,pending.chatId,secure.requestId);
      if(!status.filled)throw Error();
      const label=secure.kind==="console"?"Password":"Credentials";
      input={secure_login:status.scope==="permanent"?`${label} entered securely and saved permanently.`:`${label} entered securely and saved for this chat only.`};
    }catch{return Response.json({error:"Enter credentials in the protected form first."},{status:409});}
    // Never persist client-supplied values for secure input, even if a client
    // accidentally posts a password to this ordinary transcript endpoint.
  }
  if (!cancelled && pending.status !== "answered") {
    try { input = normalizeQuestionAnswers(pending.questions, input).values; }
    catch (error) {
      return Response.json({ error: error instanceof Error ? error.message : "Invalid answers", fieldErrors: error instanceof QuestionValidationError ? error.fieldErrors : {} }, { status: 400 });
    }
  }
  const response=transaction(() => {
    const current = getPendingQuestion(questionId, userId);
    const firstAnswer = current?.status === "waiting_for_user";
    let attachments: StoredAttachment[] | undefined;
    if (body.uploadIds !== undefined && firstAnswer) {
      if (version !== current?.version || !getChatMetadata(pending.chatId, userId)) {
        return Response.json({ error: "This form is no longer available. Refresh the chat." }, { status: 409 });
      }
      try { attachments = resolveQuestionUploads(userId!, { questionId, chatId: pending.chatId }, body.uploadIds); }
      catch { return Response.json({ error: "Invalid or unavailable question uploads." }, { status: 400 }); }
    }
    const beforeChat = firstAnswer ? getChat(pending.chatId, userId) : null;
    const progress = userInputProgress(beforeChat?.messages ?? []);
    const resolved = cancelled ? cancelQuestionAsResponse(questionId, userId, version) : resolveQuestion(questionId, input, userId, version, attachments);
    if (!resolved) return Response.json({ error: "This form is no longer available. Refresh the chat." }, { status: 409 });
    const answerId = `question-answer-${questionId}`;
    let answerMessage = getChatMessage(resolved.chatId, answerId, userId);
    if ((resolved.summary || resolved.attachments?.length) && !answerMessage) {
      answerMessage = appendIndexedMessageInTransaction(resolved.chatId, {
        id: answerId, role: "user", content: resolved.summary ?? "",
        ...(resolved.attachments?.length ? { attachments: resolved.attachments } : {}),
        questionAnswer: {
          questionId,
          ...questionAnswerAnchor((beforeChat ?? getChat(resolved.chatId, userId))?.messages ?? [], questionId, { cursorFallback: true }),
          ...(!resolved.cancelled && resolved.values ? { display: questionAnswerDisplay(pending.questions, resolved.values, resolved.summary ?? "") } : {}),
        },
      }, userId);
    }
    if (resolved.jobId && firstAnswer) {
      queueUserInputResume({
        jobId: resolved.jobId,
        heartbeatAt: resolved.heartbeatAt,
        questionId,
        progress,
        resumePrompt: resolved.cancelled ? "The user cancelled the pending question (User cancelled). Acknowledge the cancellation. Do not infer answers, approval, or permission; stop work that depends on the cancelled input." : `The user answered the pending question with: ${JSON.stringify({ values: resolved.values, answers: resolved.answers, summary: resolved.summary, attachments: questionAgentAttachments(resolved.chatId, userId, resolved.attachments) })}`,
      });
      releaseUserInputWait(resolved.jobId);
    }
    // Release the durable UI state immediately. The MCP request will observe
    // the answer independently and continue the agent run.
    const currentChat = getChatMetadata(resolved.chatId, userId);
    if (currentChat?.pendingQuestion?.questionId === questionId) {
      updateChat(
        resolved.chatId,
        { runStatus: "running", pendingQuestion: null, badge: null },
        userId,
        { metadataProjection: true },
      );
    }
    return Response.json({
      ok: true,
      questionId,
      jobId: resolved.jobId,
      runId: resolved.runId,
      version: resolved.version,
      status: resolved.status,
      cancelled: resolved.cancelled,
      values: resolved.values,
      summary: resolved.summary,
      message: answerMessage,
    });
  });
  if(response.ok && userId && !secure?.kind && secure?.browserMode==="native-private")
    ordinaryLogin.cancel(userId,pending.chatId,secure.requestId);
  return response;
}

import { getPendingQuestion } from "../db/db-questions";
import { getDatabase } from "../db/sqlite";
import { getJob } from "../db/db-jobs";
import { getChatMetadata } from "../db/db-store";
import { browserLoginRequest } from "../workspaces/browser-login-client";

/** Resolve the authoritative question; a request ID in a transcript is not authorization. */
export function activeProtectedQuestion(owner:string, questionId:string) {
  const pending=getPendingQuestion(questionId,owner);
  if(!pending || pending.status!=="waiting_for_user" || !pending.jobId || !pending.secureBrowserInput)return;
  const job=getJob(pending.jobId);
  if(!job || job.userId!==owner || job.chatId!==pending.chatId || !["waiting_input","waiting_for_user"].includes(job.status))return;
  const current=getChatMetadata(pending.chatId,owner)?.pendingQuestion;
  if(current?.questionId!==questionId || current.secureBrowserInput?.requestId!==pending.secureBrowserInput.requestId)return;
  return {chatId:pending.chatId,jobId:pending.jobId,secure:pending.secureBrowserInput};
}

// Renew only a live question's private engine lease, even if the user closed the UI
// or the original MCP transport disconnected. No credential or auth attempt is involved.
export async function renewActiveProtectedQuestion(owner:string, questionId:string) {
  const current=activeProtectedQuestion(owner,questionId);
  if(!current || current.secure.kind==="mcp" || current.secure.expiresAt!==null)return false;
  await browserLoginRequest(owner,current.chatId,"renew_input",{requestId:current.secure.requestId},true);
  return true;
}

// Discover waits from durable state rather than keeping a timer on an MCP
// request, browser tab or worker. An app restart rediscovers the original IDs.
export async function renewWaitingProtectedQuestions() {
  const rows=getDatabase().prepare(`SELECT q.question_id AS id,q.user_id AS owner
    FROM pending_questions q JOIN jobs j ON j.id=q.job_id AND j.chat_id=q.chat_id AND j.user_id=q.user_id
    WHERE q.status='waiting_for_user' AND j.status IN ('waiting_input','waiting_for_user')
      AND json_type(q.data,'$.secureBrowserInput.expiresAt')='null'
      AND coalesce(json_extract(q.data,'$.secureBrowserInput.kind'),'website') IN ('website','console')`).all() as {id:string;owner:string}[];
  for(let i=0;i<rows.length;i+=8){
    await Promise.allSettled(rows.slice(i,i+8).map(row=>renewActiveProtectedQuestion(row.owner,row.id)));
  }
}

export function startProtectedQuestionRenewal() {
  const state=globalThis as typeof globalThis & { metisProtectedQuestionRenewal?: NodeJS.Timeout };
  if(state.metisProtectedQuestionRenewal)return;
  const tick=async()=>{
    try { await renewWaitingProtectedQuestions(); }
    catch { /* An unavailable database or broker never authorizes or resumes a login. */ }
    finally { state.metisProtectedQuestionRenewal=setTimeout(tick,60_000).unref(); }
  };
  state.metisProtectedQuestionRenewal=setTimeout(tick,1_000).unref();
}

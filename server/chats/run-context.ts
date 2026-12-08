import { getActiveParentJob, getJob, isJobLeaseActive } from "@/server/db/db-jobs";
import { getChatMetadata } from "@/server/db/db-store";
import { getDatabase, transaction } from "@/server/db/sqlite";
import { inboxPrompt, privateBtwSource, type InboxRow } from "./btw-inbox";

export const MAX_NOTES = 6;
const MAX_TEXT = 2_000;
const ACTIVE = new Set(["queued", "running", "switching", "waiting_input", "waiting_for_user"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isPrivateChat(chatId: string, ownerId: string) {
  const chat = getChatMetadata(chatId, ownerId);
  return Boolean(chat && chat.ownerId === ownerId && !chat.projectId && !chat.incognito &&
    !chat.archived && !chat.share?.active && !chat.automationRunId);
}

export function acceptsContext(job: ReturnType<typeof getJob>) {
  return Boolean(job && ACTIVE.has(job.status) && !job.incognito && !job.parentJobId &&
    !job.automationId && !job.projectHandoffId);
}

export function validRunContextInput(ownerId:string,jobId:string,requestId:string,text:string) {
  return !!ownerId && !!jobId && jobId.length <= 160 && UUID.test(requestId) && !!text && text.length <= MAX_TEXT &&
    !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(text);
}

export function queueRunContext(chatId: string, ownerId: string, jobId: string, requestId: string, text: string) {
  const note = text.trim();
  if (!validRunContextInput(ownerId,jobId,requestId,note)) return "invalid";
  return transaction(() => {
    if (!isPrivateChat(chatId, ownerId)) return "not_found";
    const job = getActiveParentJob(chatId, ownerId);
    if (!job || job.id !== jobId || !acceptsContext(job)) return "not_running";
    const db = getDatabase();
    const previous = db.prepare("SELECT text FROM run_context_notes WHERE job_id = ? AND request_id = ?")
      .get(jobId, requestId) as { text: string } | undefined;
    if (previous) return previous.text === note ? "queued" : "conflict";
    const row = db.prepare("SELECT COUNT(*) AS count FROM run_context_notes WHERE job_id = ?").get(jobId) as { count: number };
    if (row.count >= MAX_NOTES) return "limit";
    db.prepare("INSERT INTO run_context_notes(job_id, request_id, text, position) VALUES (?, ?, ?, ?)")
      .run(jobId, requestId, note, row.count);
    return "queued";
  });
}

function eligible(jobId: string, chatId: string, ownerId: string) {
  const job = getJob(jobId);
  return Boolean(job?.userId === ownerId && job.chatId === chatId && acceptsContext(job) && privateBtwSource(chatId, ownerId));
}

type Note = { requestId: string; text: string };

/** Read the bounded context only at an actual AI SDK model boundary. */
export function readWorkerBtwContext(jobId: string, chatId: string, ownerId?: string): string | undefined {
  const workerId = process.env.AI_CHAT_WORKER_ID;
  const lease = process.env.AI_CHAT_JOB_LEASE_TOKEN;
  if (!ownerId || process.env.AI_CHAT_JOB_ID !== jobId || !workerId || !lease) return;
  const db = getDatabase();
  if (!db.prepare("SELECT 1 FROM run_context_notes WHERE job_id=? LIMIT 1").get(jobId)) return;
  return transaction(() => {
    if (!isJobLeaseActive(jobId,workerId,lease) || !eligible(jobId,chatId,ownerId)) return;
    const rows = db.prepare("SELECT request_id AS requestId,text FROM run_context_notes WHERE job_id=? ORDER BY position").all(jobId) as InboxRow[];
    db.prepare("UPDATE run_context_notes SET offered_to_native=1 WHERE job_id=? AND offered_to_native=0 AND request_id LIKE 'inline:%'").run(jobId);
    return inboxPrompt(rows);
  });
}

/** The internal gateway route must bind all three IDs to an active worker lease first. */
export function takeNativeBtwContext(jobId: string, chatId: string, ownerId: string, verifyLease: () => boolean): string | undefined {
  const db = getDatabase();
  // Avoid a write transaction and chat load for the normal case: no pending context.
  if (!db.prepare("SELECT 1 FROM run_context_notes WHERE job_id = ? AND offered_to_native = 0 LIMIT 1").get(jobId)) return;
  return transaction(() => {
    if (!verifyLease() || !eligible(jobId, chatId, ownerId)) return;
    const rows = db.prepare(`SELECT request_id AS requestId, text FROM run_context_notes
      WHERE job_id = ? AND offered_to_native = 0 ORDER BY position`).all(jobId) as Note[];
    // The native gateway rejects payloads over 26,000 characters. Leave the
    // remainder pending for the next boundary instead of acknowledging it.
    while (rows.length && (inboxPrompt(rows)?.length ?? 0) > 26_000) rows.pop();
    for (const row of rows) db.prepare("UPDATE run_context_notes SET offered_to_native = 1 WHERE job_id = ? AND request_id = ?")
      .run(jobId, row.requestId);
    return inboxPrompt(rows);
  });
}

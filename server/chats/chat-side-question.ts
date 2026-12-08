import { transcriptEndCursor, validCursor, type QuestionAnswerAnchor } from "@/features/chat/transcript/question-transcript";
import { getActiveParentJob } from "@/server/db/db-jobs";
import { appendIndexedMessageInTransaction, getChatMessage } from "@/server/db/db-store";
import { getDatabase, transaction } from "@/server/db/sqlite";
import { inlineMessageId, inlineRequestKey, privateBtwSource } from "./btw-inbox";
import { acceptsContext, MAX_NOTES, validRunContextInput } from "./run-context";

/** Append to the transcript and bind delivery to this exact active run in one transaction. */
export function insertInlineBtw(chatId: string, owner: string, jobId: string, key: string, input: string, submitted?: unknown) {
  const text = input.trim();
  if (!validRunContextInput(owner,jobId,key,text)) return {status:"invalid" as const};
  return transaction(() => {
    if (!privateBtwSource(chatId,owner)) return {status:"not_found" as const};
    const id = inlineMessageId(jobId,key), content = "/btw " + text;
    const previous = getChatMessage(chatId,id,owner);
    if (previous) return previous.role === "user" && previous.content === content
      ? {status:"accepted" as const, message:previous} : {status:"conflict" as const};
    const job = getActiveParentJob(chatId,owner);
    if (!job || job.id !== jobId || !acceptsContext(job)) return {status:"not_running" as const};
    const db = getDatabase();
    const row = db.prepare("SELECT COUNT(*) AS n FROM run_context_notes WHERE job_id=?").get(jobId) as {n:number};
    if (row.n >= MAX_NOTES) return {status:"limit" as const};
    const anchor = job.status === "running" ? db.prepare(`SELECT json_extract(data,'$.messageId') AS id FROM run_events
      WHERE chat_id=? AND job_id=? AND user_id=? AND event='assistantId' AND created_at>=? ORDER BY run_events.id DESC LIMIT 1`)
      .get(chatId,jobId,owner,job.claimedAt || job.createdAt) : null;
    const candidate = submitted as Partial<QuestionAnswerAnchor> | null;
    // The provider may start a later answer between submit and receipt. Only
    // honor an earlier identity if this same owned job actually emitted it.
    const sentId = candidate?.assistantMessageId;
    const knownEarlier = typeof sentId === "string" && sentId !== anchor?.id && validCursor(candidate?.cursor)
      && db.prepare(`SELECT 1 FROM run_events WHERE chat_id=? AND job_id=? AND user_id=?
        AND event='assistantId' AND json_extract(data,'$.messageId')=? LIMIT 1`).get(chatId,jobId,owner,sentId);
    const replyId = knownEarlier ? sentId : typeof anchor?.id === "string" ? anchor.id : undefined;
    const sentCursor = replyId && candidate?.assistantMessageId === replyId && validCursor(candidate.cursor)
      ? candidate.cursor : undefined;
    const persisted = replyId && !sentCursor ? getChatMessage(chatId,replyId,owner) : undefined;
    const cursor = sentCursor
      ? {partIndex:sentCursor.partIndex, ...(sentCursor.textOffset !== undefined ? {textOffset:sentCursor.textOffset} : {})} : persisted?.role === "assistant" ? transcriptEndCursor(persisted) : {partIndex:0};
    const message = appendIndexedMessageInTransaction(chatId,{id,role:"user",content,
      ...(replyId ? {btwReplyId:replyId, btwCursor:cursor} : {})},owner);
    if (!message) throw new Error("Could not save the interjection.");
    db.prepare("INSERT INTO run_context_notes(job_id,request_id,text,position) VALUES(?,?,?,?)")
      .run(jobId,inlineRequestKey(key),text,row.n);
    return {status:"accepted" as const,message};
  });
}

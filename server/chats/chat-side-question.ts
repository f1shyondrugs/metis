import { transcriptEndCursor, validCursor, type QuestionAnswerAnchor } from "@/features/chat/transcript/question-transcript";
import { getActiveParentJob } from "@/server/db/db-jobs";
import { appendIndexedMessageInTransaction, getChatMessage } from "@/server/db/db-store";
import { getDatabase, transaction } from "@/server/db/sqlite";
import { btwFromProjectMember, btwInProjectChat, btwSource, inlineMessageId, inlineRequestKey } from "./btw-inbox";
import { getCompletedUpload, completedUploadPath } from "@/server/workspaces/file-upload-store";
import path from "node:path";
import { unlinkSafeFile } from "@/server/workspaces/safe-file-read";
import { MAX_ATTACHMENTS, chatUploadDir, resolveUploadPath, saveFileAttachment, type StoredAttachment } from "./uploads";
import { acceptsContext, MAX_NOTES, validRunContextInput } from "./run-context";

/** Append to the transcript and bind delivery to this exact active run in one transaction. */
export async function insertInlineBtw(chatId: string, owner: string, jobId: string, key: string, input: string, submitted?: unknown, uploadIds: unknown = [], senderName?: string) {
  const text = input.trim();
  if (!Array.isArray(uploadIds) || uploadIds.length > MAX_ATTACHMENTS || !uploadIds.every(id => typeof id === "string" && /^[a-f0-9-]{36}$/.test(id)) || new Set(uploadIds).size !== uploadIds.length) return {status:"invalid_uploads" as const};
  if (!validRunContextInput(owner,jobId,key,text || (uploadIds.length ? "/btw" : ""))) return {status:"invalid" as const};
  const id = inlineMessageId(jobId,key), content = text ? "/btw " + text : "/btw";
  function gate() {
    if (!btwSource(chatId,owner)) return {status:"not_found" as const};
    const previous = getChatMessage(chatId,id,owner);
    if (previous) return previous.role === "user" && previous.content === content &&
      JSON.stringify(previous.attachments?.map(a => a.id) ?? []) === JSON.stringify(uploadIds)
      ? {status:"accepted" as const, message:previous} : {status:"conflict" as const};
    // In a shared project any member may write into the chat's running agent.
    const job = getActiveParentJob(chatId);
    if (!job || job.id !== jobId || !acceptsContext(job)) return {status:"not_running" as const};
    const db = getDatabase();
    const row = db.prepare("SELECT COUNT(*) AS n FROM run_context_notes WHERE job_id=?").get(jobId) as {n:number};
    if (row.n >= MAX_NOTES) return {status:"limit" as const};
    return {status:"ready" as const,job,db,row};
  }

  const attachments: StoredAttachment[] = [];
  let committed = false;
  try {
    if (uploadIds.length) {
      const first = gate();
      if (first.status !== "ready") return first;
      try {
        // Resolve every ID before copying. Each attempt owns unique snapshot paths;
        // a racing request can neither observe partial bytes nor delete the winner.
        const uploads = uploadIds.map(id => getCompletedUpload(owner,id));
        for (const upload of uploads) {
          const snapshot = await saveFileAttachment(chatId,completedUploadPath(owner,upload.id),upload,owner);
          attachments.push({...upload,storedName:snapshot.storedName});
          if (snapshot.size !== upload.size) throw new Error("Upload size changed");
        }
      } catch { return {status:"invalid_uploads" as const}; }
    }
    const result = transaction(() => {
      const current = gate();
      if (current.status !== "ready") return current;
      const {db,job,row} = current;
      // run_events belong to the member who started the run.
      const starter = job.userId || owner;
      const anchor = job.status === "running" ? db.prepare(`SELECT json_extract(data,'$.messageId') AS id FROM run_events
        WHERE chat_id=? AND job_id=? AND user_id=? AND event='assistantId' AND created_at>=? ORDER BY run_events.id DESC LIMIT 1`)
        .get(chatId,jobId,starter,job.claimedAt || job.createdAt) : null;
      const candidate = submitted as Partial<QuestionAnswerAnchor> | null;
      // The provider may start a later answer between submit and receipt. Only
      // honor an earlier identity if this same owned job actually emitted it.
      const sentId = candidate?.assistantMessageId;
      const knownEarlier = typeof sentId === "string" && sentId !== anchor?.id && validCursor(candidate?.cursor)
        && db.prepare(`SELECT 1 FROM run_events WHERE chat_id=? AND job_id=? AND user_id=?
          AND event='assistantId' AND json_extract(data,'$.messageId')=? LIMIT 1`).get(chatId,jobId,starter,sentId);
      const replyId = knownEarlier ? sentId : typeof anchor?.id === "string" ? anchor.id : undefined;
      const sentCursor = replyId && candidate?.assistantMessageId === replyId && validCursor(candidate.cursor)
        ? candidate.cursor : undefined;
      const persisted = replyId && !sentCursor ? getChatMessage(chatId,replyId,owner) : undefined;
      const cursor = sentCursor
        ? {partIndex:sentCursor.partIndex, ...(sentCursor.textOffset !== undefined ? {textOffset:sentCursor.textOffset} : {})} : persisted?.role === "assistant" ? transcriptEndCursor(persisted) : {partIndex:0};
      // Native tool boundaries and same-job continuations carry text. Supply only
      // registered handles, never file bytes or client-supplied paths.
      const author = btwInProjectChat(chatId,owner) ? (senderName || "Project member") : undefined;
      // Tell the agent who wrote it when the sender is not the run's starter.
      const spoken = author && btwFromProjectMember(chatId,owner,starter) ? `[From project member ${author}] ${text}` : text;
      const delivery = attachments.length ? spoken + "\n\nAttached files (use inspect_image with the ID for images, or authorized file tools for the path):\n" + JSON.stringify(attachments.map(a => ({id:a.id,name:a.name,mimeType:a.mimeType,path:resolveUploadPath(chatId,a.storedName,owner)}))) : spoken;
      const message = appendIndexedMessageInTransaction(chatId,{id,role:"user",content,
        ...(author ? {authorId:owner, authorName:author} : {}),
        ...(attachments.length ? {attachments} : {}),
        ...(replyId ? {btwReplyId:replyId, btwCursor:cursor} : {})},owner);
      if (!message) throw new Error("Could not save the interjection.");
      db.prepare("INSERT INTO run_context_notes(job_id,request_id,text,position) VALUES(?,?,?,?)")
        .run(jobId,inlineRequestKey(key),delivery,row.n);
      return {status:"accepted" as const,message,inserted:true as const};
    });
    committed = "inserted" in result;
    return result;
  } finally {
    if (!committed) for (const attachment of attachments) {
      try { unlinkSafeFile(path.join(chatUploadDir(chatId,owner),attachment.storedName)); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    }
  }
}

import { getChatMetadata } from "@/server/db/db-store";
import { getDatabase } from "@/server/db/sqlite";
import { projectIsShared } from "@/server/projects/project-access";
import { formatBtwContext } from "@/shared/contracts/btw-context.mjs";

// A namespace distinguishes durable user messages from older, ephemeral context notes.
export const inlineRequestKey = (id: string) => "inline:" + id;
export const inlineMessageId = (job: string, id: string) => "btw:" + job + ":" + id;
/**
 * /btw may enter a chat the user can write to: their own private chat, or a
 * chat of a project they belong to (any member may write into any running
 * agent there). getChatMetadata enforces ownership/membership; incognito,
 * archived, publicly shared and automation chats stay excluded.
 */
export function btwSource(chatId: string, userId: string) {
  const chat = getChatMetadata(chatId, userId);
  return Boolean(chat && !chat.incognito && !chat.archived && !chat.share?.active && !chat.automationRunId);
}
/** Project chats label every user message with its author, like normal sends. */
export function btwInProjectChat(chatId: string, senderId: string) {
  return Boolean(getChatMetadata(chatId, senderId)?.projectId);
}
/** A sender other than the run's starter in a shared project chat. */
export function btwFromProjectMember(chatId: string, senderId: string, runOwnerId: string) {
  const chat = getChatMetadata(chatId, senderId);
  return Boolean(chat?.projectId && senderId !== runOwnerId && projectIsShared(chat.projectId));
}
export type InboxRow = { requestId: string; text: string };
export function inboxPrompt(rows: InboxRow[]) {
  return formatBtwContext(rows.filter(r => !r.requestId.startsWith("inline:")).map(r => r.text),
    rows.filter(r => r.requestId.startsWith("inline:")).map(r => r.text));
}
/** Caller owns the completion transaction. Old --context notes never trigger a continuation. */
export function takeUnseenInlineAtCompletion(jobId: string, chatId: string, owner?: string) {
  const db = getDatabase();
  const rows = db.prepare(`SELECT request_id AS requestId,text FROM run_context_notes
    WHERE job_id=? AND offered_to_native=0 AND request_id LIKE 'inline:%' ORDER BY position`).all(jobId) as InboxRow[];
  if (!rows.length || !owner || !btwSource(chatId, owner)) return;
  db.prepare("UPDATE run_context_notes SET offered_to_native=1 WHERE job_id=? AND offered_to_native=0 AND request_id LIKE 'inline:%'").run(jobId);
  return inboxPrompt(rows);
}

import { createHash } from "node:crypto";
import { getDatabase } from "@/server/db/sqlite";
import { hasMetisSubchatOriginSql, METIS_SUBCHAT_JOB_SQL } from "@/server/db/subchat-provenance";

export type SubchatMessageEvent = {
  ownerId: string;
  parentChatId: string;
  childChatId: string;
  messageId: string;
  contentHash: string;
};

/** Only Metis-generated delegation jobs establish parentage. Aliased to the outer chat_list row. */
export const ownedSubchatParentSql = `(SELECT p.id
  FROM jobs j JOIN chat_list p ON p.id = json_extract(j.data, '$.parentChatId')
  WHERE j.chat_id = chat_list.id AND j.user_id = chat_list.owner_id
    AND p.owner_id = chat_list.owner_id AND p.id <> chat_list.id
    AND p.incognito = 0 AND chat_list.incognito = 0
    AND ${METIS_SUBCHAT_JOB_SQL}
    AND NOT EXISTS (SELECT 1 FROM deleted_chats WHERE id = p.id)
  ORDER BY j.rowid LIMIT 1)`;

export function isMetisSubchat(chatId: string) {
  return Boolean(getDatabase().prepare(`SELECT 1 FROM chat_list
    WHERE id = ? AND ${hasMetisSubchatOriginSql("chat_list")}`).get(chatId));
}

/** Descendants of already authorized sidebar rows; private children stay private. */
export function listOwnedSubchatChildIds(ownerId: string, parentIds: string[], projectId?: string) {
  if (!parentIds.length) return [];
  return getDatabase().prepare(`
    SELECT DISTINCT c.id FROM jobs j JOIN chat_list c ON c.id = j.chat_id
    WHERE j.user_id = ? AND c.owner_id = j.user_id AND c.incognito = 0 AND c.archived = 0
      AND json_extract(j.data, '$.parentChatId') IN (${parentIds.map(() => "?").join(",")})
      AND json_type(j.data, '$.parentJobId') = 'text'
      AND json_type(j.data, '$.subagentDedupeId') = 'text'
      AND coalesce(json_extract(j.data, '$.incognito'), 0) = 0
      AND (? IS NULL OR c.project_id IS NULL OR c.project_id = ?)
    ORDER BY c.pinned DESC, coalesce(c.last_message_sent, c.created_at) DESC, c.id DESC LIMIT 100`)
    .all(ownerId, ...parentIds, projectId ?? null, projectId ?? null)
    .map(row => String(row.id));
}

export function recordNormalSubchatUserTurn(ownerId: string | undefined, chatId: string, messageId: string, message: string) {
  if (!ownerId) return;
  const row = getDatabase().prepare(`SELECT ${ownedSubchatParentSql} AS parentChatId
    FROM chat_list WHERE id = ? AND owner_id = ? AND project_id IS NULL AND incognito = 0`)
    .get(chatId, ownerId) as { parentChatId: string | null } | undefined;
  if (!row?.parentChatId) return;
  getDatabase().prepare(`INSERT OR IGNORE INTO subchat_message_events
    (message_id, owner_id, parent_chat_id, child_chat_id, content_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)`)
    .run(messageId, ownerId, row.parentChatId, chatId, createHash("sha256").update(message).digest("hex"), new Date().toISOString());
}

export function subchatMessageEvent(ownerId: string, childChatId: string, messageId: string) {
  return getDatabase().prepare(`SELECT parent_chat_id AS parentChatId, content_hash AS contentHash
    FROM subchat_message_events WHERE message_id = ? AND child_chat_id = ? AND owner_id = ?`)
    .get(messageId, childChatId, ownerId) as { parentChatId: string; contentHash: string } | undefined;
}

export function recordSubchatMessageEvent(event: SubchatMessageEvent) {
  getDatabase().prepare(`INSERT INTO subchat_message_events
    (message_id, owner_id, parent_chat_id, child_chat_id, content_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)`)
    .run(event.messageId, event.ownerId, event.parentChatId, event.childChatId, event.contentHash, new Date().toISOString());
}

/** Delegation's hidden archive state must not block an explicitly queued user message.
 * Never reopen an ordinary archive or bypass a deleted/moved chat. */
export function canDrainArchivedSubchat(ownerId: string | undefined, chatId: string, messageId?: string) {
  if (!ownerId || !messageId) return false;
  return Boolean(getDatabase().prepare(`
    SELECT 1 FROM subchat_message_events e
    JOIN chat_list c ON c.id = e.child_chat_id AND c.owner_id = e.owner_id
    JOIN chat_list p ON p.id = e.parent_chat_id AND p.owner_id = e.owner_id
    WHERE e.message_id = ? AND e.child_chat_id = ? AND e.owner_id = ?
      AND c.project_id IS NULL AND c.incognito = 0 AND p.incognito = 0
      AND NOT EXISTS (SELECT 1 FROM deleted_chats WHERE id IN (c.id, p.id))
    LIMIT 1`).get(messageId, chatId, ownerId));
}

export function recentSubchatMessageEvents(ownerId: string, parentChatId: string, since: string) {
  return getDatabase().prepare(`
    SELECT c.id AS chatId, c.title, max(e.created_at) AS receivedAt, count(*) AS count
    FROM subchat_message_events e JOIN chat_list c ON c.id = e.child_chat_id
    WHERE e.owner_id = ? AND e.parent_chat_id = ? AND e.created_at >= ?
      AND c.owner_id = e.owner_id AND c.incognito = 0 AND c.project_id IS NULL
      AND NOT EXISTS (SELECT 1 FROM deleted_chats WHERE id IN (c.id, e.parent_chat_id))
    GROUP BY c.id ORDER BY receivedAt DESC LIMIT 5`)
    .all(ownerId, parentChatId, since) as { chatId: string; title: string; receivedAt: string; count: number }[];
}

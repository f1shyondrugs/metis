import { getDatabase } from "@/server/db/sqlite";

export type SubchatMessageEvent = {
  ownerId: string;
  parentChatId: string;
  childChatId: string;
  messageId: string;
  contentHash: string;
};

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

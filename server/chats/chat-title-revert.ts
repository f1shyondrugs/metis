import { getDatabase } from "@/server/db/sqlite";
import type { Chat } from "@/server/db/types";

type Title = Pick<Chat, "id" | "title" | "titleSource">;
type Snapshot = {
  id: number;
  turn_message_id: string;
  before_title: string;
  before_source: Chat["titleSource"] | null;
  after_title: string;
};

/** Called within the same write transaction as the title mutation. */
export function recordChatTitleChange(before: Title, after: Title, turnMessageId?: string) {
  const db = getDatabase();
  if (!turnMessageId) {
    // A manual rename (or an unanchored change) is a new baseline, not a
    // change that can be undone by deleting a turn.
    db.prepare("DELETE FROM chat_title_revert_snapshots WHERE chat_id = ?").run(before.id);
    return;
  }
  db.prepare(`
    INSERT INTO chat_title_revert_snapshots
      (chat_id, turn_message_id, before_title, before_source, after_title)
    VALUES (?, ?, ?, ?, ?)
  `).run(before.id, turnMessageId, before.title, before.titleSource ?? null, after.title);
}

/** Rewind the contiguous suffix of agent title edits in discarded turns. */
export function revertChatTitle(chat: Chat, targetIndex: number, keepMessage: boolean) {
  // Keeping a user prompt still discards the run it started. Keeping an
  // assistant message protects that turn's title; removing it rewinds the turn.
  let start = targetIndex;
  if (!keepMessage) {
    while (start > 0 && chat.messages[start].role !== "user") start--;
  } else if (chat.messages[start].role !== "user") {
    start++;
  }
  const discardedTurns = new Set(chat.messages.slice(start).filter(m => m.role === "user").map(m => m.id));
  const db = getDatabase();
  const snapshots = db.prepare(`
    SELECT id, turn_message_id, before_title, before_source, after_title
    FROM chat_title_revert_snapshots WHERE chat_id = ? ORDER BY id DESC
  `).all(chat.id) as Snapshot[];

  let oldestReverted: number | undefined;
  for (const snapshot of snapshots) {
    // Do not guess across legacy/untracked writes or a retained turn.
    if (!discardedTurns.has(snapshot.turn_message_id)
      || chat.titleSource !== "agent" || chat.title !== snapshot.after_title) break;
    chat.title = snapshot.before_title;
    if (snapshot.before_source) chat.titleSource = snapshot.before_source;
    else delete chat.titleSource;
    oldestReverted = snapshot.id;
  }
  if (oldestReverted !== undefined) {
    db.prepare("DELETE FROM chat_title_revert_snapshots WHERE chat_id = ? AND id >= ?")
      .run(chat.id, oldestReverted);
  }
}

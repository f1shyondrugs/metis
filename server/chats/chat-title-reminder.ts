import type { Chat } from "@/server/db/store";
import { agentMayRetitle } from "@/server/chats/chat-metadata-prompt";
import { getDatabase } from "@/server/db/sqlite";

/**
 * A short note placed at the end of the user's turn (never in the system
 * prompt, so provider prompt caches stay valid) that tells the agent what the
 * chat is currently called. A system-prompt rule alone is followed
 * unreliably, especially in long chats, because the agent never sees the
 * current title.
 *
 * Purely state based: a title still on its automatic default is flagged every
 * turn; a title the agent set earlier is re-checked every
 * CHAT_TITLE_CHECK_EVERY user turns so it keeps following the conversation.
 */
export const CHAT_TITLE_CHECK_EVERY = 6;

type ReminderChat = Pick<Chat, "title" | "titleSource" | "agentTitleLocked" | "incognito" | "automationId"> & {
  messages?: ReadonlyArray<{ role?: string; questionAnswer?: unknown }>;
};

/** Delegated sub-chats are named by the agent that created them. */
export function isDelegatedSubchat(chatId: string) {
  try {
    return Boolean(getDatabase().prepare("SELECT 1 FROM metis_subchat_edges WHERE child_id=?").get(chatId));
  } catch {
    return false;
  }
}

export function userTurnCount(chat: Pick<ReminderChat, "messages">) {
  return (chat.messages ?? []).filter((message) => message.role === "user" && !message.questionAnswer).length;
}

export function chatTitleReminder(chat: ReminderChat, options: { incognito?: boolean; delegated?: boolean } = {}): string {
  if (options.incognito || chat.incognito || !agentMayRetitle(chat)) return "";
  // Delegated sub-chats and automation runs are named by whoever created them.
  if (options.delegated || chat.automationId) return "";
  const title = JSON.stringify(String(chat.title ?? "").replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 80));
  if (chat.titleSource !== "agent") {
    return `[Metis chat note, not from the user] This chat is still titled ${title}, the automatic default. In this turn, before you answer, call update_chat_title with a 2-6 word label for what the chat is about, in the user's language (not the first prompt). Do not mention it.`;
  }
  const turns = userTurnCount(chat);
  if (turns > 0 && turns % CHAT_TITLE_CHECK_EVERY === 0) {
    return `[Metis chat note, not from the user] Current chat title: ${title}. If the conversation has moved on so that it no longer describes what the chat is mainly about now, call update_chat_title with a new 2-6 word label before you answer; otherwise leave it. Do not mention it.`;
  }
  return "";
}

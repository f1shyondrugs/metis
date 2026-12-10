import type { Chat } from "@/server/db/types";

/** The user locked the title (or renamed it themselves): the agent must not change it. */
export function agentMayRetitle(chat: Pick<Chat, "agentTitleLocked" | "titleSource">) {
  return !(chat.agentTitleLocked === true
    || (chat.agentTitleLocked === undefined && chat.titleSource === "user"));
}

/** Shared metadata policy for Cursor and every alternative provider runtime. */
export function chatMetadataPrompt(
  chat: Pick<Chat, "agentTitleLocked" | "titleSource" | "incognito">,
  incognito = false,
): string {
  if (incognito || chat.incognito) return "";
  const locked = !agentMayRetitle(chat);
  const metadata = locked
    ? "The user locked this chat title. Do not call update_chat_title. Continue maintaining 3-8 concise, non-sensitive search terms with update_chat_keywords using mode=add."
    : "Keep the chat title and keywords accurate. Once the topic is clear, silently call update_chat_title with a 2-6 word label in the user's language (not the first prompt) and update_chat_keywords with 3-8 concise, non-sensitive search terms using mode=add; do this before finishing the first response. A long chat's title must follow what it is about now, not only its first message: whenever the main topic shifts, call update_chat_title again. Short Metis chat notes at the end of a user message tell you the current title when it needs attention. Do not mention this metadata maintenance in the main response. Use search_chats when you need to locate an earlier chat by title, keyword, or message content.";
  return metadata + " When the user starts work that clearly belongs to an existing project, use list_projects to resolve the destination and move_chat_to_project to organize this chat. Use the returned ID; do not create a project or move unrelated chats. If the user explicitly asks to organize other chats, use list_chat_titles when available; only move owned, inactive regular chats to private projects or No Project. Do not copy lists of private chat metadata into public artifacts. Ask only if the destination remains ambiguous. Moving to a shared project shares this transcript with its members; do that only when the user has identified that shared destination. Project instructions and memory policy refresh on the next turn after a move.";
}

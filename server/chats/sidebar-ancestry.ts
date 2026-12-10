import { listChatsForUser } from "@/server/db/db-store";
import type { ChatIndexEntry } from "@/server/db/types";

/** Verify every private edge before returning any part of the path. Root owns display scope. */
export function sidebarAncestry(userId: string, id: string, projectId?: string) {
  const path: ChatIndexEntry[] = [];
  const seen = new Set<string>();
  while (id && !seen.has(id) && seen.size < 32) {
    seen.add(id);
    const [chat] = listChatsForUser(userId, { sidebar: true, chatIds: [id], projectId })
      .concat(projectId ? listChatsForUser(userId, { sidebar: true, chatIds: [id], projectId: null }) : []);
    if (!chat) return [];
    if (!chat.isSubchat) {
      if (projectId && chat.projectId !== projectId) return [];
      return [...path, chat].reverse();
    }
    const child = chat;
    if (!child?.parentChatId) return [];
    path.push(child);
    id = child.parentChatId;
  }
  return [];
}

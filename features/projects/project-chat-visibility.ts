/** Sidebar visibility only: project chats remain available to search and direct links. */
export function filterProjectChats<T extends { id?: string; parentChatId?: string; projectId?: string | null; archived?: boolean }>(
 chats: readonly T[],
 projects: readonly { id: string; hideChatsFromAll?: boolean }[],
 activeProjectId?: string | null,
): T[] {
 const hiddenProjects = new Set(projects.filter(project => project.hideChatsFromAll === true).map(project => project.id));
 const byId = new Map(chats.flatMap(chat => chat.id ? [[chat.id, chat] as const] : []));
 const scope = (chat: T): string | null => {
  let current = chat;
  for (let depth = 0; depth < 5; depth++) {
   if (current.projectId) return current.projectId;
   const parent = current.parentChatId && byId.get(current.parentChatId);
   if (!parent || parent.archived) return null;
   current = parent;
  }
  return null;
 };
 return chats.filter(chat => {
  const projectId = scope(chat);
  return !chat.archived && (activeProjectId ? projectId === activeProjectId : !projectId || !hiddenProjects.has(projectId));
 });
}

/** Show top-level chats and expand only the active chat and its ancestors.
 * Child rows remain in the index for search and direct navigation. */
export function flattenSidebarChatTree<T extends { id: string; parentChatId?: string }>(chats: T[], activeId: string | null) {
  const byId = new Map(chats.map(chat => [chat.id, chat]));
  const activePath = new Set<string>();
  let current = activeId ?? undefined;
  while (current && !activePath.has(current)) {
    activePath.add(current);
    const parent = byId.get(current)?.parentChatId;
    current = parent && byId.has(parent) ? parent : undefined;
  }
  const children = new Map<string, T[]>();
  const roots: T[] = [];
  for (const chat of byId.values()) {
    const parent = chat.parentChatId;
    if (parent && parent !== chat.id && byId.has(parent)) {
      const siblings = children.get(parent) ?? [];
      siblings.push(chat);
      children.set(parent, siblings);
    } else roots.push(chat);
  }
  const seen = new Set<string>();
  const result: { chat: T; depth: number }[] = [];
  function visit(chat: T, depth: number) {
    if (seen.has(chat.id)) return;
    seen.add(chat.id);
    if (!chat.parentChatId || activePath.has(chat.id) || activePath.has(chat.parentChatId)) {
      result.push({ chat, depth });
    }
    // The delegate API limits depth; this also caps malformed legacy relationships.
    if (depth < 8) for (const child of children.get(chat.id) ?? []) visit(child, depth + 1);
  }
  roots.forEach(chat => visit(chat, 0));
  for (const chat of byId.values()) visit(chat, 0);
  return result;
}

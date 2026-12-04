/** Group only chats the server returned in the current sidebar scope.
 * Missing parents, stale links and cycles must never make a chat unreachable. */
export function flattenSidebarChatTree<T extends { id: string; parentChatId?: string }>(chats: T[]) {
  const byId = new Map(chats.map(chat => [chat.id, chat]));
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
    result.push({ chat, depth });
    // The delegate API limits depth; this also caps malformed legacy relationships.
    if (depth < 8) for (const child of children.get(chat.id) ?? []) visit(child, depth + 1);
  }
  roots.forEach(chat => visit(chat, 0));
  for (const chat of byId.values()) visit(chat, 0);
  return result;
}

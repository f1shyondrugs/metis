type ChatRelation = { id: string; parentChatId?: string; isSubchat?: boolean };

/** The index supplies relationships only. Membership and order come from rendered buttons. */
export function sidebarChatCycleTarget(
  displayedIds: readonly string[], chats: readonly ChatRelation[], activeId: string | null, direction: -1 | 1,
): string | undefined {
  const byId = new Map(chats.map(chat => [chat.id, chat]));
  const active = activeId ? byId.get(activeId) : undefined;
  if (active?.isSubchat && !active.parentChatId) return;
  const peers = displayedIds.filter(id => {
    const chat = byId.get(id);
    return active?.parentChatId
      ? chat?.parentChatId === active.parentChatId
      : !chat?.parentChatId && !chat?.isSubchat;
  });
  if (!peers.length) return;
  const index = activeId === null ? -1 : peers.indexOf(activeId);
  const target = index < 0 ? peers[direction === 1 ? 0 : peers.length - 1]
    : peers[(index + direction + peers.length) % peers.length];
  return target === activeId ? undefined : target;
}

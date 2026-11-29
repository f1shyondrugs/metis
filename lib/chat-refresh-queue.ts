/** Coalesce notifications without losing changes committed during an active read. */
export function createChatRefreshQueue() {
  type Refresh = () => Promise<void>;
  const active = new Map<string, { next?: Refresh }>();
  return async (chatId: string, refresh: Refresh): Promise<void> => {
    const existing = active.get(chatId);
    if (existing) {
      existing.next = refresh;
      return;
    }
    const entry: { next?: Refresh } = { next: refresh };
    active.set(chatId, entry);
    try {
      while (entry.next) {
        const read = entry.next;
        entry.next = undefined;
        await read();
      }
    } finally {
      active.delete(chatId);
    }
  };
}

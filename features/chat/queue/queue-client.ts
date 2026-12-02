export type QueuePayloadItem<Reference, Attachment> = {
  id: string;
  text: string;
  assistantDeviceId?: string;
  uploadIds?: string[];
  referenceText?: string;
  references?: Reference[];
  attachments?: Attachment[];
};

export type ClientQueueItem<Reference, Attachment, LocalFile> =
  Omit<QueuePayloadItem<Reference, Attachment>, "attachments"> & {
    storedAttachments?: Attachment[];
    files: LocalFile[];
  };

/** Snapshots omit device origin; the dedicated autosave preserves it. Neither writes local files. */
export function serializeQueuedFollowUps<Reference, Attachment>(
  items: readonly ClientQueueItem<Reference, Attachment, unknown>[],
  target: "snapshot" | "autosave",
): QueuePayloadItem<Reference, Attachment>[] {
  return items.map(({ id, text, assistantDeviceId, referenceText, references, storedAttachments, uploadIds }) => ({
    id,
    text,
    ...(target === "autosave" && assistantDeviceId ? { assistantDeviceId } : {}),
    ...(referenceText ? { referenceText } : {}),
    ...(references?.length ? { references } : {}),
    ...(storedAttachments?.length ? { attachments: storedAttachments } : {}),
    ...(uploadIds?.length ? { uploadIds } : {}),
  }));
}

export function hydrateQueuedFollowUp<Reference, Attachment>(message: QueuePayloadItem<Reference, Attachment>) {
  return { ...message, files: [], storedAttachments: message.attachments };
}

/** Hide immediately, suppress stale live-sync echoes, and roll back failed deletes. */
export async function removeQueuedFollowUp(options: {
  chatId: string | null;
  messageId: string;
  removedIds: Set<string>;
  removeLocally: () => void;
  restoreLocally: () => void;
  retainDraftPreviews?: boolean;
  request?: typeof fetch;
}) {
  const { chatId, messageId, removedIds, removeLocally, restoreLocally } = options;
  if (removedIds.has(messageId)) return false;
  removedIds.add(messageId);
  removeLocally();
  if (!chatId) return true;
  try {
    const response = await (options.request ?? fetch)(
      `/api/chats/${encodeURIComponent(chatId)}/queue/${encodeURIComponent(messageId)}${options.retainDraftPreviews ? "?edit=1" : ""}`,
      { method: "DELETE", keepalive: true },
    );
    if (!response.ok) throw new Error("Could not remove queued message. Please try again.");
    return true;
  } catch (error) {
    removedIds.delete(messageId);
    restoreLocally();
    throw error;
  }
}

/**
 * Persist before yielding to React or a background timer. Ordinary saves do not
 * share the browser's 64 KiB keepalive budget with unload/visibility requests.
 * Lifecycle saves use keepalive only for small bodies and fall back if that
 * shared budget is already exhausted; stable queue IDs make the retry safe.
 */
export async function saveQueuedFollowUps<T extends { id: string; text: string }>(
  chatId: string,
  messages: ReadonlyArray<T>,
  options: { request?: typeof fetch; keepalive?: boolean } = {},
) {
  const body = JSON.stringify({ queuedMessages: messages });
  const keepalive = Boolean(options.keepalive && new TextEncoder().encode(body).byteLength < 60_000);
  const request = options.request ?? fetch;
  const send = (retain: boolean) => request(`/api/chats/${encodeURIComponent(chatId)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body,
    ...(retain ? { keepalive: true } : {}),
  });
  let response: Response;
  try {
    response = await send(keepalive);
  } catch (error) {
    if (!keepalive || !(error instanceof TypeError)) throw error;
    response = await send(false);
  }
  if (!response.ok) throw new Error("Could not save queued messages. Check your connection and try again.");
}

/** Queue ownership travels with its items, independent of navigation refs. */
export type ChatQueueState<T> = { chatId: string | null; messages: T[] };
export type ChatQueueUpdate<T> = T[] | ((current: T[]) => T[]);

export function updateChatQueue<T>(
  current: ChatQueueState<T>,
  chatId: string | null,
  update: ChatQueueUpdate<T>,
): ChatQueueState<T> {
  // Late acknowledgements/updaters from the outgoing chat cannot edit its successor.
  if (current.chatId !== chatId) return current;
  const messages = typeof update === "function" ? update(current.messages) : update;
  return messages === current.messages ? current : { chatId, messages };
}

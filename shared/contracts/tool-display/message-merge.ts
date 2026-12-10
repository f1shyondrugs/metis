// Merging streamed and stored chat messages.
export type MergeableChatMessage = {
  id: string;
  role?: string;
  streaming?: boolean;
  content?: string;
  thinking?: string;
  parts?: Array<{ type?: string; content?: string }>;
  tools?: unknown[];
  serverSequence?: number;
  createdAt?: string;
  eventsUrl?: string;
  eventOffset?: number;
  contentUrl?: string;
};

export function messageLiveWeight(message: MergeableChatMessage) {
  const parts = message.parts ?? [];
  return (
    (message.content?.length || 0) +
    (message.thinking?.length || 0) +
    parts.reduce((sum, part) => {
      if (part.type === "text" || part.type === "thinking") return sum + (part.content?.length || 0);
      return sum + 24;
    }, 0) +
    (message.tools?.length || 0) * 24
  );
}

export function adoptOptimisticAssistantId<T extends MergeableChatMessage>(current: T[], incoming: T[]) {
  const optimistic = [...current].reverse().find((message) => (
    message.role === "assistant" && message.streaming && message.id.startsWith("a-")
  ));
  if (!optimistic) return current;
  // A checkpoint can still contain only the previous turn while the new run
  // starts. Adopt an ID only after the matching submitted user message.
  const optimisticIndex = current.indexOf(optimistic);
  const prompt = current.slice(0, optimisticIndex).reverse().find((message) => message.role === "user");
  const promptIndex = prompt ? incoming.findIndex((message) => message.id === prompt.id && message.role === "user") : -1;
  if (promptIndex < 0) return current;
  const serverAssistant = incoming.slice(promptIndex + 1).find((message) => message.role === "assistant");
  if (!serverAssistant || optimistic.id === serverAssistant.id) return current;
  return current.map((message) => (
    message.id === optimistic.id ? { ...message, id: serverAssistant.id } : message
  ));
}

/**
 * The live reader already knows the exact server id while the list can still
 * hold its optimistic placeholder (the rename has not been applied yet). Rename
 * the placeholder to exactly that id once a checkpoint contains it, so the
 * stored answer and the placeholder never render as two messages.
 */
function adoptStreamedAssistantId<T extends MergeableChatMessage>(current: T[], incoming: T[], id: string) {
  if (current.some((message) => message.id === id)) return current;
  if (!incoming.some((message) => message.id === id && message.role === "assistant")) return current;
  const optimistic = [...current].reverse().find((message) => (
    message.role === "assistant" && message.streaming && message.id.startsWith("a-")
  ));
  if (!optimistic) return current;
  return current.map((message) => (message.id === optimistic.id ? { ...message, id } : message));
}

export function mergeChatMessages<T extends MergeableChatMessage>(current: T[], incoming: T[], streamedAssistantId?: string) {
  // A live reader receives the exact assistantId. Guessing from message
  // order can adopt an unrelated assistant message (e.g. an automation),
  // so with a known id only that exact id is adopted.
  const live = streamedAssistantId
    ? adoptStreamedAssistantId(current, incoming, streamedAssistantId)
    : adoptOptimisticAssistantId(current, incoming);
  const byId = new Map(live.map((message) => [message.id, message]));
  const visibleIds = new Set(byId.keys());
  const insertBefore = new Map<string, string[]>();
  let unseen: string[] = [];
  let lastAnchor: string | undefined;
  incoming.forEach((message) => {
    const existing = byId.get(message.id);
    if (visibleIds.has(message.id)) {
      if (unseen.length) {
        insertBefore.set(message.id, unseen);
        unseen = [];
      }
      lastAnchor = message.id;
    } else if (!existing) {
      unseen.push(message.id);
    }
    if (!existing) {
      byId.set(message.id, message);
      return;
    }
    // An owning SSE reader can still replay text already present in a newer
    // checkpoint. Keep the streamed body until that reader releases ownership.
    if (streamedAssistantId && (existing.id === streamedAssistantId || existing.streaming)) return;
    if (existing.streaming) {
      const incomingWeight = messageLiveWeight(message);
      const existingWeight = messageLiveWeight(existing);
      byId.set(
        message.id,
        incomingWeight > existingWeight
          ? { ...existing, ...message, streaming: true }
          : { ...message, ...existing, streaming: true },
      );
      return;
    }
    // A compact poll must not collapse text the reader explicitly expanded.
    // Match event positions as well as text prefixes so tools still receive
    // their current status and changed text is never overwritten.
    if (!existing.contentUrl && message.contentUrl && existing.content?.startsWith(message.content || "")) {
      const offset = (message.eventOffset || 0) - (existing.eventOffset || 0);
      message = {
        ...message,
        content: existing.content,
        thinking: existing.thinking?.startsWith(message.thinking || "") ? existing.thinking : message.thinking,
        contentUrl: undefined,
        parts: message.parts?.map((part, index) => {
          const loaded = existing.parts?.[offset + index];
          return (part.type === "text" || part.type === "thinking") && loaded?.type === part.type
            && loaded.content?.startsWith(part.content || "")
            ? { ...part, content: loaded.content, contentUrl: undefined }
            : part;
        }),
      };
    }
    // Retain explicitly loaded earlier activity when a checkpoint supplies only
    // the compact tail. An older offset is stable while new events append.
    if(existing.eventOffset!==undefined && message.eventOffset!==undefined && existing.eventOffset<message.eventOffset && message.eventOffset-existing.eventOffset<=(existing.parts?.length || 0)){
      const count=message.eventOffset-existing.eventOffset;
      byId.set(message.id,{...message,parts:[...(existing.parts || []).slice(0,count),...(message.parts || [])],tools:[...new Map([...(existing.tools || []),...(message.tools || [])].map(tool=>[(tool as {id:string}).id,tool])).values()],eventsUrl:existing.eventsUrl,eventOffset:existing.eventOffset});
    }else byId.set(message.id, message);
  });
  // Keep the relative order of messages already on screen. SSE sequences
  // restart each run, and server timestamps can replace optimistic timestamps
  // independently for the prompt and the answer. Use checkpoint order only
  // to insert newly discovered messages alongside matching IDs.
  const ordered: string[] = [];
  let emittedTail = false;
  for (const id of visibleIds) {
    for (const before of insertBefore.get(id) || []) ordered.push(before);
    ordered.push(id);
    if (id === lastAnchor) {
      for (const remaining of unseen) ordered.push(remaining);
      emittedTail = true;
    }
  }
  if (!emittedTail) for (const remaining of unseen) ordered.push(remaining);
  return ordered.map(id => byId.get(id)!);
}

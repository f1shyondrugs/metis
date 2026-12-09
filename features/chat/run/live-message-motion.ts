import { STREAM_FADE_MS } from "@/shared/editor/streaming-text";

export type MotionMessage = {
  id: string; role: string; content?: string;
  tools?: Array<{ id: string }>;
  parts?: Array<{ type: string; id?: string }>;
};
type SeenMessage = { content: string; toolIds: Set<string>; source?: MotionMessage };
export type LiveMessageMotion = {
  chatId: string | null; wasLoading: boolean;
  seen: Map<string, SeenMessage>;
  messageBirths: Map<string, number>;
  toolBirths: Map<string, number>;
};

// Messages are immutable snapshots; cache their tool IDs so long transcripts
// do not rebuild every set on each unrelated shell render.
const toolIdCache = new WeakMap<MotionMessage, { tools: MotionMessage["tools"]; parts: MotionMessage["parts"]; ids: Set<string> }>();
function toolIds(message: MotionMessage) {
  const cached = toolIdCache.get(message);
  if (cached && cached.tools === message.tools && cached.parts === message.parts) return cached.ids;
  const ids = new Set([...(message.tools || []).map((tool) => tool.id),
    ...(message.parts || []).filter((part) => part.type === "tool").map((part) => part.id || "")].filter(Boolean));
  toolIdCache.set(message, { tools: message.tools, parts: message.parts, ids });
  return ids;
}
const sameSnapshot = (before: SeenMessage | undefined, message: MotionMessage) => Boolean(before?.source === message
  && before.content === (message.content || ""));
export function toolMotionKey(messageId: string, toolId: string) { return messageId + ":" + toolId; }

export function initialLiveMessageMotion(chatId: string | null, messages: readonly MotionMessage[], loading = false): LiveMessageMotion {
  return { chatId, wasLoading: loading,
    seen: new Map(messages.slice(-512).map((message) => [message.id, { content: message.content || "", toolIds: toolIds(message), source: message }])),
    messageBirths: new Map(), toolBirths: new Map() };
}

/** Track actual arrivals; loaded history, user sends and tool status changes are inert. */
export function advanceLiveMessageMotion(previous: LiveMessageMotion, chatId: string | null, messages: readonly MotionMessage[], now: number, loading = false): LiveMessageMotion {
  const recent = messages.slice(-512);
  if (previous.chatId !== chatId || loading || previous.wasLoading) {
    const unchanged = previous.chatId === chatId && previous.wasLoading === loading && previous.seen.size === recent.length
      && recent.every((message) => {
        const before = previous.seen.get(message.id);
        if (sameSnapshot(before, message)) return true;
        const ids = toolIds(message);
        return before?.content === (message.content || "") && before.toolIds.size === ids.size && [...ids].every((id) => before.toolIds.has(id));
      });
    return unchanged ? previous : initialLiveMessageMotion(chatId, messages, loading);
  }
  // Fast path: an unrelated render with the same message snapshots and no
  // expiring fades allocates nothing.
  const expired = (births: Map<string, number>) => { for (const born of births.values()) if (now - born >= STREAM_FADE_MS) return true; return false; };
  if (previous.seen.size === recent.length && !expired(previous.messageBirths) && !expired(previous.toolBirths)
    && recent.every((message) => sameSnapshot(previous.seen.get(message.id), message))) return previous;
  const lastKnown = recent.findLastIndex((message) => previous.seen.has(message.id));
  const seen = new Map(previous.seen);
  const messageBirths = new Map([...previous.messageBirths].filter(([, born]) => now - born < STREAM_FADE_MS));
  const toolBirths = new Map([...previous.toolBirths].filter(([, born]) => now - born < STREAM_FADE_MS));
  let changed = messageBirths.size !== previous.messageBirths.size || toolBirths.size !== previous.toolBirths.size;
  recent.forEach((message, index) => {
    const before = previous.seen.get(message.id);
    if (sameSnapshot(before, message)) return;
    const content = message.content || "";
    const ids = toolIds(message);
    const textChanged = !before || before.content !== content;
    const newTools = [...ids].filter((id) => !before?.toolIds.has(id));
    if (!textChanged && !newTools.length && ids.size === before?.toolIds.size) {
      // Same visible state in a new snapshot: remember it for the fast path.
      seen.set(message.id, { content, toolIds: ids, source: message });
      return;
    }
    changed = true;
    seen.set(message.id, { content, toolIds: ids, source: message });
    const appended = before ? content.length > before.content.length && content.startsWith(before.content) : index > lastKnown;
    const arriving = Boolean(before) || index > lastKnown;
    if (message.role === "assistant" && arriving) {
      if (appended && content) messageBirths.set(message.id, now);
      for (const id of newTools) toolBirths.set(toolMotionKey(message.id, id), now);
    }
  });
  if (!changed) return previous;
  const visibleIds = new Set(recent.map((message) => message.id));
  for (const id of seen.keys()) if (!visibleIds.has(id)) seen.delete(id);
  return { chatId, wasLoading: false, seen, messageBirths, toolBirths };
}

const MAX_RECORDS = 10_000;
const MAX_MESSAGES = 500;
const MAX_MESSAGE_BYTES = 32 * 1024;
const MAX_TEXT_BYTES = 512 * 1024;
const sessionUuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/iu;
const encoder = new TextEncoder();

type Message = { role: "user" | "assistant"; text: string };
const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/** Recognize getSessionMessages() JSON, not raw Claude Code rollouts or account archives. */
export function projectClaudeSessionTranscript(input: unknown): { title: string; messages: Message[] } | null {
  if (!Array.isArray(input) || !input.length || input.length > MAX_RECORDS) return null;
  let session: string | undefined;
  let totalBytes = 0;
  const seen = new Set<string>();
  const messages: Message[] = [];

  for (const entry of input) {
    if (!isRecord(entry)) return null;
    const { type, session_id: id, uuid, message, parent_agent_id, parent_tool_use_id } = entry;
    if (typeof id !== "string" || !sessionUuid.test(id) || (session && session !== id) ||
        typeof uuid !== "string" || !uuid || uuid.length > 128 || seen.has(uuid) ||
        (type !== "user" && type !== "assistant" && type !== "system")) return null;
    session = id;
    seen.add(uuid);
    // Older SDK results may omit the parent markers. Explicit nested records are never included.
    if (type === "system" || parent_agent_id != null || parent_tool_use_id != null) continue;
    if (!isRecord(message) || message.role !== type) return null;

    let text: string;
    if (typeof message.content === "string") {
      text = message.content;
    } else if (Array.isArray(message.content)) {
      const blocks: string[] = [];
      for (const block of message.content) {
        if (!isRecord(block) || typeof block.type !== "string") return null;
        if (block.type !== "text") continue; // Never traverse tools, metadata, reasoning or images.
        if (typeof block.text !== "string") return null;
        if (block.text.trim()) blocks.push(block.text);
      }
      text = blocks.join("\n\n");
    } else return null;
    if (!text.trim()) continue;
    const size = encoder.encode(text).byteLength;
    totalBytes += size;
    if (messages.length >= MAX_MESSAGES || size > MAX_MESSAGE_BYTES || totalBytes > MAX_TEXT_BYTES) return null;
    messages.push({ role: type, text });
  }
  return messages.length ? { title: "Claude Code transcript", messages } : null;
}

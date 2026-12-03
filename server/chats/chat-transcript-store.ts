import { randomUUID } from "node:crypto";
import { encodeImportedChatText, IMPORTED_CHAT_TEXT_ENCODING, MAX_TRANSCRIPT_JSON_BYTES, type PortableChatTranscript } from "@/features/chat/session/chat-transcript";
import { createChat, saveChat } from "@/server/db/db-store";

export async function readTranscriptJson(req: Request): Promise<unknown> {
  const reader = req.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_TRANSCRIPT_JSON_BYTES) {
        void reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(value);
    }
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks, size)));
  } catch { return null; }
  finally { reader.releaseLock(); }
}

/** Called inside the caller’s transaction, alongside any one-time authorization. */
export function savePrivateTranscript(ownerId: string, data: PortableChatTranscript) {
  const createdAt = new Date().toISOString();
  const messages = data.messages.map(({ role, text }) => ({
    id: randomUUID(), role, createdAt, content: encodeImportedChatText(text), importedTextEncoding: IMPORTED_CHAT_TEXT_ENCODING,
  }));
  const chat = createChat(data.title, undefined, ownerId);
  saveChat({ ...chat, messages, lastMessageSent: createdAt, runStatus: "idle" });
  return chat.id;
}

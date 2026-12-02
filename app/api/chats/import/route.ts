import { randomUUID } from "node:crypto";
import { getAuthenticatedUserId } from "@/server/auth/auth";
import { browserLoginSameOrigin } from "@/server/workspaces/browser-login-client";
import { chatTranscriptSchema, encodeImportedChatText, IMPORTED_CHAT_TEXT_ENCODING, MAX_TRANSCRIPT_JSON_BYTES } from "@/features/chat/session/chat-transcript";
import { createChat, saveChat } from "@/server/db/db-store";
import { transaction } from "@/server/db/sqlite";

export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store" };
const fail = (message: string, status: number) => Response.json({ error: message }, { status, headers });

async function readTranscript(req: Request) {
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
        await reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(value);
    }
    const raw: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks, size)));
    return chatTranscriptSchema.safeParse(raw);
  } catch { return null; }
  finally { reader.releaseLock(); }
}

export async function POST(req: Request) {
  const ownerId = await getAuthenticatedUserId(req);
  if (!ownerId) return fail("Unauthorized", 401);
  if (!browserLoginSameOrigin(req)) return fail("Forbidden origin", 403);
  if (!req.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return fail("Expected JSON", 415);
  if (Number(req.headers.get("content-length")) > MAX_TRANSCRIPT_JSON_BYTES) return fail("Transcript is too large", 413);
  const transcript = await readTranscript(req);
  if (!transcript?.success) return fail("Invalid or oversized text transcript.", 400);
  const { data } = transcript;
  try {
    const createdAt = new Date().toISOString();
    const messages = data.messages.map(({ role, text }) => ({
      id: randomUUID(), role, createdAt, content: encodeImportedChatText(text), importedTextEncoding: IMPORTED_CHAT_TEXT_ENCODING,
    }));
    const id = transaction(() => {
      const chat = createChat(data.title, undefined, ownerId);
      saveChat({ ...chat, messages, lastMessageSent: createdAt, runStatus: "idle" });
      return chat.id;
    });
    return Response.json({ chatId: id }, { status: 201, headers });
  } catch { return fail("Could not import this transcript.", 500); }
}

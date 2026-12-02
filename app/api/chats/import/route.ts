import { getAuthenticatedUserId } from "@/server/auth/auth";
import { browserLoginSameOrigin } from "@/server/workspaces/browser-login-client";
import { chatTranscriptSchema, MAX_TRANSCRIPT_JSON_BYTES } from "@/features/chat/session/chat-transcript";
import { readTranscriptJson, savePrivateTranscript } from "@/server/chats/chat-transcript-store";
import { transaction } from "@/server/db/sqlite";

export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store" };
const fail = (message: string, status: number) => Response.json({ error: message }, { status, headers });

export async function POST(req: Request) {
  const ownerId = await getAuthenticatedUserId(req);
  if (!ownerId) return fail("Unauthorized", 401);
  if (!browserLoginSameOrigin(req)) return fail("Forbidden origin", 403);
  if (!req.headers.get("content-type")?.toLowerCase().startsWith("application/json")) return fail("Expected JSON", 415);
  if (Number(req.headers.get("content-length")) > MAX_TRANSCRIPT_JSON_BYTES) return fail("Transcript is too large", 413);
  const transcript = chatTranscriptSchema.safeParse(await readTranscriptJson(req));
  if (!transcript.success) return fail("Invalid or oversized text transcript.", 400);
  try {
    const id = transaction(() => savePrivateTranscript(ownerId, transcript.data));
    return Response.json({ chatId: id }, { status: 201, headers });
  } catch { return fail("Could not import this transcript.", 500); }
}

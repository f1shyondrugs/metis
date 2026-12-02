import { z } from "zod";
import { chatTranscriptSchema, MAX_TRANSCRIPT_JSON_BYTES } from "@/features/chat/session/chat-transcript";
import { readTranscriptJson } from "@/server/chats/chat-transcript-store";
import { eligibleSetupTranscriptOwner, redeemSetupTranscriptCode } from "@/server/chats/setup-transcript-import";
import { consumeRateLimit } from "@/server/auth/rate-limit";
import { requestIsSecure } from "@/server/auth/request-network";

export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store" };
const fail = (error: string, status: number) => Response.json({ error }, { status, headers });
const batch = z.object({ chats: z.array(chatTranscriptSchema).min(1).max(16) }).strict();
const rejected = () => fail("Invalid or expired setup import code, or setup has ended.", 403);

export async function POST(req: Request) {
  if (!requestIsSecure(req)) return fail("HTTPS is required.", 403);
  const code = req.headers.get("authorization")?.match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1];
  const owner = code && eligibleSetupTranscriptOwner(code);
  if (!code || !owner) return rejected();
  if (!consumeRateLimit(`setup-chat-import:upload:${owner}`, 10, 60_000).allowed) return fail("Wait before attempting another import.", 429);
  if (req.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") return fail("Expected JSON.", 415);
  if (Number(req.headers.get("content-length")) > MAX_TRANSCRIPT_JSON_BYTES) return fail("Transcript batch is too large.", 413);
  const parsed = batch.safeParse(await readTranscriptJson(req));
  if (!parsed.success) return fail("Invalid or oversized transcript batch.", 400);
  try {
    const chatIds = redeemSetupTranscriptCode(code, parsed.data.chats);
    return chatIds ? Response.json({ chatIds }, { status: 201, headers }) : rejected();
  } catch { return fail("Could not import this batch. No chats were saved.", 500); }
}

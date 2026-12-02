import { getAuthenticatedUserId } from "@/server/auth/auth";
import { browserLoginSameOrigin } from "@/server/workspaces/browser-login-client";
import { consumeRateLimit } from "@/server/auth/rate-limit";
import { requestIsSecure } from "@/server/auth/request-network";
import { getSetupTranscriptOwnerId } from "@/server/auth/setup";
import { issueSetupTranscriptCode } from "@/server/chats/setup-transcript-import";

export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store" };
const fail = (error: string, status: number) => Response.json({ error }, { status, headers });

export async function POST(req: Request) {
  if (!requestIsSecure(req) || !browserLoginSameOrigin(req) || !req.headers.get("origin")?.startsWith("https://")) {
    return fail("Open Metis over HTTPS in the same browser to generate a code.", 403);
  }
  const owner = await getAuthenticatedUserId(req);
  if (!owner || getSetupTranscriptOwnerId() !== owner) return fail("Setup import is not available.", 403);
  if (!consumeRateLimit(`setup-chat-import:issue:${owner}`, 10, 60_000).allowed) return fail("Wait before generating a new code.", 429);
  const result = issueSetupTranscriptCode(owner);
  return result ? Response.json(result, { headers }) : fail("Setup import is not available.", 403);
}

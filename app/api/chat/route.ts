import { getAuthenticatedUser } from "@/server/auth/auth";
import { submitChatOffThread } from "@/server/chats/chat-page-loader";
import { BUSY_MESSAGE, reportSubmitFailure } from "@/server/chats/chat-submit-failure";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function POST(req: Request) {
  // Read-only session validation. All submission reads/writes run off-thread.
  const user = await getAuthenticatedUser(req);
  if (!user) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  let raw = "";
  try {
    raw = await req.text();
    const response = await submitChatOffThread({
      url: req.url, headers: Array.from(req.headers.entries()), body: raw,
    });
    return new Response(response.body, {
      status: response.status, statusText: response.statusText, headers: response.headers,
    });
  } catch (error) {
    // Never run a synchronous fallback or log request data/cookies.
    let body: { chatId?: unknown } | null = null;
    try { body = JSON.parse(raw); } catch { /* No chat ID available. */ }
    const chatId = typeof body?.chatId === "string" ? body.chatId.trim() : undefined;
    const { busy, code, correlationId } = reportSubmitFailure(error, { stage: "request", chatId, userId: user.id, body });
    if (busy) {
      return Response.json({ error: BUSY_MESSAGE, code, correlationId }, {
        status: 503, headers: { "Retry-After": "1" },
      });
    }
    return Response.json({ error: `Could not send message (${code}, reference ${correlationId})`, code, correlationId }, { status: 500 });
  }
}

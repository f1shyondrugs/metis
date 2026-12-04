import { getAuthenticatedUserId } from "@/server/auth/auth";
import { requestOriginAllowed } from "@/server/auth/request-network";
import { SubchatRequestError } from "@/server/chats/reusable-subchats";
import { deliverSubchatUserMessage } from "@/server/chats/subchat-user-messages";

export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store" };

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!requestOriginAllowed(req) || req.headers.get("sec-fetch-site") === "cross-site")
    return Response.json({ error: "Invalid origin." }, { status: 403, headers });
  const ownerId = await getAuthenticatedUserId(req);
  if (!ownerId) return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  const body = await req.json().catch(() => null);
  const parentChatId = typeof body?.parentChatId === "string" ? body.parentChatId.trim() : "";
  const message = typeof body?.message === "string" ? body.message.trim() : "";
  const requestId = typeof body?.requestId === "string" ? body.requestId.trim() : "";
  if (!parentChatId || parentChatId.length > 160 || !message || message.length > 100_000 || !/^[\w-]{1,120}$/.test(requestId))
    return Response.json({ error: "Invalid message or chat." }, { status: 400, headers });
  const { id } = await params;
  try {
    const result = deliverSubchatUserMessage({ ownerId, parentChatId, chatId: id, message, requestId });
    return Response.json(result, { status: 202, headers });
  } catch (error) {
    if (error instanceof SubchatRequestError) return Response.json({ error: error.message }, { status: error.status, headers });
    throw error;
  }
}

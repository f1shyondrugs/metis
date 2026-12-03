import { getAuthenticatedUserId } from "@/server/auth/auth";
import { captureApiError } from "@/server/runtime/error-logs";
import { forkChat } from "@/server/chats/chat-fork";
import { requestOriginAllowed } from "@/server/auth/request-network";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!requestOriginAllowed(req) || req.headers.get("sec-fetch-site") === "cross-site") {
    return Response.json({ error: "Invalid origin" }, { status: 403 });
  }
  const userId = await getAuthenticatedUserId(req);
  if (!userId) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (!req.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return Response.json({ error: "Expected a JSON body" }, { status: 415 });
  }
  const body = await req.json().catch(() => null) as { messageId?: unknown; includeAttachments?: unknown } | null;
  if (typeof body?.messageId !== "string" || !body.messageId || body.messageId.length > 200) {
    return Response.json({ error: "A valid message ID is required" }, { status: 400 });
  }
  if (body.includeAttachments !== undefined && typeof body.includeAttachments !== "boolean") {
    return Response.json({ error: "includeAttachments must be a boolean" }, { status: 400 });
  }
  try {
    const result = forkChat((await params).id, body.messageId, userId, { includeAttachments: body.includeAttachments });
    if (result.status === "not_found") return Response.json({ error: "Message not found" }, { status: 404 });
    if (result.status === "too_large") return Response.json({ error: "The conversation is too large to fork" }, { status: 413 });
    if (result.status === "attachments_too_large") {
      return Response.json({
        error: "This fork exceeds the attachment limit of 100 files or 64 MiB.",
        code: "FORK_ATTACHMENT_LIMIT",
      }, { status: 413 });
    }
    return Response.json({ chatId: result.chatId }, { status: 201 });
  } catch (error) {
    captureApiError("/api/chats/[id]/fork", error, req);
    return Response.json({ error: "Could not fork the conversation" }, { status: 500 });
  }
}

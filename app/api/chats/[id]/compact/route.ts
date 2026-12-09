import { getAuthenticatedUserId } from "@/server/auth/auth";
import { requestOriginAllowed } from "@/server/auth/request-network";
import { requestChatCompaction } from "@/server/chats/chat-compaction";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!requestOriginAllowed(req) || req.headers.get("sec-fetch-site") === "cross-site") {
    return Response.json({ error: "Invalid origin" }, { status: 403 });
  }
  const userId = await getAuthenticatedUserId(req);
  if (!userId) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const status = requestChatCompaction((await params).id, userId);
  if (status === "not_found") return Response.json({ error: "Chat not found." }, { status: 404 });
  return Response.json({ status }, { status: 202, headers: { "Cache-Control": "no-store" } });
}

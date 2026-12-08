import { getAuthenticatedUserId } from "@/server/auth/auth";
import { getChatMetadata, updateChat } from "@/server/db/db-store";
import { getDatabase, transaction } from "@/server/db/sqlite";
import { requestOriginAllowed } from "@/server/auth/request-network";
import { subagentContinuationId } from "@/shared/contracts/subagent-tool";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!requestOriginAllowed(req) || req.headers.get("sec-fetch-site") === "cross-site")
    return Response.json({ error: "Invalid origin." }, { status: 403, headers });
  const ownerId = await getAuthenticatedUserId(req);
  if (!ownerId) return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  const { id } = await params;
  return transaction(() => {
    const chat = getChatMetadata(id, ownerId);
    if (!chat || chat.ownerId !== ownerId || chat.incognito || getDatabase().prepare("SELECT 1 FROM chat_list WHERE id=? AND project_id IS NOT NULL").get(id))
      return Response.json({ error: "Sub-chat not found." }, { status: 404, headers });
    // Match persisted delegation, not an id supplied by a tool's rendered text.
    const exists = getDatabase().prepare(`
      SELECT 1 FROM jobs WHERE chat_id = ? AND user_id = ?
        AND json_type(data, '$.parentJobId') = 'text'
        AND json_type(data, '$.parentChatId') = 'text'
        AND json_type(data, '$.subagentDedupeId') = 'text'
      LIMIT 1
    `).get(id, ownerId);
    if (!exists) return Response.json({ error: "Sub-chat not found." }, { status: 404, headers });
    const running = getDatabase().prepare(`
      SELECT 1 FROM jobs WHERE chat_id = ? AND user_id = ?
      AND status IN ('queued','running','switching','waiting_input','waiting_for_user') LIMIT 1
    `).get(id, ownerId);
    if (running || !subagentContinuationId(id, ownerId, chat, { allowArchived: true }))
      return Response.json({ error: "Wait for the current sub-chat run to finish." }, { status: 409, headers });
    if (chat.archived && !updateChat(id, { archived: false }, ownerId))
      return Response.json({ error: "Sub-chat not found." }, { status: 404, headers });
    return Response.json({ chatId: id }, { headers });
  });
}

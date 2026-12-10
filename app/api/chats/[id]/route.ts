import { trashChatTree } from "@/server/chats/chat-trash";
import { ensureChatPage } from "@/server/chats/chat-page-loader";
import { getDatabase } from "@/server/db/sqlite";
import { ownedSubchatParentSql } from "@/server/db/db-subchat-inbox";
import { pageState } from "@/server/chats/chat-page-store";
import { randomUUID, createHash } from "node:crypto";
const pageBootId=randomUUID();
import { canAccessChat } from "@/server/projects/project-access";
import { withChatProgramEvents } from "@/server/chats/chat-program-events-server";
import { archiveProjectAgent, getProjectAgentForChat } from "@/server/projects/project-team";
import { getAuthenticatedUser } from "@/server/auth/auth";
import { browserLoginRequest } from "@/server/workspaces/browser-login-client";
import { getChatPage } from "@/server/db/db-store";
import { updateChatFromPatch, type ChatPatchBody } from "@/server/chats/chat-update";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(req: Request, { params }: Params) {
  const user = await getAuthenticatedUser(req);
  if (!user) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await params;
  const ownerId = user.id;
  const searchParams = new URL(req.url).searchParams;
  if (searchParams.get("parent") === "true") {
    const headers = { "Cache-Control": "private, no-store" };
    if (!canAccessChat(id, ownerId)) return Response.json({ error: "Not found" }, { status: 404, headers });
    const row = getDatabase().prepare(`SELECT p.id, p.title FROM chat_list
      JOIN chat_list p ON p.id = ${ownedSubchatParentSql}
      WHERE chat_list.id = ?`).get(id) as { id: string; title: string } | undefined;
    return Response.json({ parentChat: row && canAccessChat(row.id, ownerId) ? row : null }, { headers });
  }
  const requestedLimit = Number(searchParams.get("messageLimit") || "10");
  const requestedOffset = Number(searchParams.get("messageOffset") || "0");
  const messageLimit = Number.isFinite(requestedLimit)
    ? Math.min(100, Math.max(1, Math.floor(requestedLimit)))
    : 10;
  const messageOffset = Number.isFinite(requestedOffset)
    ? Math.max(0, Math.floor(requestedOffset))
    : 0;
  if (!canAccessChat(id,ownerId)) return Response.json({ error: "Not found" }, { status: 404 });
  try { await ensureChatPage(id); } catch { return Response.json({ error: "History is being prepared. Please retry." }, { status: 503, headers: { "Retry-After": "1" } }); }
  if (!canAccessChat(id, ownerId)) return Response.json({ error:"Not found" },{status:404});
  // Both local writes and commits from other connections invalidate this token,
  // including job/handoff status changes that do not alter chat.updatedAt.
  const db=getDatabase();
  const version=JSON.stringify([db.prepare("PRAGMA data_version").get(),db.prepare("SELECT total_changes() AS changes").get()]);
  // Shared project chats have a different personal model/options projection per account.
  const etag=JSON.stringify(createHash("sha256").update(JSON.stringify([pageBootId, ownerId, id, searchParams.toString(), version])).digest("base64url"));
  if(req.headers.get("if-none-match")===etag)return new Response(null,{status:304,headers:{ETag:etag,"Cache-Control":"private, no-store"}});
  const beforeValue=searchParams.get("messageBefore");
  const before=beforeValue!==null && Number.isSafeInteger(Number(beforeValue)) && Number(beforeValue)>=0 ? Number(beforeValue) : undefined;
  const page = getChatPage(id, ownerId, messageLimit, messageOffset,before);
  if (!page) {
    const state=pageState(db,id);
    if(state && (state.revision!==state.ready_revision || state.revision!==state.context_revision))return Response.json({error:"Chat changed while loading. Retry shortly."},{status:503,headers:{"Retry-After":"1"}});
    return Response.json({ error: "Not found" }, { status: 404 });
  }
  return Response.json({ ...page, chat: { ...page.chat, messages: withChatProgramEvents(page.chat.messages, id, ownerId) } }, { headers: { "Cache-Control": "private, no-store", ETag: etag } });
}

export async function PATCH(req: Request, { params }: Params) {
  const user = await getAuthenticatedUser(req);
  if (!user) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await params;
  let body: ChatPatchBody;
  try {
    body = (await req.json()) as ChatPatchBody;
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const result = await updateChatFromPatch(id, user.id, body);
  return Response.json(result.body, { status: result.status });
}

export async function DELETE(req: Request, { params }: Params) {
  const user = await getAuthenticatedUser(req);
  if (!user) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const { id } = await params;
  const ownerId = user.id;
  const teamAgent = getProjectAgentForChat(id, ownerId);
  if (teamAgent) { archiveProjectAgent(teamAgent.projectId, teamAgent.id, ownerId); return Response.json({ ok: true, archived: true }); }
  const deletedIds = trashChatTree(id, ownerId);
  if (!deletedIds) {
    return Response.json({ error: "Not found" }, { status: 404 });
  }
  for (const key of deletedIds) await browserLoginRequest(ownerId,key,"forget_chat",{},true).catch(()=>{});
  return Response.json({ ok: true, deletedIds });
}

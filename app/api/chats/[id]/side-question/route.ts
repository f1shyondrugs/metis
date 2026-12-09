import { getAuthenticatedUser } from "@/server/auth/auth";
import { requestOriginAllowed } from "@/server/auth/request-network";
import { insertInlineBtw } from "@/server/chats/chat-side-question";
import { queueRunContext } from "@/server/chats/run-context";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!requestOriginAllowed(req) || req.headers.get("sec-fetch-site") === "cross-site") {
    return Response.json({ error: "Invalid origin" }, { status: 403 });
  }
  const actor = await getAuthenticatedUser(req);
  const userId = actor?.id;
  if (!userId) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (!req.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    return Response.json({ error: "Expected a JSON body" }, { status: 415 });
  }
  const input = await req.json().catch(() => null) as { uploadIds?: unknown; question?: unknown; requestId?: unknown; anchor?: unknown; context?: unknown; jobId?: unknown } | null;
  if (input && Object.hasOwn(input, "context")) {
    if (typeof input.context !== "string" || typeof input.jobId !== "string" || typeof input.requestId !== "string" ||
        (Object.hasOwn(input, "question") || Object.hasOwn(input, "uploadIds"))) return Response.json({ error: "Run, text and request ID are required." }, { status: 400 });
    const status = queueRunContext((await params).id, userId, input.jobId, input.requestId, input.context);
    if (status === "queued") return Response.json({ status }, { status: 202 });
    if (status === "not_found") return Response.json({ error: "Run context requires a chat you can write to (not incognito, archived or publicly shared)." }, { status: 404 });
    if (status === "not_running") return Response.json({ error: "This run is no longer active. The context was not sent." }, { status: 409 });
    if (status === "conflict") return Response.json({ error: "This request conflicts with an earlier note." }, { status: 409 });
    if (status === "limit") return Response.json({ error: "This run already has the maximum of six context notes." }, { status: 429 });
    return Response.json({ error: "Enter a valid context note (maximum 2,000 characters)." }, { status: 400 });
  }
  if (typeof input?.question !== "string" || typeof input.jobId !== "string" || typeof input.requestId !== "string") {
    return Response.json({ error: "Run, message and request ID are required. Refresh an older client before retrying." }, { status: 400 });
  }
  const chatId = (await params).id;
  const result = await insertInlineBtw(chatId,userId,input.jobId,input.requestId,input.question,input.anchor,input.uploadIds,actor?.username);
  switch (result.status) {
    case "accepted": return Response.json({status:result.status, chatId, jobId:input.jobId, message:result.message}, {status:202,headers:{"Cache-Control":"no-store"}});
    case "invalid_uploads": return Response.json({error:"Select completed uploads from your account."},{status:400});
    case "invalid": return Response.json({error:"Enter a message of up to 2,000 characters."},{status:400});
    case "not_found": return Response.json({error:"Use /btw in a chat you can write to (not incognito, archived or publicly shared)."},{status:404});
    case "not_running": return Response.json({error:"That run is no longer active. Your draft was not sent."},{status:409});
    case "conflict": return Response.json({error:"This request ID was already used for a different message."},{status:409});
    case "limit": return Response.json({error:"This run already has six interjections."},{status:429});
  }
}

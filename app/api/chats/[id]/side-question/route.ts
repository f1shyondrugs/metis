import { getAuthenticatedUserId } from "@/server/auth/auth";
import { requestOriginAllowed } from "@/server/auth/request-network";
import { startSideQuestion } from "@/server/chats/chat-side-question";
import { queueRunContext } from "@/server/chats/run-context";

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
  const input = await req.json().catch(() => null) as { question?: unknown; requestId?: unknown; context?: unknown; jobId?: unknown } | null;
  if (input && Object.hasOwn(input, "context")) {
    if (typeof input.context !== "string" || typeof input.jobId !== "string" || typeof input.requestId !== "string" ||
        Object.hasOwn(input, "question")) return Response.json({ error: "Run, text and request ID are required." }, { status: 400 });
    const status = queueRunContext((await params).id, userId, input.jobId, input.requestId, input.context);
    if (status === "queued") return Response.json({ status }, { status: 202 });
    if (status === "not_found") return Response.json({ error: "Run context requires a private, non-incognito chat you own." }, { status: 404 });
    if (status === "not_running") return Response.json({ error: "This run is no longer active. The context was not sent." }, { status: 409 });
    if (status === "conflict") return Response.json({ error: "This request conflicts with an earlier note." }, { status: 409 });
    if (status === "limit") return Response.json({ error: "This run already has the maximum of six context notes." }, { status: 429 });
    return Response.json({ error: "Enter a valid context note (maximum 2,000 characters)." }, { status: 400 });
  }
  if (typeof input?.question !== "string" || typeof input.requestId !== "string") {
    return Response.json({ error: "A side question and request ID are required" }, { status: 400 });
  }
  try {
    const result = startSideQuestion((await params).id, userId, input.requestId, input.question);
    switch (result.status) {
      case "ok": return Response.json({ chatId: result.chatId, jobId: result.jobId }, { status: 202 });
      case "invalid": return Response.json({ error: "Enter a valid side question (maximum 2,000 characters)." }, { status: 400 });
      case "not_found": return Response.json({ error: "Side questions require a private, non-incognito chat you own." }, { status: 404 });
      case "not_running": return Response.json({ error: "Start a run in this chat before asking a side question." }, { status: 409 });
      case "model_unavailable": return Response.json({ error: "The active model is not available for a side question." }, { status: 409 });
      case "snapshot_unavailable": return Response.json({ error: "Chat history is not ready. Try the side question again shortly." }, { status: 503 });
      case "conflict": return Response.json({ error: "This side-question request conflicts with an earlier one." }, { status: 409 });
    }
  } catch {
    return Response.json({ error: "Could not create the side question." }, { status: 500 });
  }
}

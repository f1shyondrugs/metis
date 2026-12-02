import { getJob } from "@/server/db/db-jobs";
import { collectRemoteClientEvents, requestRemoteClientWithApproval } from "@/server/devices/remote-client-gateway";
import { internalRunLeaseAuthorized } from "@/server/runtime/internal-run-lease";
import { listRemoteClients } from "@/server/devices/remote-clients";
import { bearerTokenMatches } from "@/server/auth/security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  if (!bearerTokenMatches(req, process.env.MCP_BEARER_TOKEN)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const jobId = req.headers.get("x-ai-chat-job-id")?.trim() || "";
  if (!jobId) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (!internalRunLeaseAuthorized(req, jobId)) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const ownerId = req.headers.get("x-ai-chat-user-id")?.trim() || "";
  if (!ownerId) return Response.json({ error: "Account context is required" }, { status: 400 });
  const body = (await req.json().catch(() => ({}))) as {
    clientId?: unknown;
    action?: unknown;
    params?: unknown;
    approvalId?: unknown;
    runId?: unknown;
    toolCallId?: unknown;
    timeoutMs?: unknown;
    source?: unknown;
  };
  if (typeof body.clientId !== "string" || typeof body.action !== "string") {
    return Response.json({ error: "clientId and action are required" }, { status: 400 });
  }
  try {
    const result = await requestRemoteClientWithApproval({
      clientId: body.clientId,
      ownerId,
      chatId: getJob(jobId)?.chatId,
      action: body.action as Parameters<typeof requestRemoteClientWithApproval>[0]["action"],
      params: body.params && typeof body.params === "object" && !Array.isArray(body.params)
        ? body.params as Record<string, unknown>
        : {},
      ...(typeof body.approvalId === "string" ? { approvalId: body.approvalId } : {}),
      ...(typeof body.runId === "string" ? { runId: body.runId } : {}),
      ...(typeof body.toolCallId === "string" ? { toolCallId: body.toolCallId } : {}),
      ...(typeof body.timeoutMs === "number" && Number.isFinite(body.timeoutMs) ? { timeoutMs: body.timeoutMs } : {}),
      source: body.source === "agent" ? "agent" : "user",
    }, req.signal);
    const events = body.action === "pty_input" && body.params && typeof body.params === "object" &&
      typeof (body.params as Record<string, unknown>).sessionId === "string"
      ? await collectRemoteClientEvents(String((body.params as Record<string, unknown>).sessionId))
      : undefined;
    return Response.json({ result, ...(events ? { events } : {}) });
  } catch (error) {
    if (error && typeof error === "object" && "approvalId" in error) {
      return Response.json({
        error: error instanceof Error ? error.message : "Remote action requires explicit user approval",
        approvalId: String((error as { approvalId: unknown }).approvalId),
      }, { status: 409 });
    }
    return Response.json({ error: error instanceof Error ? error.message : "Remote client request failed" }, { status: 400 });
  }
}

export async function GET(req: Request) {
  if (!bearerTokenMatches(req, process.env.MCP_BEARER_TOKEN)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const ownerId = req.headers.get("x-ai-chat-user-id")?.trim() || "";
  if (!ownerId) return Response.json({ error: "Account context is required" }, { status: 400 });
  return Response.json({ clients: listRemoteClients(ownerId) });
}

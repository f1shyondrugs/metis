import { runAgentTimedWait } from "@/server/agents/agent-wait";
import { parseAgentEventWait, waitForAgentEvent } from "@/server/agents/agent-event-wait";
import { internalRunContextAuthorized, internalRunLeaseAuthorized } from "@/server/runtime/internal-run-lease";
import { cancelAgentJob, getJob, listChildJobs, listRunEvents, updateJob } from "@/server/db/db-jobs";
import { goalCompletionToken } from "@/server/chats/goal-completion";
import { transaction } from "@/server/db/sqlite";
import { getChat, getChatMetadata } from "@/server/db/db-store";
import { bearerTokenMatches } from "@/server/auth/security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 960;

const MAX_WAIT_MS = 5 * 60_000;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function GET(req: Request) {
  if (!bearerTokenMatches(req, process.env.MCP_BEARER_TOKEN)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  return Response.json({ ok: true, service: "agent-state" });
}

function subagentStatuses(chatId: string, userId: string | undefined, jobId: string, afterEventId = 0, agentId?: string) {
  const events = listRunEvents(chatId, userId, afterEventId, jobId);
  const byAgent = new Map<string, Record<string, unknown>>();
  let lastEventId = afterEventId;
  for (const event of events) {
    const item = event as unknown as { id: number; event: string; data: Record<string, unknown>; createdAt: string };
    lastEventId = Math.max(lastEventId, item.id);
    if (item.event !== "tool") continue;
    const data = item.data;
    const subagent = data.subagent as Record<string, unknown> | undefined;
    if (data.kind !== "subagent" && !subagent) continue;
    const candidateId = typeof subagent?.agentId === "string"
      ? subagent.agentId
      : typeof data.agentId === "string"
        ? data.agentId
        : typeof data.callId === "string"
          ? data.callId
          : undefined;
    if (!candidateId || (agentId && candidateId !== agentId)) continue;
    byAgent.set(candidateId, {
      agentId: candidateId,
      name: data.name,
      status: data.status,
      title: subagent?.title,
      model: subagent?.model,
      mode: subagent?.mode,
      updatedAt: item.createdAt,
    });
  }

  // Provider-neutral delegated agents run as durable child Metis jobs. Merge
  // them with Cursor-native task events so subagent_status has one contract for
  // every provider instead of forcing the parent model to know the backend.
  for (const child of listChildJobs(jobId, userId)) {
    if (agentId && child.id !== agentId) continue;
    const childChat = getChat(child.chatId, userId);
    const assistant = childChat
      ? [...childChat.messages].reverse().find((message) => message.role === "assistant")
      : undefined;
    const status = ["queued", "running", "switching", "waiting_input", "waiting_for_user"].includes(child.status)
      ? "running"
      : child.status;
    byAgent.set(child.id, {
      agentId: child.id,
      chatId: child.chatId,
      name: "delegate_subagent",
      status,
      title: child.subagentTitle,
      model: child.modelId,
      mode: child.modeId,
      maxRuntimeMs: child.maxRuntimeMs,
      output: assistant?.content || "",
      error: child.error || assistant?.errorMessage,
      ...(assistant?.runMetadata && typeof assistant.runMetadata === "object"
        ? { usage: assistant.runMetadata }
        : {}),
      updatedAt: child.updatedAt,
    });
  }
  return { agents: [...byAgent.values()], lastEventId };
}

export async function POST(req: Request) {
  if (!bearerTokenMatches(req, process.env.MCP_BEARER_TOKEN)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const chatId = req.headers.get("x-ai-chat-id")?.trim() || "";
  const userId = req.headers.get("x-ai-chat-user-id")?.trim() || undefined;
  const jobId = req.headers.get("x-ai-chat-job-id")?.trim() || "";
  if (!jobId) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (!internalRunLeaseAuthorized(req, jobId)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const input: unknown = await req.json().catch(() => null);
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return Response.json({ error: "Expected a request object" }, { status: 400 });
  }
  const body = input as Record<string, unknown>;

  if (body.action === "complete_goal") {
    const token = body.token;
    const verification = typeof body.verification === "string" ? body.verification.trim() : "";
    if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token) || !verification || verification.length > 2000) {
      return Response.json({ error: "The current goal token and verification evidence (1–2000 characters) are required." }, { status: 400 });
    }
    return transaction(() => {
      if (!internalRunContextAuthorized(req, jobId)) return Response.json({ error: "Unauthorized" }, { status: 401 });
      const job = getJob(jobId);
      const chat = getChatMetadata(chatId, userId);
      if (!job || job.status !== "running" || job.pendingModelId || !chat || chat.incognito
        || goalCompletionToken(chat.sessionState, job) !== token) {
        return Response.json({ error: "This goal or run attempt is no longer current." }, { status: 409 });
      }
      if (job.goalCompletion !== token && !updateJob(job.id, { goalCompletion: token }, { expectedRevision: job.revision ?? 0 })) {
        return Response.json({ error: "Could not record completion for the current goal." }, { status: 409 });
      }
      return Response.json({ accepted: true, clearsAfterSuccessfulTurn: true });
    });
  }

  if (body.action === "wait_for") {
    const parent = getJob(jobId);
    const chat = userId && chatId ? getChatMetadata(chatId, userId) : null;
    if (!userId || !chat || chat.incognito || !parent || parent.userId !== userId || parent.chatId !== chatId
      || parent.incognito || parent.automationId || parent.automationRunId) {
      return Response.json({ error: "Invalid event wait context" }, { status: 403 });
    }
    const target = parseAgentEventWait(body);
    if (!target) return Response.json({ error: "Invalid event, targetId, or timeoutMs (1–30000)" }, { status: 400 });
    const browserEvents = target.event === "browser.download.completed"
      ? (await import("@/server/workspaces/server-browser")).browserEvents : undefined;
    const result = await waitForAgentEvent({
      ...target,
      ownerId: userId,
      chatId,
      jobId,
      signal: req.signal,
      browserEvents,
      isActive: () => getJob(jobId)?.status === "running" && internalRunLeaseAuthorized(req, jobId),
    });
    return Response.json(result, result.outcome === "not_found" ? { status: 404 } : undefined);
  }

  if (!chatId || !getChat(chatId, userId)) {
    return Response.json({ error: "Invalid chat context" }, { status: 400 });
  }
  if (body.action === "cancel" || body.action === "stop") {
    const parent = getJob(jobId);
    if (!parent || parent.chatId !== chatId || parent.userId !== userId || !["queued", "running", "switching", "waiting_input", "waiting_for_user"].includes(parent.status)) {
      return Response.json({ error: "Invalid active parent context" }, { status: 403 });
    }
    const agentId = typeof body.agentId === "string" ? body.agentId.trim() : "";
    if (!agentId) return Response.json({ error: "agentId is required" }, { status: 400 });
    // Only this run's delegated tree is addressable; never other runs or parents.
    const pending = listChildJobs(jobId, userId);
    const seen = new Set<string>();
    let found = false;
    while (pending.length) {
      const child = pending.shift()!;
      if (seen.has(child.id)) continue;
      seen.add(child.id);
      if (child.id === agentId) { found = true; break; }
      pending.push(...listChildJobs(child.id, userId));
    }
    if (!found) return Response.json({ error: "Subagent not found in this run" }, { status: 404 });
    const job = cancelAgentJob(agentId, userId, "Stopped by parent agent.");
    return Response.json({ agentId, jobId: agentId, chatId: job?.chatId, status: job?.status, cancelled: job?.status === "cancelled" });
  }
  if (body.action === "wait") {
    const presetMs = body.duration === "10s" ? 10_000 : body.duration === "5m" ? 5 * 60_000 : body.duration === "60s" ? 60_000 : undefined;
    const requestedMs = typeof body.durationMs === "number" && Number.isFinite(body.durationMs)
      ? Math.floor(body.durationMs)
      : presetMs;
    if (!requestedMs) return Response.json({ error: "duration must be 10s, 60s, 5m, or durationMs" }, { status: 400 });
    const waitMs = Math.min(MAX_WAIT_MS, Math.max(1_000, requestedMs));
    const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 500) : undefined;
    try {
      return Response.json(await runAgentTimedWait({
        jobId,
        chatId,
        userId,
        waitMs,
        reason,
      }));
    } catch (error) {
      return Response.json(
        { error: error instanceof Error ? error.message : "The agent wait was cancelled." },
        { status: 409 },
      );
    }
  }

  if (body.action !== "status") return Response.json({ error: "Unknown action" }, { status: 400 });
  const agentId = typeof body.agentId === "string" ? body.agentId.trim() : undefined;
  const afterEventId = typeof body.afterEventId === "number" ? Math.max(0, Math.floor(body.afterEventId)) : 0;
  const waitMs = typeof body.waitMs === "number" ? Math.min(MAX_WAIT_MS, Math.max(0, Math.floor(body.waitMs))) : 0;
  const deadline = Date.now() + waitMs;
  let result = subagentStatuses(chatId, userId, jobId, afterEventId, agentId);
  let delayMs = 250;
  while (waitMs > 0 && Date.now() < deadline && !result.agents.some((agent) => agent.status !== "running")) {
    const parent = getJob(jobId);
    if (parent && !["running", "queued", "waiting_input", "waiting_for_user"].includes(parent.status)) break;
    await sleep(Math.min(delayMs, Math.max(50, deadline - Date.now())));
    delayMs = Math.min(2_000, delayMs * 2);
    result = subagentStatuses(chatId, userId, jobId, result.lastEventId, agentId);
    const job = getJob(jobId);
    if (job && !["running", "queued", "waiting_input", "waiting_for_user"].includes(job.status)) break;
  }
  return Response.json({ ...result, jobStatus: getJob(jobId)?.status || "unknown" });
}

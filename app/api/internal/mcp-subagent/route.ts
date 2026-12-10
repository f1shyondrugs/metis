import { internalRunContextAuthorized } from "@/server/runtime/internal-run-lease";
import { getChatPage } from "@/server/db/db-store";
import { transaction } from "@/server/db/sqlite";
import { SubchatRequestError } from "@/server/chats/reusable-subchats";
import { cancelAgentJob, getJob } from "@/server/db/db-jobs";
import { agentRuntimeDeadline } from "@/shared/contracts/agent-runtime-policy.mjs";
import { bearerTokenMatches } from "@/server/auth/security";
import { startSubagentAction, SUBAGENT_ACTIVE_STATUSES } from "@/server/agents/subagent-start";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const ACTIVE = SUBAGENT_ACTIVE_STATUSES;

export async function GET(req: Request) {
  if (!bearerTokenMatches(req, process.env.MCP_BEARER_TOKEN)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  return Response.json({ ok: true, service: "subagent" });
}

function finalChildResult(chatId: string, messageId: string, userId: string) {
  const chat = getChatPage(chatId, userId, 24, 0)?.chat;
  const messages = chat?.messages ?? [];
  const begin = messages.findIndex(message => message.id === messageId);
  const laterUser = messages.findIndex((message, index) => index > begin && message.role === "user");
  // Never report an older/later run's output as the response to this prompt.
  const turn = begin < 0 ? [] : messages.slice(begin, laterUser < 0 ? undefined : laterUser);
  const assistant = turn.findLast(message => message.role === "assistant");
  return {
    runStatus: chat?.runStatus,
    output: assistant?.content || "",
    error: assistant?.errorMessage,
    messages: turn.map((message) => ({
      role: message.role,
      text: message.content,
      ...(message.createdAt ? { timestamp: message.createdAt } : {}),
    })),
  };
}

export async function POST(req: Request) {
  if (!bearerTokenMatches(req, process.env.MCP_BEARER_TOKEN)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const parentChatId = req.headers.get("x-ai-chat-id")?.trim() || "";
  const userId = req.headers.get("x-ai-chat-user-id")?.trim() || "";
  const parentJobId = req.headers.get("x-ai-chat-job-id")?.trim() || "";
  if (!userId || !parentJobId || !internalRunContextAuthorized(req, parentJobId))
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  const body: unknown = await req.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body))
    return Response.json({ error: "Invalid request." }, { status: 400 });
  const args = body as Record<string, unknown>;
  try {
    const start = () => startSubagentAction(() => internalRunContextAuthorized(req, parentJobId), userId, parentChatId, parentJobId, args);
    const result = args.action === "search" ? start() : transaction(start);
    if (result.kind === "reply") return Response.json(result.body, { status: result.status, ...(result.headers ? { headers: result.headers } : {}) });
    return await finishChild(result.job, result.wait, userId, result.deduplicated);
  } catch (error) {
    if (error instanceof SubchatRequestError) return Response.json({ error: error.message }, { status: error.status });
    if (error instanceof Error && error.name === "ActiveChatRun")
      return Response.json({ error: "This sub-chat already has an active run." }, { status: 409 });
    throw error;
  }
}


async function finishChild(job: NonNullable<ReturnType<typeof getJob>>, wait: boolean, userId: string, deduplicated: boolean) {
  const receipt = {
    agentId: job.id, jobId: job.id, chatId: job.chatId, title: job.subagentTitle,
    model: job.modelId, mode: job.modeId, delegated: true, ...(deduplicated ? { deduplicated } : {}),
  };
  if (!wait) return Response.json({ ...receipt, status: job.status });

  const deadline = agentRuntimeDeadline(Date.parse(job.createdAt), job.maxRuntimeMs ?? 30 * 60_000);
  let current = getJob(job.id);
  while (current && ACTIVE.has(current.status) && Date.now() < deadline) {
    await sleep(400);
    current = getJob(job.id);
  }
  const timedOut = Boolean(current && ACTIVE.has(current.status));
  if (timedOut) current = cancelAgentJob(job.id, userId, "Sub-chat timed out.", "runtime_limit") || current;
  return Response.json({
    ...receipt,
    status: current?.status || "unknown",
    ...(timedOut ? { timedOut } : {}),
    ...finalChildResult(job.chatId, job.messageId || "", userId),
  });
}

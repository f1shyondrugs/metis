import { createHash } from "node:crypto";
import { internalRunContextAuthorized } from "@/server/runtime/internal-run-lease";
import { appendMessage, createChat, getChatPage, getChatMetadata, getGlobalModelSettings, updateChat } from "@/server/db/db-store";
import { transaction } from "@/server/db/sqlite";
import { configureSubchat, enqueueSubchatFollowUp, searchReusableSubchats, SubchatRequestError } from "@/server/chats/reusable-subchats";
import { runtimeModeForChat } from "@/shared/contracts/runtime-mode";
import { cancelAgentJob, enqueueJob, getJob, listChildJobs } from "@/server/db/db-jobs";
import { agentRuntimeDeadline, resolveAgentRuntimeMs } from "@/shared/contracts/agent-runtime-policy.mjs";
import { bearerTokenMatches } from "@/server/auth/security";
import { parseWorkerConcurrency } from "@/server/runtime/worker-scheduler";
import { selectSubchatOptions } from "@/server/chats/subchat-model-options";
import { chatModelChain } from "@/server/providers/model-chains";
import { formatSubchatModelCatalog, listSubchatModelCatalog, resolveSubchatModel } from "@/server/providers/subchat-models";
import { projectModelOverride } from "@/server/projects/project-model-server";
import { inheritedSubchatProject } from "@/server/chats/subchat-model-options";
import { delegatedChildMode, ORCHESTRATOR_MODE_ID } from "@/shared/contracts/modes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const ACTIVE = new Set(["queued", "running", "switching", "waiting_input", "waiting_for_user"]);
const MAX_DEPTH = 4;
const MAX_CHILDREN = 8;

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
    const start = () => startAction(req, userId, parentChatId, parentJobId, args);
    const result = args.action === "search" ? start() : transaction(start);
    if (result instanceof Response) return result;
    return await finishChild(result.job, result.wait, userId, result.deduplicated);
  } catch (error) {
    if (error instanceof SubchatRequestError) return Response.json({ error: error.message }, { status: error.status });
    if (error instanceof Error && error.name === "ActiveChatRun")
      return Response.json({ error: "This sub-chat already has an active run." }, { status: 409 });
    throw error;
  }
}

function startAction(req: Request, userId: string, parentChatId: string, parentJobId: string, body: Record<string, unknown>) {
  if (!internalRunContextAuthorized(req, parentJobId))
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  const parentJob = getJob(parentJobId);
  const parentChat = getChatMetadata(parentChatId, userId);
  if (!parentJob || !parentChat || parentJob.incognito || parentChat.incognito)
    return Response.json({ error: "Sub-chats are unavailable in this run." }, { status: 404 });
  if (!ACTIVE.has(parentJob.status)) {
    return Response.json({ error: "The parent agent is no longer active." }, { status: 409 });
  }

  const parent = { job: parentJob, chat: parentChat, ownerId: userId };
  if (body.action === "search") {
    const chatId = typeof body.chatId === "string" ? body.chatId.trim().slice(0, 160) : undefined;
    const before = body.before;
    const offset = body.offset ?? 0;
    if ((before !== undefined && (!chatId || typeof before !== "number" || !Number.isSafeInteger(before) || before < 1)) ||
        typeof offset !== "number" || !Number.isSafeInteger(offset) || offset < 0 || offset > 50_000)
      return Response.json({ error: "Invalid sub-chat search cursor." }, { status: 400 });
    const query = typeof body.query === "string" ? body.query.trim().slice(0, 240) : "";
    return Response.json(searchReusableSubchats(parent, { query, chatId, before, offset }), {
      headers: { "Cache-Control": "private, no-store" },
    });
  }
  if (body.action === "configure") {
    if (typeof body.chatId !== "string" || !body.chatId.trim() || body.chatId.length > 160) throw new SubchatRequestError(400, "Invalid chatId.");
    return Response.json(configureSubchat(parent, body.chatId, body));
  }
  if (body.action !== undefined && body.action !== "send")
    return Response.json({ error: "Unknown sub-chat action." }, { status: 400 });
  const prompt = typeof body.prompt === "string" ? body.prompt.trim().slice(0, 100_000) : "";
  if (!prompt) return Response.json({ error: "prompt is required" }, { status: 400 });
  const workerConcurrency = parseWorkerConcurrency(process.env.AI_CHAT_WORKER_CONCURRENCY);
  if (Number.isFinite(workerConcurrency) && workerConcurrency < 2) {
    return Response.json({
      error: "Provider-neutral subagents require at least 2 worker slots so the parent and child cannot deadlock. Increase AI_CHAT_WORKER_CONCURRENCY or complete this scope in the parent agent.",
    }, { status: 409 });
  }
  const preferences = getGlobalModelSettings(userId);
  const wait = body.wait !== false;
  const timeoutMs = resolveAgentRuntimeMs(body.timeoutMs, preferences.agentRuntimeMs);
  const depth = Math.max(0, parentJob.subagentDepth || 0) + 1;
  if (depth > MAX_DEPTH)
    return Response.json({ error: `Sub-chat delegation depth is limited to ${MAX_DEPTH}.` }, { status: 400 });
  if (body.action === "send") {
    const chatId = typeof body.chatId === "string" ? body.chatId.trim() : "";
    const requestId = typeof body.requestId === "string" ? body.requestId.trim() : "";
    if (!chatId || chatId.length > 160 || !requestId || requestId.length > 120)
      return Response.json({ error: "chatId and a valid requestId are required." }, { status: 400 });
    const { job, deduplicated } = enqueueSubchatFollowUp(parent, chatId, prompt, requestId, {
      maxChildren: MAX_CHILDREN, depth, timeoutMs, wait, selection: body,
    });
    return { job, wait, deduplicated };
  }

  const title = (typeof body.title === "string" ? body.title.trim() : "")
    .slice(0, 160) || prompt.split(/\r?\n/)[0]?.slice(0, 120) || "Sub-chat";
  const dedupeId = createHash("sha256")
    .update(`${parentJobId}\n${title.toLocaleLowerCase()}`)
    .digest("hex")
    .slice(0, 32);
  const existingChild = listChildJobs(parentJobId, userId).find((child) => child.subagentDedupeId === dedupeId);
  if (existingChild) {
    return Response.json({
      agentId: existingChild.id,
      jobId: existingChild.id,
      chatId: existingChild.chatId,
      title: existingChild.subagentTitle,
      model: existingChild.modelId,
      mode: existingChild.modeId,
      status: existingChild.status,
      delegated: true,
      deduplicated: true,
    });
  }
  if (listChildJobs(parentJobId, userId).length >= MAX_CHILDREN) {
    return Response.json({ error: `A parent agent may have at most ${MAX_CHILDREN} children.` }, { status: 409 });
  }
  const requestedModel = typeof body.modelId === "string" ? body.modelId.trim().slice(0, 300) : "";
  // An orchestrator that omits modelId would silently run every sub-chat on its own
  // (usually the most expensive) model. Make the choice explicit, unless the owner
  // configured a default sub-agent model or a project/model chain fixes the model.
  if (!requestedModel && (parentJob.modeId || parentChat.sessionState?.modeId) === ORCHESTRATOR_MODE_ID
      && !preferences.subagentModelEnabled && !parentJob.extendedModelId
      && !parentJob.modelChain && !chatModelChain(userId, parentChatId)
      && !projectModelOverride(parentChat.projectId ?? inheritedSubchatProject(userId, parentChatId), userId)) {
    return Response.json({
      error: "Orchestrator mode needs an explicit modelId for every sub-chat: without it the sub-chat would run on your own, usually most expensive, model. Choose the smallest model that fits this part (and the lowest Thinking level in modelOptions), then call delegate_subagent again.\n"
        + formatSubchatModelCatalog(listSubchatModelCatalog(userId, 20, 8), parentJob.modelId || parentChat.modelId),
    }, { status: 400 });
  }
  const fallbackModels = [
    parentJob.extendedModelId,
    preferences.subagentModelEnabled ? preferences.subagentModelId : undefined,
    parentJob.modelId,
    parentChat.modelId,
  ];
  let modelId: string | undefined;
  for (const candidate of requestedModel ? [requestedModel] : fallbackModels) {
    modelId = resolveSubchatModel(userId, candidate);
    if (modelId) break;
  }
  if (!modelId) {
    return Response.json({
      error: requestedModel
        ? "That model is unavailable for this account. Choose a connected model or omit modelId to inherit an available model."
        : "No available sub-chat model is configured. Connect a provider and select a model first.",
    }, { status: 400 });
  }
  const requestedMode = typeof body.modeId === "string" ? body.modeId.trim().slice(0, 80) : "";
  const parentModeId = parentJob.modeId || parentChat.sessionState?.modeId || "agent";
  // Delegation must not become a permission-escalation path. Read-only/custom
  // parent modes keep their exact policy; Agent may choose a child mode, and an
  // Orchestrator hands real work to Agent (or Plan/Ask) workers. Runtime
  // permissions below are always inherited from the parent chat.
  const modeId = delegatedChildMode(parentModeId, requestedMode);

  const settings = selectSubchatOptions(userId, parentChatId, body, { modelId,
    modelParams: parentJob.extendedModelId === modelId ? parentJob.extendedModelParams : undefined,
    projectId:parentChat.projectId, parentChain:!!parentJob.modelChain || !!chatModelChain(userId, parentChatId) });
  const child = createChat(title, undefined, userId, { id: settings.modelId, params: settings.modelParams });
  const parentGoal = parentChat.sessionState?.goal?.trim();
  updateChat(child.id, {
    runtimeMode: runtimeModeForChat(parentChat),
    runStatus: "running",
    runUpdatedAt: new Date().toISOString(),
    sessionState: {
      ...(child.sessionState || {}),
      modeId,
      ...(parentGoal ? {
        goal: parentGoal,
        goalReferences: parentChat.sessionState?.goalReferences || [],
        goalOriginChatId: parentChat.sessionState?.goalOriginChatId || parentChat.id,
      } : {}),
    },
  }, userId);
  const messageId = crypto.randomUUID();
  appendMessage(child.id, { id: messageId, role: "user", content: prompt }, userId);
  const childJob = enqueueJob({
    chatId: child.id,
    userId,
    message: prompt,
    messageId,
    modeId,
    modelId: settings.modelId, modelParams: settings.modelParams,
    parentJobId,
    parentChatId,
    subagentTitle: title,
    subagentDedupeId: dedupeId,
    subagentRequired: wait,
    subagentDepth: depth,
    ...(wait === false ? { subagentAutoReview: true } : {}),
    maxRuntimeMs: timeoutMs,
  });

  return { job: childJob, wait, deduplicated: false };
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

import { createHash } from "node:crypto";
import { appendMessage, createChat, getChatMetadata, getGlobalModelSettings, updateChat } from "@/server/db/db-store";
import { configureSubchat, enqueueSubchatFollowUp, searchReusableSubchats, SubchatRequestError } from "@/server/chats/reusable-subchats";
import { runtimeModeForChat } from "@/shared/contracts/runtime-mode";
import { enqueueJob, getJob, listChildJobs } from "@/server/db/db-jobs";
import { resolveAgentRuntimeMs } from "@/shared/contracts/agent-runtime-policy.mjs";
import { parseWorkerConcurrency } from "@/server/runtime/worker-scheduler";
import { selectSubchatOptions, inheritedSubchatProject } from "@/server/chats/subchat-model-options";
import { chatModelChain } from "@/server/providers/model-chains";
import { formatSubchatModelCatalog, listSubchatModelCatalog, resolveSubchatModel } from "@/server/providers/subchat-models";
import { projectModelOverride } from "@/server/projects/project-model-server";
import { delegatedChildMode, ORCHESTRATOR_MODE_ID } from "@/shared/contracts/modes";

export const SUBAGENT_ACTIVE_STATUSES = new Set(["queued", "running", "switching", "waiting_input", "waiting_for_user"]);
const ACTIVE = SUBAGENT_ACTIVE_STATUSES;
const MAX_DEPTH = 4;
const MAX_CHILDREN = 8;

export type SubagentStartResult =
  | { kind: "reply"; status: number; body: unknown; headers?: Record<string, string> }
  | { kind: "started"; job: ReturnType<typeof enqueueJob>; wait: boolean; deduplicated: boolean };

function reply(status: number, body: unknown, headers?: Record<string, string>): SubagentStartResult {
  return { kind: "reply", status, body, ...(headers ? { headers } : {}) };
}

/** Validates and starts (or dedupes) a sub-chat action. Runs inside the caller's transaction except for "search". */
export function startSubagentAction(authorized: () => boolean, userId: string, parentChatId: string, parentJobId: string, body: Record<string, unknown>): SubagentStartResult {
  if (!authorized())
    return reply(401, { error: "Unauthorized" });
  const parentJob = getJob(parentJobId);
  const parentChat = getChatMetadata(parentChatId, userId);
  if (!parentJob || !parentChat || parentJob.incognito || parentChat.incognito)
    return reply(404, { error: "Sub-chats are unavailable in this run." });
  if (!ACTIVE.has(parentJob.status)) {
    return reply(409, { error: "The parent agent is no longer active." });
  }

  const parent = { job: parentJob, chat: parentChat, ownerId: userId };
  if (body.action === "search") {
    const chatId = typeof body.chatId === "string" ? body.chatId.trim().slice(0, 160) : undefined;
    const before = body.before;
    const offset = body.offset ?? 0;
    if ((before !== undefined && (!chatId || typeof before !== "number" || !Number.isSafeInteger(before) || before < 1)) ||
        typeof offset !== "number" || !Number.isSafeInteger(offset) || offset < 0 || offset > 50_000)
      return reply(400, { error: "Invalid sub-chat search cursor." });
    const query = typeof body.query === "string" ? body.query.trim().slice(0, 240) : "";
    return reply(200, searchReusableSubchats(parent, { query, chatId, before, offset }), { "Cache-Control": "private, no-store" });
  }
  if (body.action === "configure") {
    if (typeof body.chatId !== "string" || !body.chatId.trim() || body.chatId.length > 160) throw new SubchatRequestError(400, "Invalid chatId.");
    return reply(200, configureSubchat(parent, body.chatId, body));
  }
  if (body.action !== undefined && body.action !== "send")
    return reply(400, { error: "Unknown sub-chat action." });
  const prompt = typeof body.prompt === "string" ? body.prompt.trim().slice(0, 100_000) : "";
  if (!prompt) return reply(400, { error: "prompt is required" });
  const workerConcurrency = parseWorkerConcurrency(process.env.AI_CHAT_WORKER_CONCURRENCY);
  if (Number.isFinite(workerConcurrency) && workerConcurrency < 2) {
    return reply(409, {
      error: "Provider-neutral subagents require at least 2 worker slots so the parent and child cannot deadlock. Increase AI_CHAT_WORKER_CONCURRENCY or complete this scope in the parent agent.",
    });
  }
  const preferences = getGlobalModelSettings(userId);
  const wait = body.wait !== false;
  const timeoutMs = resolveAgentRuntimeMs(body.timeoutMs, preferences.agentRuntimeMs);
  const depth = Math.max(0, parentJob.subagentDepth || 0) + 1;
  if (depth > MAX_DEPTH)
    return reply(400, { error: `Sub-chat delegation depth is limited to ${MAX_DEPTH}.` });
  if (body.action === "send") {
    const chatId = typeof body.chatId === "string" ? body.chatId.trim() : "";
    const requestId = typeof body.requestId === "string" ? body.requestId.trim() : "";
    if (!chatId || chatId.length > 160 || !requestId || requestId.length > 120)
      return reply(400, { error: "chatId and a valid requestId are required." });
    const { job, deduplicated } = enqueueSubchatFollowUp(parent, chatId, prompt, requestId, {
      maxChildren: MAX_CHILDREN, depth, timeoutMs, wait, selection: body,
    });
    return { kind: "started", job, wait, deduplicated };
  }

  const title = (typeof body.title === "string" ? body.title.trim() : "")
    .slice(0, 160) || prompt.split(/\r?\n/)[0]?.slice(0, 120) || "Sub-chat";
  const dedupeId = createHash("sha256")
    .update(`${parentJobId}\n${title.toLocaleLowerCase()}`)
    .digest("hex")
    .slice(0, 32);
  const existingChild = listChildJobs(parentJobId, userId).find((child) => child.subagentDedupeId === dedupeId);
  if (existingChild) {
    return reply(200, {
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
    return reply(409, { error: `A parent agent may have at most ${MAX_CHILDREN} children.` });
  }
  const requestedModel = typeof body.modelId === "string" ? body.modelId.trim().slice(0, 300) : "";
  // An orchestrator that omits modelId would silently run every sub-chat on its own
  // (usually the most expensive) model. Make the choice explicit, unless the owner
  // configured a default sub-agent model or a project/model chain fixes the model.
  if (!requestedModel && (parentJob.modeId || parentChat.sessionState?.modeId) === ORCHESTRATOR_MODE_ID
      && !preferences.subagentModelEnabled && !parentJob.extendedModelId
      && !parentJob.modelChain && !chatModelChain(userId, parentChatId)
      && !projectModelOverride(parentChat.projectId ?? inheritedSubchatProject(userId, parentChatId), userId)) {
    return reply(400, {
      error: "Orchestrator mode needs an explicit modelId for every sub-chat: without it the sub-chat would run on your own, usually most expensive, model. Choose the smallest model that fits this part (and the lowest Thinking level in modelOptions), then call delegate_subagent again.\n"
        + formatSubchatModelCatalog(listSubchatModelCatalog(userId, 20, 8), parentJob.modelId || parentChat.modelId),
    });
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
    return reply(400, {
      error: requestedModel
        ? "That model is unavailable for this account. Choose a connected model or omit modelId to inherit an available model."
        : "No available sub-chat model is configured. Connect a provider and select a model first.",
    });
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

  return { kind: "started", job: childJob, wait, deduplicated: false };
}

import { createHash } from "node:crypto";
import { enqueueJob, getJobForMessageId, listChildJobs } from "@/server/db/db-jobs";
import { appendMessage, getChatMetadata, getChatPage, getGlobalModelSettings, updateChat } from "@/server/db/db-store";
import { getDatabase, transaction } from "@/server/db/sqlite";
import { recentSubchatMessageEvents } from "@/server/db/db-subchat-inbox";
import { getActiveJob } from "@/server/db/db-jobs";
import { chatModelChain, snapshotModelChain } from "@/server/providers/model-chains";
import { describeSubchatOptions, hasOverride, selectSubchatOptions, SubchatRequestError, type ModelOverride } from "./subchat-model-options";
export { SubchatRequestError } from "./subchat-model-options";
import type { AgentJob } from "@/server/chats/jobs";
import { allModes, childModeAllowed } from "@/shared/contracts/modes";
import { RUNTIME_MODES, runtimeModeForChat } from "@/shared/contracts/runtime-mode";

type Parent = { job: AgentJob; chat: NonNullable<ReturnType<typeof getChatMetadata>>; ownerId: string };
const PROVENANCE = `j.user_id = ? AND json_extract(j.data, '$.parentChatId') = ?
  AND json_type(j.data, '$.parentJobId') = 'text'
  AND json_type(j.data, '$.subagentDedupeId') = 'text'
  AND coalesce(json_extract(j.data, '$.incognito'), 0) = 0`;

export function getOwnedSubchat(ownerId: string, parentChatId: string, id: string) {
  if (!id || id === parentChatId) return null;
  const db = getDatabase();
  if (!db.prepare(`SELECT 1 FROM jobs j WHERE j.chat_id = ? AND ${PROVENANCE}
    AND NOT EXISTS (SELECT 1 FROM deleted_chats WHERE id = j.chat_id) LIMIT 1`)
    .get(id, ownerId, parentChatId)) return null;
  const chat = getChatMetadata(id, ownerId);
  return chat?.ownerId === ownerId && !chat.incognito && db.prepare("SELECT 1 FROM metis_subchat_edges e JOIN chat_list c ON c.id=e.child_id WHERE e.child_id=? AND e.parent_id=? AND e.creator_id=? AND c.project_id IS NULL").get(id,parentChatId,ownerId) ? chat : null;
}

export type SubchatSearch = { query: string; chatId?: string; before?: number; offset: number };
export function searchReusableSubchats(parent: Parent, { query, chatId, before, offset }: SubchatSearch) {
  const pageSize = 24;
  const candidateCount = 50;
  const ids = chatId ? [{ id: chatId }] : getDatabase().prepare(`
    SELECT j.chat_id AS id FROM jobs j JOIN chat_list l ON l.id = j.chat_id
    WHERE ${PROVENANCE} AND l.owner_id = ? AND l.project_id IS NULL AND l.incognito = 0
      AND NOT EXISTS (SELECT 1 FROM deleted_chats WHERE id = l.id)
    GROUP BY j.chat_id ORDER BY max(l.last_message_sent) DESC, j.chat_id
    LIMIT ? OFFSET ?
  `).all(parent.ownerId, parent.chat.id, parent.ownerId, candidateCount + 1, offset) as { id: string }[];
  const needle = query.normalize("NFC").toLowerCase();
  const contains = (text: string) => text.normalize("NFC").toLowerCase().includes(needle);
  const hits = [];
  for (const { id } of ids.slice(0, candidateCount)) {
    const chat = getOwnedSubchat(parent.ownerId, parent.chat.id, id);
    if (!chat) continue;
    const page = getChatPage(id, parent.ownerId, pageSize, 0, before);
    const messages = (page?.chat.messages ?? []).filter(message =>
      (message.role === "user" || message.role === "assistant") && typeof message.content === "string");
    const matches = needle ? messages.filter(message => contains(message.content)) : messages;
    if (!chatId && needle && !contains(chat.title) && matches.length === 0) continue;
    hits.push({
      chatId: id,
      title: chat.title,
      status: chat.runStatus,
      model: chat.modelId,
      ...(chatId ? { modelParams: chat.modelParams ?? [], modelContract: describeSubchatOptions(parent.ownerId, chat.modelId) } : {}),
      messages: matches.slice(chatId ? -pageSize : -2).map(message => {
        const matchOffset = needle ? message.content.toLowerCase().indexOf(needle) : -1;
        const start = Math.max(0, matchOffset - 160);
        return { role: message.role, text: message.content.slice(start, start + (chatId ? 1600 : 360)) };
      }),
      ...(page?.hasEarlierMessages ? { nextBefore: page.nextMessageBefore } : {}),
      ...(!page ? { historyUnavailable: true } : {}),
    });
  }
  const activity = recentSubchatMessageEvents(parent.ownerId, parent.chat.id, new Date(Date.now() - 24 * 60 * 60_000).toISOString())
    .filter(event => !chatId || event.chatId === chatId);
  return { subchats: hits, ...(activity.length ? { recentUserMessages: activity } : {}),
    ...(ids.length > candidateCount ? { nextOffset: offset + candidateCount } : {}) };
}

function checkPolicy(parent: Parent, child: NonNullable<ReturnType<typeof getOwnedSubchat>>) {
    const parentMode = parent.job.modeId ?? parent.chat.sessionState?.modeId ?? "agent";
    const modeId = child.sessionState?.modeId ?? "agent";
    const modes = allModes(getGlobalModelSettings(parent.ownerId).customModes || []);
    const policy = modes.find(mode => mode.id === parentMode);
    const canDelegate = policy && (policy.toolOverrides?.delegate_subagent ?? policy.allowedCategories.includes("subagent"));
    if (!canDelegate || !modes.some(mode => mode.id === modeId) ||
        !childModeAllowed(parentMode, modeId) ||
        RUNTIME_MODES.indexOf(runtimeModeForChat(child)) > RUNTIME_MODES.indexOf(runtimeModeForChat(parent.chat))) {
      throw new SubchatRequestError(403, "The sub-chat's saved permissions are not allowed by the parent run.");
    }
  return modeId;
}
function selection(parent: Parent, child: NonNullable<ReturnType<typeof getOwnedSubchat>>, input: ModelOverride) {
  return selectSubchatOptions(parent.ownerId, parent.chat.id, input, { modelId: child.modelId, modelParams: child.modelParams,
    chatId: child.id, projectId: child.projectId ?? parent.chat.projectId, parentChain: !!parent.job.modelChain || !!chatModelChain(parent.ownerId, parent.chat.id) });
}
export function configureSubchat(parent: Parent, chatId: string, input: ModelOverride) {
  const child = getOwnedSubchat(parent.ownerId, parent.chat.id, chatId);
  if (!child) throw new SubchatRequestError(404, "Sub-chat not found in this chat.");
  checkPolicy(parent, child);
  if (!hasOverride(input)) throw new SubchatRequestError(400, "Supply modelId or modelOptions.");
  if (getActiveJob(chatId)) throw new SubchatRequestError(409, "This sub-chat already has an active run.");
  const settings = selection(parent, child, input);
  if (!updateChat(chatId, { modelId: settings.modelId, modelParams: settings.modelParams ?? [], ...(child.modelId !== settings.modelId ? { agentId: null } : {}), touchUpdatedAt: false }, parent.ownerId, {metadataProjection:true}))
    throw new SubchatRequestError(404, "Sub-chat not found.");
  return { chatId, model: settings.modelId, modelParams: settings.modelParams ?? [] };
}

export function enqueueSubchatFollowUp(parent: Parent, chatId: string, prompt: string, requestId: string, limits: {
  maxChildren: number; depth: number; timeoutMs: number; wait: boolean; selection?: ModelOverride;
}) {
  return transaction(() => {
    const child = getOwnedSubchat(parent.ownerId, parent.chat.id, chatId);
    if (!child) throw new SubchatRequestError(404, "Sub-chat not found in this chat.");
    const messageId = "subchat-" + createHash("sha256").update(JSON.stringify([parent.job.id, chatId, requestId])).digest("hex");
    const input = limits.selection ?? {};
    const opt = input.modelOptions;
    const selectionHash = hasOverride(input) ? createHash("sha256").update(JSON.stringify([
      input.modelId, opt && typeof opt === "object" && !Array.isArray(opt) ? Object.entries(opt).sort(([a],[b]) => a.localeCompare(b)) : opt,
    ])).digest("hex") : undefined;
    const existing = getJobForMessageId(chatId, messageId);
    if (existing) {
      if (existing.message !== prompt || existing.subchatSelectionHash !== selectionHash) throw new SubchatRequestError(409, "This request ID was already used for a different message or model selection.");
      return { child, job: existing, deduplicated: true };
    }
    const modeId = checkPolicy(parent, child);
    if (listChildJobs(parent.job.id, parent.ownerId).length >= limits.maxChildren) {
      throw new SubchatRequestError(409, `A parent run may start at most ${limits.maxChildren} child runs.`);
    }
    const settings = selection(parent, child, input);
    const selectedChain = settings.projectLocked ? null : chatModelChain(parent.ownerId, child.id);
    const chain = selectedChain ? snapshotModelChain(parent.ownerId, selectedChain) : undefined;
    const step = chain?.steps[chain.index] ?? {modelId:settings.modelId, modelParams:settings.modelParams};
    const job = enqueueJob({
      chatId, userId: parent.ownerId, message: prompt, messageId,
      modeId, ...step, ...(selectionHash ? {subchatSelectionHash:selectionHash} : {}), ...(chain ? {modelChain:chain} : {}),
      parentChatId: parent.chat.id, parentJobId: parent.job.id,
      subagentTitle: child.title, subagentDedupeId: messageId,
      subagentRequired: limits.wait, subagentDepth: limits.depth,
      ...(limits.wait ? {} : { subagentAutoReview: true }),
      maxRuntimeMs: limits.timeoutMs,
    }, { beforeInsert: () => {
      if (!appendMessage(chatId, { id: messageId, role: "user", content: prompt }, parent.ownerId) ||
          !updateChat(chatId, { ...(hasOverride(input) || chain ? { ...step, modelParams:step.modelParams ?? [], ...(child.modelId !== step.modelId ? {agentId:null} : {}) } : {}), runStatus: "running", runUpdatedAt: new Date().toISOString() }, parent.ownerId, { metadataProjection: true })) {
        throw new SubchatRequestError(404, "Sub-chat not found in this chat.");
      }
    } });
    return { child, job, deduplicated: false };
  });
}

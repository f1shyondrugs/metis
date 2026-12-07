import { createHash } from "node:crypto";
import { enqueueJob, getJobForMessageId, listChildJobs } from "@/server/db/db-jobs";
import { appendMessage, getChatMetadata, getChatPage, getGlobalModelSettings, updateChat } from "@/server/db/db-store";
import { getDatabase, transaction } from "@/server/db/sqlite";
import { recentSubchatMessageEvents } from "@/server/db/db-subchat-inbox";
import { resolveSubchatModel } from "@/server/providers/subchat-models";
import type { AgentJob } from "@/server/chats/jobs";
import { allModes } from "@/shared/contracts/modes";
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
  return chat?.ownerId === ownerId && !chat.projectId && !chat.incognito ? chat : null;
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

export class SubchatRequestError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export function enqueueSubchatFollowUp(parent: Parent, chatId: string, prompt: string, requestId: string, limits: {
  maxChildren: number; depth: number; timeoutMs: number; wait: boolean;
}) {
  return transaction(() => {
    const child = getOwnedSubchat(parent.ownerId, parent.chat.id, chatId);
    if (!child) throw new SubchatRequestError(404, "Sub-chat not found in this chat.");
    const messageId = "subchat-" + createHash("sha256").update(JSON.stringify([parent.job.id, chatId, requestId])).digest("hex");
    const existing = getJobForMessageId(chatId, messageId);
    if (existing) {
      if (existing.message !== prompt) throw new SubchatRequestError(409, "This request ID was already used for a different message.");
      return { child, job: existing, deduplicated: true };
    }
    const parentMode = parent.job.modeId ?? parent.chat.sessionState?.modeId ?? "agent";
    const modeId = child.sessionState?.modeId ?? "agent";
    const modes = allModes(getGlobalModelSettings(parent.ownerId).customModes || []);
    const policy = modes.find(mode => mode.id === parentMode);
    const canDelegate = policy && (policy.toolOverrides?.delegate_subagent ?? policy.allowedCategories.includes("subagent"));
    if (!canDelegate || !modes.some(mode => mode.id === modeId) ||
        (parentMode !== "agent" && modeId !== parentMode) ||
        RUNTIME_MODES.indexOf(runtimeModeForChat(child)) > RUNTIME_MODES.indexOf(runtimeModeForChat(parent.chat))) {
      throw new SubchatRequestError(403, "The sub-chat's saved permissions are not allowed by the parent run.");
    }
    if (listChildJobs(parent.job.id, parent.ownerId).length >= limits.maxChildren) {
      throw new SubchatRequestError(409, `A parent run may start at most ${limits.maxChildren} child runs.`);
    }
    const modelId = resolveSubchatModel(parent.ownerId, child.modelId);
    if (!modelId) {
      throw new SubchatRequestError(409, "This sub-chat’s model is no longer available. Reconnect its provider or select an available model in the sub-chat.");
    }
    const job = enqueueJob({
      chatId, userId: parent.ownerId, message: prompt, messageId,
      modeId, modelId, modelParams: child.modelParams,
      parentChatId: parent.chat.id, parentJobId: parent.job.id,
      subagentTitle: child.title, subagentDedupeId: messageId,
      subagentRequired: limits.wait, subagentDepth: limits.depth,
      ...(limits.wait ? {} : { subagentAutoReview: true }),
      maxRuntimeMs: limits.timeoutMs,
    }, { beforeInsert: () => {
      if (!appendMessage(chatId, { id: messageId, role: "user", content: prompt }, parent.ownerId) ||
          !updateChat(chatId, { runStatus: "running", runUpdatedAt: new Date().toISOString() }, parent.ownerId, { metadataProjection: true })) {
        throw new SubchatRequestError(404, "Sub-chat not found in this chat.");
      }
    } });
    return { child, job, deduplicated: false };
  });
}

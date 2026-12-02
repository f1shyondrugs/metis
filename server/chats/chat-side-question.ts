import { createHash, randomUUID } from "node:crypto";
import { appendIndexedMessageInTransaction, createChat, getChatMetadata, getChatPage, saveChat, updateChat } from "@/server/db/db-store";
import { enqueueJob, getActiveParentJob } from "@/server/db/db-jobs";
import { isModelAllowed } from "@/server/providers/model-access";
import { getIdempotentResponse, saveIdempotentResponse } from "@/server/agents/shared-context";
import { transaction } from "@/server/db/sqlite";

export const SIDE_QUESTION_MAX_LENGTH = 2000;
type Receipt = { chatId: string; jobId: string; digest: string };

/** Snapshot a bounded, plain-text transcript, then submit to another private chat.
 * Do not link the job as a child: neither cancel path nor completion should affect the original run.
 */
export function startSideQuestion(parentChatId: string, userId: string, requestId: string, question: string) {
  const input = question.trim();
  if (!userId || !input || input.length > SIDE_QUESTION_MAX_LENGTH ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestId)) {
    return { status: "invalid" as const };
  }

  return transaction(() => {
    const source = getChatMetadata(parentChatId, userId);
    // Side questions initially support ordinary private chats only. Do not
    // declassify project, publicly shared, incognito or archived history.
    if (!source || source.ownerId !== userId || source.incognito || source.projectId ||
        source.archived || source.share?.active) return { status: "not_found" as const };

    const scope = "side-question:" + source.id;
    const digest = createHash("sha256").update(input).digest("hex");
    const prior = getIdempotentResponse<Receipt>(scope, requestId, userId, source.id);
    if (prior) {
      const existing = getChatMetadata(prior.chatId, userId);
      if (prior.digest !== digest || !existing || existing.ownerId !== userId ||
          existing.projectId || existing.incognito || existing.archived || existing.share?.active) {
        return { status: "conflict" as const };
      }
      return { status: "ok" as const, chatId: prior.chatId, jobId: prior.jobId };
    }

    const active = getActiveParentJob(source.id, userId);
    if (!active || !["queued", "running"].includes(active.status)) return { status: "not_running" as const };
    const modelId = active.modelId || source.modelId;
    if (!modelId || !isModelAllowed(userId, modelId)) return { status: "model_unavailable" as const };

    const snapshot = getChatPage(source.id, userId, 12, 0);
    if (!snapshot) return { status: "snapshot_unavailable" as const };
    const messages = snapshot.chat.messages
      .filter(message => (message.role === "assistant" || message.role === "user") && message.content.trim())
      .slice(-8)
      .map(message => ({
        id: randomUUID(),
        role: message.role,
        content: message.content.slice(0, 2000),
        createdAt: message.createdAt,
      }));

    const modelParams = active.modelParams ?? source.modelParams;
    const side = createChat("Side question · " + source.title.slice(0, 110), undefined, userId, { id: modelId, params: modelParams });
    saveChat({ ...side, messages, runtimeMode: "approval-required", sessionState: { modeId: "ask" } });
    const job = enqueueJob({
      chatId: side.id, userId, modeId: "ask", modelId, modelParams,
      messageId: requestId, message: input,
    }, { beforeInsert: () => {
      if (!appendIndexedMessageInTransaction(side.id, { id: requestId, role: "user", content: input }, userId)) {
        throw new Error("Side question message could not be saved");
      }
    } });
    if (!updateChat(side.id, { runStatus: "running", runUpdatedAt: new Date().toISOString(), queueMessage: job.queueMessage ?? null }, userId, { metadataProjection: true })) {
      throw new Error("Side question chat could not be updated");
    }
    saveIdempotentResponse<Receipt>(scope, requestId, { chatId: side.id, jobId: job.id, digest }, userId, source.id);
    return { status: "ok" as const, chatId: side.id, jobId: job.id };
  });
}

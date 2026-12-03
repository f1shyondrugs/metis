import path from "node:path";
import { chatUploadDir, type StoredAttachment } from "@/server/chats/uploads";
import { getPendingQuestion } from "@/server/db/db-questions";
import { requiresProtectedCredentials } from "@/packages/mcp-gateway/src/policy/credential-question-policy.mjs";
import { createUpload, getCompletedQuestionUpload, materializeQuestionUploads, type QuestionUploadScope } from "@/server/workspaces/file-upload-store";
import { validateOwnerAttachmentSize } from "@/server/settings/attachment-settings";
import { MAX_ATTACHMENTS } from "@/shared/attachments/upload-limits";

const uploadId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function assertOrdinaryUploadScope(ownerId: string, scope: QuestionUploadScope) {
  const pending = ownerId && typeof scope.questionId === "string" && uploadId.test(scope.questionId)
    ? getPendingQuestion(scope.questionId, ownerId)
    : null;
  if (!pending || pending.chatId !== scope.chatId || pending.status !== "waiting_for_user" ||
      !pending.ordinaryUploads || pending.secureBrowserInput || requiresProtectedCredentials(pending)) {
    throw new Error("Question uploads are not available");
  }
}

/** Server-only issuance: ownerId must come from authentication, not the request body. */
export function createQuestionUpload(ownerId: string, scope: QuestionUploadScope, file: Parameters<typeof createUpload>[1]) {
  assertOrdinaryUploadScope(ownerId, scope);
  return createUpload(ownerId, file, { questionScope: { chatId: scope.chatId, questionId: scope.questionId } });
}

/** Validate opaque references while the exact ordinary question is still pending. */
export function resolveQuestionUploads(ownerId: string, scope: QuestionUploadScope, refs: unknown) {
  assertOrdinaryUploadScope(ownerId, scope);
  const ids = parseQuestionUploadIds(refs);
  for (const id of ids) {
    const file = getCompletedQuestionUpload(ownerId, id, scope);
    validateOwnerAttachmentSize(file.size, file.name, ownerId);
  }
  return ids.length ? materializeQuestionUploads(ownerId, scope, ids) : [];
}

export function parseQuestionUploadIds(refs: unknown): string[] {
  if (!Array.isArray(refs) || refs.length > MAX_ATTACHMENTS ||
      !Array.from(refs).every(ref => typeof ref === "string" && uploadId.test(ref)) ||
      new Set(refs).size !== refs.length) {
    throw new Error("Invalid question upload references");
  }
  return refs;
}

// Only used in the leased tool response and the same job's durable continuation.
export function questionAgentAttachments(chatId: string, ownerId: string | undefined, files?: StoredAttachment[]) {
  return files?.length ? files.map(({ id, name, mimeType, size, storedName }) => ({
    id, name, mimeType, size, path: path.join(chatUploadDir(chatId, ownerId), storedName),
  })) : undefined;
}

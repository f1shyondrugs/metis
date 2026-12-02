import { randomUUID } from "node:crypto";
import { rmdirSync } from "node:fs";
import path from "node:path";
import { createChat, getChat, saveChat, type ChatMessage } from "@/server/db/db-store";
import { copySafeFile, ensureSafeDirectory, unlinkSafeFile } from "@/server/workspaces/safe-file-read";
import { transaction } from "@/server/db/sqlite";
import { chatUploadDir, resolveUploadPath } from "@/server/chats/uploads";

// Throw inside the transaction so an over-limit fork rolls back the new chat.
class ForkAttachmentLimitError extends Error {}

/** Copy the displayed conversation, not the original run, tools, sharing or permissions. */
export function forkChat(chatId: string, messageId: string, userId: string, { includeAttachments = true } = {}) {
  const written: string[] = [];
  let uploadDirectory: string | undefined;
  try {
    return transaction(() => {
      const source = getChat(chatId, userId);
      if (!source || source.incognito || source.ownerId !== userId) return { status: "not_found" as const };
      const boundary = source.messages.findIndex(message => message.id === messageId);
      if (boundary < 0) return { status: "not_found" as const };
      const prefix = source.messages.slice(0, boundary + 1);
      if (prefix.length > 1000) return { status: "too_large" as const };
      const target = createChat(`Fork: ${source.title.slice(0, 150)}`, undefined, userId, undefined,
        source.projectId ? { projectId: source.projectId } : undefined);
      const copies = new Map<string, string>();
      let bytes = 0;
      const messages: ChatMessage[] = prefix.map(message => {
        const attachments = (includeAttachments ? message.attachments : undefined)?.map(attachment => {
          let storedName = copies.get(attachment.storedName);
          if (!storedName) {
            const original = resolveUploadPath(source.id, attachment.storedName, userId);
            if (!original) return null;
            bytes += attachment.size;
            if (copies.size >= 100 || bytes > 64 * 1024 * 1024) throw new ForkAttachmentLimitError("Fork attachments exceed the copy limit");
            uploadDirectory ??= chatUploadDir(target.id, userId);
            ensureSafeDirectory(uploadDirectory, { mode: 0o700 });
            storedName = `${randomUUID()}-${path.basename(attachment.storedName).slice(-160)}`;
            const destination = path.join(uploadDirectory, storedName);
            copySafeFile(original, destination, { exclusive: true, mode: 0o600 });
            copies.set(attachment.storedName, storedName);
            written.push(destination);
          }
          return { ...attachment, id: randomUUID(), storedName };
        }).filter((attachment): attachment is NonNullable<typeof attachment> => attachment !== null);
        return {
          id: randomUUID(), role: message.role, content: message.content, createdAt: message.createdAt,
          ...(message.referenceText ? { referenceText: message.referenceText } : {}),
          ...(attachments?.length ? { attachments } : {}),
        };
      });
      const chat = saveChat({ ...target, messages });
      return { status: "ok" as const, chatId: chat.id };
    });
  } catch (error) {
    for (const file of written) { try { unlinkSafeFile(file); } catch {} }
    if (uploadDirectory) { try { rmdirSync(uploadDirectory); } catch {} }
    if (error instanceof ForkAttachmentLimitError) return { status: "attachments_too_large" as const };
    throw error;
  }
}

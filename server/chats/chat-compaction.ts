import { getActiveParentJob } from "@/server/db/db-jobs";
import { getChat, updateChat } from "@/server/db/db-store";

export type CompactionRequestStatus = "compacted" | "after_run" | "not_found";

/**
 * /compact for any provider. Native sessions (Claude Code, Codex, Antigravity)
 * lose their continuation and the next run starts from a bounded recap of
 * durable Metis history; Metis-owned history is compacted for that run even
 * below the automatic threshold. During an active run, the request applies
 * before the next turn so the running provider session is not torn down.
 */
export function requestChatCompaction(chatId: string, userId: string, now = new Date()): CompactionRequestStatus {
  const chat = getChat(chatId, userId);
  if (!chat) return "not_found";
  const running = Boolean(getActiveParentJob(chatId, userId));
  const updated = updateChat(chatId, {
    ...(running ? {} : { agentId: null }),
    sessionState: {
      compactRequestedAt: now.toISOString(),
      ...(running ? {} : { providerSessions: {} }),
    },
  }, userId);
  if (!updated) return "not_found";
  return running ? "after_run" : "compacted";
}

import { logError } from "@/server/runtime/error-logs";
import { type CompactionDecision } from "@/shared/model-picker/compaction-policy";

export type CompactionLogScope = {
  chatId: string;
  userId?: string;
  jobId?: string;
  providerId: string;
  modelId: string;
  windowSource?: string;
};

/**
 * Persists one line per compaction decision. Only identifiers and token counts
 * are recorded, never message content or connection data.
 */
export function compactionDecisionLogger(scope: CompactionLogScope) {
  return (decision: CompactionDecision) => {
    const { chatId, userId, ...rest } = scope;
    try {
      logError({
        level: decision.ineffective || decision.rejectedTokens ? "warn" : "info",
        source: "worker",
        chatId,
        userId,
        message: `compaction ${decision.action}: ${decision.reason} (${decision.trigger})`,
        context: { ...rest, ...decision },
      });
    } catch {
      // Logging must never break a run.
    }
  };
}

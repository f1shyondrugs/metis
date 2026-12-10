import { tool } from "ai";
import { type Chat } from "@/server/db/db-store";
import { providerModelsForConnection } from "@/server/providers/discovery";
import { type AgentJob } from "@/server/chats/jobs";
import { contextWindowForSelection } from "@/shared/model-picker/context-window";
import { type ProviderContext } from "@/server/providers/adapters/context";

export function effectiveModelParams(chat: Chat, job: AgentJob) {
  return Array.isArray(job.modelParams) ? job.modelParams : chat.modelParams;
}

/**
 * Auto-compaction: when the estimated token footprint of the history
 * approaches the model's context window, older messages are compressed
 * (tool-output style compaction keeps errors/summaries) so the run never
 * trips over the provider's input limit. The last few exchanges stay intact.
 */
/** Resolve the effective context window for the job's model (catalog value
 *  first, family inference fallback). Returns undefined when unknown —
 *  compaction is then skipped rather than guessing. */
export function resolvedContextWindow(context: ProviderContext): number | undefined {
  try {
    const discovered = providerModelsForConnection(context.connection)
      .find((model) => model.id === context.modelId);
    return contextWindowForSelection(
      discovered || { id: context.modelId, providerId: context.connection.providerKey },
      effectiveModelParams(context.chat, context.job),
    );
  } catch {
    return undefined;
  }
}

import { createHash } from "node:crypto";
import type { AgentJob } from "@/server/chats/jobs";
import type { ChatSessionState } from "@/server/db/store";
import { currentChatTodos } from "@/features/chat/transcript/chat-todos";

/** Stable across attempts of the same Goal; a revised Goal must not inherit old Tasks. */
export function goalChecklistScope(state: ChatSessionState | undefined): string | null {
  if (!state?.goal?.trim()) return null;
  return createHash("sha256").update(JSON.stringify([
    state.goalRevision ?? null, state.goal, state.goalOriginChatId ?? null, state.goalReferences ?? [],
  ])).digest("hex");
}

type TodoMessage = Parameters<typeof currentChatTodos>[0][number];

/** undefined = no checkpoint for this revision; null = expected evidence is unavailable. */
export function readGoalChecklistCheckpoint(
  state: ChatSessionState | undefined,
  job: Pick<AgentJob, "goalChecklistCheckpoint">,
  readMessage: (messageId: string) => TodoMessage | null | undefined,
) {
  const checkpoint = job.goalChecklistCheckpoint;
  if (!checkpoint || checkpoint.scope !== goalChecklistScope(state)) return undefined;
  const message = readMessage(checkpoint.messageId);
  return message?.id === checkpoint.messageId ? currentChatTodos([message]) : null;
}

/** Context identity, not a credential: authorization still requires the current run lease. */
export function goalCompletionToken(state: ChatSessionState | undefined, job: AgentJob): string | null {
  if (!state?.goal?.trim() || state.goalOriginChatId || !job.userId
    || job.incognito || job.automationId || job.automationRunId || job.parentJobId) return null;
  return createHash("sha256").update(JSON.stringify([
    job.id, job.userId, job.chatId, job.attempts, job.providerRetryCount ?? 0, job.modelId ?? null,
    state.goalRevision ?? null, state.goal, state.goalReferences ?? [],
  ])).digest("hex");
}

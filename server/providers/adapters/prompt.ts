import { tool, type ModelMessage } from "ai";
import { type Chat } from "@/server/db/db-store";
import { type AgentJob } from "@/server/chats/jobs";
import {
  contextModeOf,
  estimateContextTokens,
  lastMeasuredInputTokens,
  type ContextMode,
  contextWindowForSelection,
} from "@/shared/model-picker/context-window";
import { recoveryTranscript } from "@/server/providers/recovery-transcript";
import { buildProviderPrompt } from "@/server/providers/prompt-context";
import { chatTitleReminder, isDelegatedSubchat } from "@/server/chats/chat-title-reminder";
import { type CompactionDecision } from "@/shared/model-picker/compaction-policy";
import { COMPACTION_MARKER, compactIfNeeded } from "@/server/providers/adapters/compaction";
import { type CompactionEvent, type ProviderContext } from "@/server/providers/adapters/context";
import {
  chatToModelMessages,
  modelMessageText,
  serializeModelMessagesForPrompt,
} from "@/server/providers/adapters/messages";
import { effectiveModelParams, resolvedContextWindow } from "@/server/providers/adapters/token-usage";

export function providerTaskMessage(job: AgentJob) {
  return (
    job.resumePrompt?.trim() ||
    job.message ||
    "Continue the current task without repeating completed work."
  );
}

export function providerPrompt(
  job: AgentJob,
  toolNames?: ReadonlyArray<string>,
  nativeTools = false,
  _modelParams?: ReadonlyArray<{ id: string; value: string }> | null,
  provider = "alternative-provider",
) {
  return buildProviderPrompt({ job, toolNames, nativeTools, provider });
}

/** Compact chat history for Cursor SDK (string prompt) using the same 80% policy as AI-SDK providers. */
export function compactChatHistoryForPrompt(
  chat: Chat,
  options: {
    excludeMessageId?: string;
    contextWindow?: number;
    contextMode?: ContextMode;
    onCompaction?: (event: CompactionEvent) => void;
    maxChars?: number;
    measuredTokens?: number;
    onDecision?: (decision: CompactionDecision) => void;
  } = {},
): { text: string; compacted: boolean } {
  const messages = chatToModelMessages(chat, options.excludeMessageId);
  let compacted = false;
  const next = compactIfNeeded(
    messages,
    options.contextWindow,
    options.contextMode || "normal",
    (event) => {
      if (event.status === "completed") compacted = true;
      options.onCompaction?.(event);
    },
    options.measuredTokens ?? lastMeasuredInputTokens(chat),
    0,
    Boolean(chat.sessionState?.forceCompaction),
    options.onDecision,
  );
  let text = serializeModelMessagesForPrompt(next);
  const maxChars = options.maxChars ?? 120_000;
  if (text.length > maxChars) {
    text = `[Earlier persisted messages truncated to fit the model context]\n${text.slice(-maxChars)}`;
  }
  return { text, compacted };
}

export function modelMessages(
  chat: Chat,
  job: AgentJob,
  contextWindow?: number,
  contextMode: ContextMode = "normal",
  onCompaction?: (event: CompactionEvent) => void,
  reservedTokens = 0,
  onDecision?: (decision: CompactionDecision) => void,
): ModelMessage[] {
  // This run receives its own /btw entries at prepareStep, not a second time
  // from a freshly loaded transcript. Other runs keep their normal chat history.
  const messages = chatToModelMessages({ ...chat, messages:chat.messages.filter(m =>
    m.role !== "user" || !m.id.startsWith("btw:" + job.id + ":")) });
  if (!messages.some((message) => message.role === "user") && job.message?.trim()) {
    messages.push({ role: "user", content: job.message.trim() });
  }
  return compactIfNeeded(
    messages,
    contextWindow,
    contextMode,
    onCompaction,
    lastMeasuredInputTokens(chat),
    reservedTokens,
    Boolean(chat.sessionState?.forceCompaction),
    onDecision,
  );
}

export function estimateProviderInputTokens(
  chat: Chat,
  job: AgentJob,
  modelId: string,
) {
  const contextWindow = contextWindowForSelection(
    { id: modelId, providerId: job.modelId ? job.modelId.split(":")[0] : "" },
    effectiveModelParams(chat, job),
  );
  const instructions = providerPrompt(job);
  const messages = modelMessages(
    chat,
    job,
    contextWindow,
    contextModeOf(effectiveModelParams(chat, job)),
    undefined,
    estimateContextTokens(instructions),
  );
  // Includes the provider/system instructions plus the exact compacted chat
  // payload. Historical tool inputs/results are represented in modelMessages
  // as native tool-call/tool-result parts (text recap only after compaction).
  return Math.max(
    1,
    estimateContextTokens({
      instructions,
      messages,
    }),
  );
}

export function providerCurrentTurnPrompt(context: ProviderContext): string {
  // References and attachments are already resolved and bounded by providerPrompt.
  // The title note rides on the user's turn, not the system prompt: it changes
  // with the title and must not invalidate a provider's cached prefix.
  return [
    providerTaskMessage(context.job),
    titleReminderFor(context),
  ].filter(Boolean).join("\n\n");
}

function titleReminderFor(context: ProviderContext) {
  return chatTitleReminder(context.chat, {
    incognito: Boolean(context.job.incognito),
    delegated: isDelegatedSubchat(context.chat.id),
  });
}

/** Bound of the recap a native session restarts from after /compact. */
export const REQUESTED_COMPACTION_MAX_CHARS = 48_000;

export function nativeRecoveryPrompt(context: ProviderContext, maxChars = 120_000): string {
  const requested = Boolean(context.chat.sessionState?.forceCompaction);
  const limit = requested ? Math.min(maxChars, REQUESTED_COMPACTION_MAX_CHARS) : maxChars;
  compactChatHistoryForPrompt(context.chat, {
    excludeMessageId: context.job.messageId,
    contextWindow: resolvedContextWindow(context),
    contextMode: contextModeOf(effectiveModelParams(context.chat, context.job)),
    onCompaction: context.onCompaction,
    onDecision: context.onCompactionDecision,
    maxChars: limit,
  });
  const history = recoveryTranscript(context.chat, context.job.messageId, limit);
  if (!history) return providerCurrentTurnPrompt(context);
  return [
    providerCurrentTurnPrompt(context),
    requested
      ? `Compacted context ${COMPACTION_MARKER}: the user ran /compact, so this run starts a fresh session from this bounded checkpoint of durable Metis history. Preserve task state, decisions, changed files, tests/errors, and TODOs; do not replay or summarize it back to the user.`
      : `Recovery bootstrap ${COMPACTION_MARKER}: the native provider session was unavailable. This is a one-time bounded checkpoint from durable Metis history. Preserve task state, decisions, changed files, tests/errors, and TODOs; do not replay or summarize it back to the user.`,
    history,
  ].join("\n\n");
}

export function providerConversationPrompt(context: ProviderContext): string {
  const contextWindow = resolvedContextWindow(context);
  const messages = modelMessages(
    context.chat,
    context.job,
    contextWindow,
    contextModeOf(effectiveModelParams(context.chat, context.job)),
    context.onCompaction,
    estimateContextTokens(providerPrompt(context.job)),
    context.onCompactionDecision,
  );
  const history = messages
    .map((message) => `${message.role}: ${modelMessageText(message)}`)
    .join("\n");
  return [
    providerTaskMessage(context.job),
    titleReminderFor(context),
    "Compacted conversation context (follow the latest task and preserve state from files, todos, errors, and tool results):",
    history,
  ]
    .filter(Boolean)
    .join("\n\n");
}

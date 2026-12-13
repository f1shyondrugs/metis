import { tool, type ModelMessage } from "ai";
import { type ToolPart } from "@/server/db/db-store";
import { estimateContextTokens, type ContextMode } from "@/shared/model-picker/context-window";
import {
  compactionTargetTokens,
  compactionThresholdTokens,
  decideCompaction,
  ineffectiveCompactionMessage,
  plausibleContextTokens,
  type CompactionDecision,
} from "@/shared/model-picker/compaction-policy";
import { compress } from "@/server/providers";
import { type CompactionEvent } from "@/server/providers/adapters/context";
import { modelMessageText } from "@/server/providers/adapters/messages";

export function compactMessageRecap(message: ModelMessage): string {
  const text = modelMessageText(message);
  if (message.role !== "assistant" || !Array.isArray(message.content)) {
    return `${message.role}: ${text}`;
  }
  const tools: ToolPart[] = [];
  for (const part of message.content) {
    if (
      !part ||
      typeof part !== "object" ||
      !("type" in part) ||
      part.type !== "tool-call"
    )
      continue;
    tools.push({
      id: String("toolCallId" in part ? part.toolCallId : ""),
      name: String("toolName" in part ? part.toolName : "tool"),
      status: "completed",
      input:
        typeof ("input" in part ? part.input : undefined) === "string"
          ? String(part.input)
          : JSON.stringify("input" in part ? (part.input ?? {}) : {}),
    });
  }
  const recap = tools.length
    ? `\nTools already executed:\n${toolRecap(tools)}`
    : "";
  return `${message.role}: ${text}${recap}`;
}

export function toolRecap(tools: ToolPart[]) {
  return tools
    .map((item) => {
      const input = item.input ? ` input=${item.input.slice(0, 400)}` : "";
      const result =
        item.result && item.kind !== "read"
          ? ` result=${item.result.slice(0, 800)}`
          : "";
      return `- ${item.name} (${item.status})${item.path ? ` path=${item.path}` : ""}${input}${result}`;
    })
    .join("\n");
}

export const COMPACTION_MARKER = "[metis-context-recap:v1]";

export function boundedText(value: string, maxChars: number): string {
  if (value.length <= maxChars) return value;
  if (maxChars <= 32) return value.slice(0, maxChars);
  const tail = Math.floor(maxChars * 0.25);
  return `${value.slice(0, maxChars - tail - 32)} … [truncated] … ${value.slice(-tail)}`;
}

export function compactIfNeeded(
  messages: ModelMessage[],
  contextWindow?: number,
  contextMode: ContextMode = "normal",
  onCompaction?: (event: CompactionEvent) => void,
  measuredTokens?: number,
  reservedTokens = 0,
  /** /compact: compact now, even below the automatic threshold. */
  force = false,
  /** Receives every decision, for logging. */
  onDecision?: (decision: CompactionDecision) => void,
): ModelMessage[] {
  // System messages are authoritative input, never part of the recap or tail.
  const systemMessages = messages.filter((message) => message.role === "system");
  const conversation = messages.filter((message) => message.role !== "system");
  const window = contextWindow && contextWindow > 0 ? contextWindow : undefined;
  const systemTokens = systemMessages.reduce(
    (sum, message) => sum + estimateContextTokens(message),
    0,
  );
  const protectedTokens = systemTokens + Math.max(0, reservedTokens);
  const total = conversation.reduce(
    (sum, message) => sum + estimateContextTokens(message),
    0,
  );
  const decision = decideCompaction({
    window,
    measuredTokens,
    estimatedTokens: total + protectedTokens,
    protectedTokens,
    trigger: force ? "manual" : "auto",
    // One compact per pressure wave. A recap is already canonical; compacting it
    // again would drop the tail and break idempotency on the next runner step.
    alreadyCompacted: conversation.some((message) =>
      modelMessageText(message).includes(COMPACTION_MARKER),
    ),
  });
  if (decision.action === "compact" && conversation.length < 2) {
    onDecision?.({ ...decision, action: "skip", reason: "nothing_to_compact" });
    return messages;
  }
  if (decision.action === "skip") {
    onDecision?.(decision);
    if (window && decision.reason === "protected_exceeds_threshold") {
      onCompaction?.({
        type: "compaction",
        id: `context-compaction-${Date.now()}`,
        name: "context_compaction",
        kind: "compaction",
        systemTriggered: true,
        status: "error",
        message: ineffectiveCompactionMessage(decision.usedTokens ?? 0, window, protectedTokens),
      });
    }
    return messages;
  }
  // A measurement larger than the window is a telemetry error, never a size.
  const measured = plausibleContextTokens(measuredTokens, window).used;
  const beforeTokens = Math.max(total + protectedTokens, measured ?? 0);
  // Without a known window only a requested compaction gets here: halve history.
  const targetTokens = window
    ? compactionTargetTokens(window, contextMode)
    : protectedTokens + Math.max(256, Math.floor(total * 0.5));
  // Keep some room for history even when the fixed prompt eats the target.
  const budget = Math.max(
    targetTokens - protectedTokens,
    Math.min(512, Math.floor((window ?? 5_120) * 0.1)),
  );
  // Provider usage includes prompt material that is not fully represented by
  // the locally serialized transcript. When that measured value triggers the
  // compaction, translate the provider budget onto the local estimate scale;
  // otherwise every local message can appear to fit and nothing gets removed.
  const measuredConversation = measured ? Math.max(0, measured - protectedTokens) : undefined;
  let localBudget = measuredConversation && measuredConversation > total
    ? Math.max(1, Math.floor(budget * (total / measuredConversation)))
    : budget;
  // A requested compaction must actually shrink the history: keep at most
  // half of the current footprint (recap plus recent tail).
  if (force) localBudget = Math.min(localBudget, Math.max(256, Math.floor(total * 0.5)));

  const source = conversation;
  const protectedTail: ModelMessage[] = [];
  let tailTokens = 0;
  let index = source.length;
  const tailBudget = Math.floor(localBudget * 0.45);
  while (index > 0 && tailTokens < tailBudget) {
    index -= 1;
    const message = source[index];
    protectedTail.unshift(message);
    tailTokens += estimateContextTokens(message);
  }
  const oldMessages = source.slice(0, index);
  const compactionId = `context-compaction-${Date.now()}`;
  onCompaction?.({
    type: "compaction",
    id: compactionId,
    name: "context_compaction",
    kind: "compaction",
    systemTriggered: true,
    status: "started",
    beforeTokens,
    targetTokens,
    removedMessages: oldMessages.length,
  });
  const recap = oldMessages
    .map((message) => compress(compactMessageRecap(message), "stacked"))
    .join("\n")
    .replace(/\s+$/g, "");
  const recapPrefix = `Compressed conversation history ${COMPACTION_MARKER} (older messages were auto-compacted; preserve task state, files, todos, errors, and the latest tail):\n`;
  const recapBudget = Math.max(64, (localBudget - tailTokens - 8) * 4);
  let result: ModelMessage[] = [
    {
      role: "user",
      content: `${recapPrefix}${boundedText(recap, recapBudget)}`,
    },
    ...protectedTail,
  ];
  // A single giant tool result can fill the protected tail by itself. Bound
  // every message until the measured payload is within the effective budget.
  let trimPasses = 0;
  const maxTrimPasses = Math.max(8, result.length * 4);
  while (
    result.reduce((sum, message) => sum + estimateContextTokens(message), 0) >
      localBudget &&
    result.length > 1
  ) {
    const excess =
      result.reduce((sum, message) => sum + estimateContextTokens(message), 0) -
      localBudget;
    let candidateIndex = -1;
    let candidateChars = 0;
    for (let index = 1; index < result.length; index += 1) {
      const chars = modelMessageText(result[index]).length;
      if (chars > candidateChars) {
        candidateIndex = index;
        candidateChars = chars;
      }
    }
    if (candidateIndex < 0 || candidateChars <= 32) break;
    const candidate = result[candidateIndex];
    const allowed = Math.max(32, candidateChars - Math.max(1, excess) * 4);
    if (allowed >= candidateChars) break;
    result[candidateIndex] = {
      role: candidate.role,
      content: boundedText(modelMessageText(candidate), allowed),
    } as ModelMessage;
    trimPasses += 1;
    if (trimPasses >= maxTrimPasses) break;
  }
  if (
    result.reduce((sum, message) => sum + estimateContextTokens(message), 0) >
    localBudget
  ) {
    const last = result.at(-1);
    result = [
      {
        role: "user",
        content: `${recapPrefix}${boundedText(recap, Math.max(32, (localBudget - estimateContextTokens(last || "") - 2) * 4))}`,
      },
      ...(last
        ? [
            {
              role: last.role,
              content: boundedText(
                modelMessageText(last),
                Math.max(32, (localBudget - 2) * 4),
              ),
            } as ModelMessage,
          ]
        : []),
    ];
  }
  const afterTokens = protectedTokens + result.reduce(
    (sum, message) => sum + estimateContextTokens(message),
    0,
  );
  const ineffective = Boolean(window && afterTokens >= compactionThresholdTokens(window));
  onDecision?.({ ...decision, afterTokens, ...(ineffective ? { ineffective } : {}) });
  onCompaction?.({
    type: "compaction",
    id: compactionId,
    name: "context_compaction",
    kind: "compaction",
    systemTriggered: true,
    status: "completed",
    beforeTokens,
    targetTokens,
    afterTokens,
    removedMessages: oldMessages.length,
    ...(ineffective && window
      ? { message: ineffectiveCompactionMessage(afterTokens, window, protectedTokens) }
      : {}),
  });
  return [...systemMessages, ...result];
}

export function compactProviderMessages(
  messages: ModelMessage[],
  contextWindow: number,
  contextMode: ContextMode = "normal",
  onCompaction?: (event: CompactionEvent) => void,
  measuredTokens?: number,
  reservedTokens = 0,
  onDecision?: (decision: CompactionDecision) => void,
): ModelMessage[] {
  return compactIfNeeded(messages, contextWindow, contextMode, onCompaction, measuredTokens, reservedTokens, false, onDecision);
}

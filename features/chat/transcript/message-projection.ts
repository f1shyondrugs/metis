import type { MsgPart, ToolPart, Msg, Chat, Suggestion } from "@/shared/contracts/chat-client";
import { createMessageDerivationCache } from "@/features/chat/transcript/message-derivation-cache";
import { stripTranscriptDump } from "@/shared/contracts/agent-transcript";
import { isLegacyCodexNoiseTool } from "@/features/chat/transcript/chat-message-parts";
import { reconcileChatMessageWindow } from "@/features/chat/session/chat-message-window";
import { orderInlineBtw } from "./inline-btw-order";
import { mergeChatMessages } from "@/shared/contracts/tool-call-display";

export function flatFromParts(parts: MsgPart[]): {
  content: string;
  thinking?: string;
  thinkingDone?: boolean;
  thinkingDurationMs?: number;
  tools?: ToolPart[];
} {
  let content = "";
  let thinking: string | undefined;
  let thinkingDone: boolean | undefined;
  let thinkingDurationMs: number | undefined;
  const tools: ToolPart[] = [];
  for (const p of parts) {
    if (p.type === "thinking") {
      thinking = p.content;
      thinkingDone = p.done;
      thinkingDurationMs = p.durationMs;
    } else if (p.type === "tool") {
      tools.push({
        id: p.id,
        name: p.name,
        status: p.status,
        detail: p.detail,
        kind: p.kind,
        path: p.path,
        diff: p.diff,
        input: p.input,
        result: p.result,
        resultUrl: p.resultUrl, inputUrl: p.inputUrl,
        subagent: p.subagent,
        todos: p.todos,
      });
    } else if (p.type === "text") {
      content += p.content;
    }
  }
  return {
    content,
    thinking,
    thinkingDone,
    thinkingDurationMs,
    tools: tools.length ? tools : undefined,
  };
}

export function withSyncedFlat(parts: MsgPart[], extra: Partial<Msg> = {}): Partial<Msg> {
  const flat = flatFromParts(parts);
  return { ...flat, parts, ...extra };
}

export const deriveAssistantView = createMessageDerivationCache<Msg>();

export const deriveMessageSources = createMessageDerivationCache<Msg>();

export const deriveMessageTokens = createMessageDerivationCache<Msg>();

export function stripInlineThinkingBlocks(content: string) {
  return content
    .replace(/<thinking\s*>[\s\S]*?(?:<\/thinking\s*>|$)/gi, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function stripAssistantControlBlocks(content: string) {
  return stripTranscriptDump(content)
    .replace(/```sources\s*[\s\S]*?```/gi, "")
    .replace(/```suggestions\s*[\s\S]*?```/gi, "")
    .replace(/```chat(?:\s+[^\n]*)?\s*[\s\S]*?```/gi, "")
    .replace(/```(?:plan|canvas)(?:\s+[^\n]*)?\s*[\s\S]*?```/gi, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function mapApiMessages(
  messages: Chat["messages"],
  runStatus?: Chat["runStatus"],
): Msg[] {
  const latestAssistantId = runStatus === "error"
    ? [...messages].reverse().find((message) => message.role === "assistant")?.id
    : undefined;
  return orderInlineBtw(messages).map((m) => {
    const legacyError = !m.errorMessage &&
      m.role === "assistant" &&
      (m.id === latestAssistantId || /^⚠\s*/.test(m.content))
      ? m.content.replace(/^⚠\s*/, "").trim() || "Agent run failed."
      : "";
    const visibleTools = (m.tools || []).filter((tool) => !isLegacyCodexNoiseTool(tool));
    const persistedParts = m.parts as MsgPart[] | undefined;
    const base = {
      id: m.id,
      role: m.role,
      programEvent: m.programEvent,
      questionAnswer: m.questionAnswer,
      btwReplyId: m.btwReplyId,
      btwCursor: m.btwCursor,
      importedTextEncoding: m.importedTextEncoding,
      contextTokenEstimate: m.contextTokenEstimate,
      eventsUrl: m.eventsUrl, eventOffset: m.eventOffset, historyPosition: m.historyPosition, contentUrl: m.contentUrl,
      content: legacyError ? "" : m.content,
      errorMessage: m.errorMessage || legacyError || undefined,
      referenceText: m.referenceText,
      createdAt: m.createdAt,
      thinking: m.thinking,
      thinkingDone: Boolean(m.thinking),
      tools: visibleTools,
      parts: persistedParts,
      references: m.references,
      authorId: m.authorId,
      authorName: m.authorName,
      suggestions: normalizeSuggestions(m.suggestions),
      runMetadata: m.runMetadata,
      attachments: m.attachments,
    };
    return {
      ...base,
      ...reconcileChatMessageWindow({
        parts: base.parts,
        content: base.content,
        thinking: base.thinking,
        thinkingDone: base.thinkingDone,
        tools: base.tools,
        eventOffset: base.eventOffset,
        eventsUrl: base.eventsUrl,
        contentUrl: base.contentUrl,
      }, part => part.type !== "tool" || !isLegacyCodexNoiseTool(part)),
    };
  });
}

export function normalizeSuggestions(value: unknown): Suggestion[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => {
      if (typeof item === "string" && item.trim()) {
        return { label: item.trim(), prompt: item.trim() };
      }
      if (!item || typeof item !== "object") return null;
      const candidate = item as { label?: unknown; prompt?: unknown };
      if (
        typeof candidate.label !== "string" ||
        typeof candidate.prompt !== "string" ||
        !candidate.label.trim() ||
        !candidate.prompt.trim()
      ) return null;
      return { label: candidate.label.trim(), prompt: candidate.prompt.trim() };
    })
    .filter((item): item is Suggestion => Boolean(item))
    .slice(0, 5);
}

export function mergeMessages(current: Msg[], incoming: Msg[], streamedAssistantId?: string): Msg[] {
  return orderInlineBtw(mergeChatMessages(current, incoming, streamedAssistantId));
}

export function prependMessages(current: Msg[], incoming: Msg[]): Msg[] {
  const existing = new Set(current.map((message) => message.id));
  return [...incoming.filter((message) => !existing.has(message.id)), ...current];
}

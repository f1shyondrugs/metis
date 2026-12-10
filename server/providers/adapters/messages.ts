import { tool, type ModelMessage } from "ai";
import { type Chat } from "@/server/db/db-store";
import { parseToolInput } from "@/server/providers/adapters/helpers";

export function modelMessageText(message: ModelMessage): string {
  if (typeof message.content === "string") return message.content;
  if (!Array.isArray(message.content)) return "";
  return message.content
    .map((part) => {
      if (!part || typeof part !== "object") return String(part ?? "");
      try {
        return JSON.stringify(part);
      } catch {
        return String(part);
      }
    })
    .join("\n");
}

export function stripProviderReasoning(messages: ModelMessage[]): ModelMessage[] {
  return messages.map((message) => {
    if (message.role !== "assistant" || typeof message.content === "string")
      return message;
    return {
      ...message,
      content: message.content.filter((part) => part.type !== "reasoning"),
    };
  });
}

export function chatToModelMessages(
  chat: Chat,
  excludeMessageId?: string,
): ModelMessage[] {
  const messages: ModelMessage[] = [];
  for (const message of chat.messages) {
    if (excludeMessageId && message.id === excludeMessageId) continue;
    if (message.role !== "user" && message.role !== "assistant") continue;
    const content = message.content.trim();
    const tools = message.tools || [];
    if (!content && !tools.length) continue;
    if (message.role === "user") {
      if (content) messages.push({ role: "user", content });
      continue;
    }
    if (!tools.length) {
      messages.push({ role: "assistant", content: content });
      continue;
    }
    messages.push({
      role: "assistant",
      content: [
        ...(content ? [{ type: "text" as const, text: content }] : []),
        ...tools.map((item) => ({
          type: "tool-call" as const,
          toolCallId: item.id,
          toolName: item.name,
          input: parseToolInput(item.input),
        })),
      ],
    });
    messages.push({
      role: "tool",
      content: tools.map((item) => ({
        type: "tool-result" as const,
        toolCallId: item.id,
        toolName: item.name,
        output:
          item.status === "error"
            ? { type: "error-text" as const, value: item.result || item.status }
            : { type: "text" as const, value: item.result || item.status },
      })),
    });
  }
  return messages;
}

export function serializeModelMessagesForPrompt(messages: ModelMessage[]): string {
  const blocks: string[] = [];
  for (const message of messages) {
    const text = modelMessageText(message).trim();
    if (!text) continue;
    const speaker =
      message.role === "user"
        ? "User"
        : message.role === "assistant"
          ? "Assistant"
          : "Tool";
    blocks.push(`${speaker}:\n${text}`);
  }
  return blocks.join("\n\n");
}

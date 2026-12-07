import type { ChatMessage, ToolPart } from "@/server/db/store";
import { innerToolName } from "@/shared/contracts/tool-call-display";

function isPrivateTitleTool(tool: ToolPart): boolean {
  const name = innerToolName(tool.name, tool.input);
  return /(?:^|__)list_chat_titles$/i.test(name)
    || /(?:^|__)list_chat_titles$/i.test(tool.researchToolName ?? "");
}

/** A tool result and the assistant text that may summarize it belong to the same private turn. */
function isPrivateContextTool(tool: ToolPart) {
  if (isPrivateTitleTool(tool)) return true;
  const privateMemory = /(?:^|__)(?:list_memories|(?:add|edit|delete)_memory)$/i;
  return privateMemory.test(innerToolName(tool.name, tool.input, tool.result))
    || privateMemory.test(tool.researchToolName ?? "");
}

export function hasPrivateContextTool(message: ChatMessage) {
  return Boolean(message.tools?.some(isPrivateContextTool)
    || message.parts?.some(part => part.type === "tool" && isPrivateContextTool(part)));
}

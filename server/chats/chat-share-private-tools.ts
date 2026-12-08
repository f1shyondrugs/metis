import type { ChatMessage, ToolPart } from "@/server/db/store";
import { innerToolName } from "@/shared/contracts/tool-call-display";

/** A tool result and the assistant text that may summarize it belong to the same private turn. */
function isPrivateContextTool(tool: ToolPart) {
  const privateLookup = /(?:^|__)(?:list_chat_titles|subchat_search|list_memories|(?:add|edit|delete)_memory)$/i;
  // Providers may qualify the outer router as mcp__<server>__call_mcp_tool.
  const outer = tool.name.split("__").at(-1) || tool.name;
  return privateLookup.test(innerToolName(outer, tool.input, tool.result))
    || privateLookup.test(tool.researchToolName ?? "");
}

export function hasPrivateContextTool(message: ChatMessage) {
  return Boolean(message.tools?.some(isPrivateContextTool)
    || message.parts?.some(part => part.type === "tool" && isPrivateContextTool(part)));
}

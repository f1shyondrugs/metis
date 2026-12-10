import { subagentMetadataFromTool } from "@/shared/contracts/subagent-tool";
import { loadToolPayload, type FullToolPayload } from "@/shared/references/tool-result-client";

type SubagentTool = {
  name: string;
  kind?: string;
  input?: string;
  result?: string;
  inputUrl?: string;
  resultUrl?: string;
  subagent?: { chatId?: string } | null;
};

function chatIdFrom(tool: SubagentTool, payload?: FullToolPayload) {
  const input = payload?.input ?? tool.input;
  const result = payload?.result ?? tool.result;
  return payload?.subagent?.chatId
    || subagentMetadataFromTool(tool.name, input, result, tool.kind)?.chatId
    || undefined;
}

/**
 * The real Metis chat behind a delegation tool call. Older or compact tool
 * rows can lack the sub-chat metadata; the full tool result still names it.
 * Returns undefined for provider-native agents that never had a Metis chat.
 */
export async function resolveSubagentChatId(
  tool: SubagentTool,
  load: (url: string) => Promise<FullToolPayload> = loadToolPayload,
): Promise<string | undefined> {
  const known = tool.subagent?.chatId || chatIdFrom(tool);
  if (known) return known;
  const url = tool.inputUrl || tool.resultUrl;
  if (!url) return undefined;
  try {
    return chatIdFrom(tool, await load(url));
  } catch {
    return undefined;
  }
}

import { acpCliAdapter } from "../adapters/acp-cli";

export const GROK_MCP_ONLY_ARGS = [
  "--tools",
  "",
  "--no-subagents",
  "--disable-web-search",
  "agent",
  "stdio",
] as const;

export const grokAdapter = acpCliAdapter({
  key: "grok-cli",
  runtimeId: "grok",
  binary: "grok",
  args: GROK_MCP_ONLY_ARGS,
});

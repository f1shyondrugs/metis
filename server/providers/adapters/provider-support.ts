// Barrel: provider-support was split by responsibility into sibling modules.
// Existing importers keep using this path; new code may import the modules directly.
export {
  type CompactionEvent,
  type ProviderContext,
  type Usage,
  finalizeAlternativeTools,
} from "@/server/providers/adapters/context";
export {
  providerLanguageTools,
  providerNativeSearchTools,
  providerRemoteTools,
} from "@/server/providers/adapters/remote-tools";
export {
  asRecord,
  asString,
  inheritedEnv,
  streamErrorText,
} from "@/server/providers/adapters/helpers";
export {
  chatToModelMessages,
  serializeModelMessagesForPrompt,
  stripProviderReasoning,
} from "@/server/providers/adapters/messages";
export {
  effectiveModelParams,
  resolvedContextWindow,
} from "@/server/providers/adapters/token-usage";
export {
  COMPACTION_MARKER,
  boundedText,
  compactIfNeeded,
  compactMessageRecap,
  compactProviderMessages,
  toolRecap,
} from "@/server/providers/adapters/compaction";
export {
  REQUESTED_COMPACTION_MAX_CHARS,
  compactChatHistoryForPrompt,
  estimateProviderInputTokens,
  modelMessages,
  nativeRecoveryPrompt,
  providerConversationPrompt,
  providerCurrentTurnPrompt,
  providerPrompt,
  providerTaskMessage,
} from "@/server/providers/adapters/prompt";
export {
  aiModel,
  aiReasoningForSelection,
  anthropicProviderOptionsForSelection,
  compatibleProviderOptionsForSelection,
  providerOptionsFor,
} from "@/server/providers/adapters/options";
export {
  consumeAiStream,
} from "@/server/providers/adapters/stream";
export {
  agentToolsFor,
  modeMcpEnv,
  providerMcpContext,
  stdioGatewayConfig,
} from "@/server/providers/adapters/mcp-tools";

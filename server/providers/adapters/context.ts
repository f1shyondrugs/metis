import { tool } from "ai";
import { type Chat, type ToolPart } from "@/server/db/db-store";
import { type ProviderConnectionWithSecret } from "@/server/providers/provider-connections";
import { type AgentJob } from "@/server/chats/jobs";
import { type UserExecutionIdentity } from "@/server/auth/user-access";
import { type CompactionDecision } from "@/shared/model-picker/compaction-policy";

export type Usage = {
  inputTokens?: number;
  outputTokens?: number;
  cachedInputTokens?: number;
  cacheWriteInputTokens?: number;
  totalTokens?: number;
  totalProcessedTokens?: number;
  usedTokens?: number;
  maxTokens?: number;
  maxOutputTokens?: number;
  compactsAutomatically?: boolean;
  autoCompactThreshold?: number;
  costUsd?: number;
};

export type ProviderContext = {
  job: AgentJob;
  chat: Chat;
  connection: ProviderConnectionWithSecret;
  modelId: string;
  webVerifiedIdentity?: UserExecutionIdentity;
  signal: AbortSignal;
  onText: (value: string) => void;
  onTool: (tool: ToolPart) => void;
  onThinking: (data: {
    text?: string;
    replace?: boolean;
    done?: boolean;
    durationMs?: number;
  }) => void;
  onStream: (data: Record<string, unknown>) => void;
  onCompaction: (event: CompactionEvent) => void;
  /** Audit hook: every compaction decision, including skips. */
  onCompactionDecision?: (decision: CompactionDecision) => void;
};

export function finalizeAlternativeTools(tools: ToolPart[]) {
  for (const tool of tools) {
    if (tool.status !== "running") continue;
    tool.status = "error";
    tool.result ||= "Provider ended before returning a tool result.";
  }
}

export type CompactionEvent = {
  type: "compaction";
  id: string;
  name: "context_compaction";
  kind: "compaction";
  systemTriggered: true;
  status: "started" | "completed" | "error";
  beforeTokens?: number;
  targetTokens?: number;
  afterTokens?: number;
  removedMessages?: number;
  message?: string;
};

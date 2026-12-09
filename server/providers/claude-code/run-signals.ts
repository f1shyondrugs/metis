import type { CompactionEvent } from "@/server/providers/adapters/provider-support";
import { CONTEXT_COMPACT_RATIO } from "@/shared/model-picker/context-window";

type Record_ = Record<string, unknown>;
const record = (value: unknown): Record_ =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record_ : {};
const num = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;

export type ClaudeRunSignalSink = {
  onThinking: (data: { text?: string; done?: boolean }) => void;
  onCompaction: (event: CompactionEvent) => void;
  onStream: (data: Record<string, unknown>) => void;
};

/**
 * Turns Claude Code liveness signals into Metis progress:
 * - thinking deltas become visible thinking (and keep the stall watchdog fed),
 * - native auto-compaction (status "compacting" + compact_boundary) becomes the
 *   regular Context Compaction status line,
 * - every other SDK message (signatures, message_start, api_retry, hook
 *   progress, …) is a throttled heartbeat, so a long silent reasoning or
 *   compaction phase is not mistaken for a stalled provider.
 */
export function createClaudeRunSignals(sink: ClaudeRunSignalSink, options: {
  heartbeatMs?: number;
  now?: () => number;
  id?: () => string;
} = {}) {
  const heartbeatMs = options.heartbeatMs ?? 15_000;
  const now = options.now ?? Date.now;
  let lastHeartbeat = 0;
  let thinking = false;
  let compaction: CompactionEvent | null = null;
  let sequence = 0;
  const nextId = options.id ?? (() => `claude-compaction-${Date.now()}-${++sequence}`);

  const heartbeat = (phase: string) => {
    const at = now();
    if (at - lastHeartbeat < heartbeatMs) return;
    lastHeartbeat = at;
    sink.onStream({ type: "runtime.progress", provider: "claude-agent", phase });
  };
  const endThinking = () => {
    if (!thinking) return;
    thinking = false;
    sink.onThinking({ done: true });
  };
  const compactionEvent = (patch: Partial<CompactionEvent>): CompactionEvent => ({
    type: "compaction",
    id: compaction?.id ?? nextId(),
    name: "context_compaction",
    kind: "compaction",
    systemTriggered: true,
    status: "started",
    ...(compaction || {}),
    ...patch,
  } as CompactionEvent);

  return {
    handle(message: Record_) {
      if (message.type === "stream_event") {
        const event = record(message.event);
        const delta = record(event.delta);
        if (delta.type === "thinking_delta") {
          const text = typeof delta.thinking === "string" ? delta.thinking : "";
          thinking = true;
          if (text) sink.onThinking({ text });
          else heartbeat("thinking");
          return;
        }
        if (event.type === "content_block_stop" || delta.type === "text_delta") endThinking();
        if (delta.type !== "text_delta") heartbeat(String(event.type || "stream"));
        return;
      }
      if (message.type === "system" && message.subtype === "status") {
        if (message.status === "compacting") {
          compaction = compactionEvent({ status: "started", message: "Claude Code is compacting the conversation." });
          sink.onCompaction(compaction);
          return;
        }
        if (compaction && message.compact_result === "failed") {
          sink.onCompaction(compactionEvent({
            status: "error",
            message: typeof message.compact_error === "string" && message.compact_error
              ? message.compact_error
              : "Claude Code could not compact the conversation.",
          }));
          compaction = null;
          return;
        }
        heartbeat("status");
        return;
      }
      if (message.type === "system" && message.subtype === "compact_boundary") {
        const meta = record(message.compact_metadata);
        const before = num(meta.pre_tokens);
        const after = num(meta.post_tokens);
        sink.onCompaction(compactionEvent({
          status: "completed",
          ...(before !== undefined ? { beforeTokens: before } : {}),
          ...(after !== undefined ? { afterTokens: after } : {}),
          message: meta.trigger === "manual"
            ? "Claude Code compacted the conversation."
            : "Claude Code compacted the conversation automatically.",
        }));
        compaction = null;
        return;
      }
      if (message.type === "assistant" || message.type === "user") endThinking();
      heartbeat(String(message.type || "message"));
    },
    finish() {
      endThinking();
    },
  };
}

/** Claude Code's minimum accepted auto-compact window. */
export const CLAUDE_MIN_AUTO_COMPACT_WINDOW = 100_000;

/**
 * Claude Code setting `autoCompactWindow` for Metis' global rule: compact at
 * CONTEXT_COMPACT_RATIO of the effective window (as Codex does with
 * model_auto_compact_token_limit). Unknown windows keep Claude's default.
 */
export function claudeAutoCompactWindow(contextWindow: number | undefined): number | undefined {
  if (typeof contextWindow !== "number" || !Number.isFinite(contextWindow) || contextWindow <= 0) return undefined;
  return Math.min(2_000_000, Math.max(CLAUDE_MIN_AUTO_COMPACT_WINDOW, Math.floor(contextWindow * CONTEXT_COMPACT_RATIO)));
}

// Transcript layout: turns stored assistant parts into display blocks.
import { isToolRunning } from "./status";
import { withEnrichedToolDisplay } from "./enrichment";

function joinAssistantText(left: string, right: string): string {
  if (!left) return right;
  if (!right) return left;
  if (/\s$/.test(left) || /^\s/.test(right)) return left + right;
  return `${left}\n\n${right}`;
}

export type ContextCompactionBlock = {
  type: "compaction";
  id?: string;
  status: "started" | "completed" | "error";
  beforeTokens?: number;
  targetTokens?: number;
  afterTokens?: number;
  removedMessages?: number;
  message?: string;
};

export type AssistantViewBlock<TTool> =
  | import("../provider-retry").ProviderRetryPart
  | import("../../../shared/domain/chat/run-control-event").RunControlPart
  | { type: "thinking"; content: string; done?: boolean; durationMs?: number }
  | ContextCompactionBlock
  | { type: "text"; content: string }
  | {
 type: "tools";
 tools: TTool[];
 thinking?: { content: string; done?: boolean; durationMs?: number };
 };

type LayoutPart<TTool> =
  | import("../provider-retry").ProviderRetryPart
  | import("../../../shared/domain/chat/run-control-event").RunControlPart
  | { type: "thinking"; content: string; done?: boolean; durationMs?: number }
  | ContextCompactionBlock
  | { type: "text"; content: string }
  | ({ type: "tool" } & TTool);

// Transcript reducers replace changed parts and keep unchanged part objects.
// Reusing the enriched tool for an unchanged part keeps memoized tool rows
// stable while a long run streams. The shallow snapshot also catches legacy
// in-place edits.
const layoutToolCache = new WeakMap<object, { snapshot: Record<string, unknown>; tool: unknown }>();
function shallowSame(a: Record<string, unknown>, b: Record<string, unknown>) {
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  for (const key of keys) if (!Object.is(a[key], b[key])) return false;
  return true;
}
function cachedLayoutTool<T>(part: object, build: () => T): T {
  const source = part as Record<string, unknown>;
  const cached = layoutToolCache.get(part);
  if (cached && shallowSame(cached.snapshot, source)) return cached.tool as T;
  const tool = build();
  layoutToolCache.set(part, { snapshot: { ...source }, tool });
  return tool;
}

export function layoutAssistantParts<TTool extends { kind?: string }>(
  parts: Array<LayoutPart<TTool>>,
): AssistantViewBlock<TTool>[] {
  // Every tool uses the same activity stream. Only updates to the same call
  // identity merge; separate calls keep their place, including task updates.
  const byIdentity = new Map<string, { entry: TTool & { type: "tool" }; index: number }>();
  const compactionIds = new Set(parts.flatMap(part => part.type === "compaction" && part.id ? [part.id] : []));
  const normalized: Array<LayoutPart<TTool>> = [];
  for (const part of parts) {
    if (part.type !== "tool") {
      normalized.push(part);
      continue;
    }
    const entry = cachedLayoutTool(part, () => {
      const { type: _type, ...tool } = part;
      void _type;
      return { type: "tool" as const, ...withEnrichedToolDisplay(tool as unknown as TTool & {
        name?: string; input?: string; result?: string; kind?: string;
      }) as unknown as TTool };
    });
    const next = entry as unknown as TTool;
    const represented = next as TTool & { id?: string; callId?: string; name?: string };
    if (represented.name?.trim().toLowerCase() === "context_compaction"
      && [represented.id, represented.callId].some(id => id && compactionIds.has(id))) {
      // Retain the structured event, not the legacy tool mirror of its ID.
      continue;
    }
    const key = toolIdentity(next);
    const existing = byIdentity.get(key);
    if (existing) {
      // Never mutate a cached entry; a merged update gets its own object.
      const merged = { ...existing.entry, ...entry };
      byIdentity.set(key, { entry: merged, index: existing.index });
      normalized[existing.index] = merged;
    } else {
      byIdentity.set(key, { entry, index: normalized.length });
      normalized.push(entry);
    }
  }

  const blocks: AssistantViewBlock<TTool>[] = [];
  let tools: TTool[] = [];
  let thinking: { content: string; done?: boolean; durationMs?: number } | undefined;
  const flushTools = () => {
    if (!tools.length) return;
    blocks.push({ type: "tools", tools, ...(thinking ? { thinking } : {}) });
    tools = [];
    thinking = undefined;
  };
  const flushThinking = () => {
    if (!thinking) return;
    blocks.push({ type: "thinking", ...thinking });
    thinking = undefined;
  };
  for (const part of normalized) {
    if (part.type === "thinking") {
      flushTools();
      thinking = mergeBlockThinking(thinking, part);
    } else if (part.type === "compaction" || part.type === "provider-retry" || part.type === "model-switch" || part.type === "provider-wait") {
      flushTools();
      flushThinking();
      blocks.push(part);
    } else if (part.type === "text") {
      if (!part.content.trim()) continue;
      flushTools();
      flushThinking();
      const last = blocks.at(-1);
      if (last?.type === "text") last.content = joinAssistantText(last.content, part.content);
      else blocks.push({ type: "text", content: part.content });
    } else {
      const legacy = part as TTool & { id?: string; name?: string; detail?: string; status?: string };
      if (legacy.name?.trim().toLowerCase() === "context_compaction") {
        flushTools();
        flushThinking();
        blocks.push({
          type: "compaction", id: legacy.id, message: legacy.detail,
          status: isToolRunning(legacy.status) || legacy.status === "started" ? "started"
            : /^(error|failed|canceled|cancelled)$/i.test(legacy.status || "") ? "error" : "completed",
        });
      } else tools.push(part);
    }
  }
  flushTools();
  flushThinking();
  return coalesceActivityBlocks(blocks);
}

function toolIdentity<TTool extends { kind?: string }>(tool: TTool): string {
  const value = tool as TTool & { id?: string; callId?: string; name?: string; input?: string; result?: string };
  const callId = value.callId?.trim() || value.id?.trim();
  if (callId) return `call:${callId}`;
  let input = value.input || "";
  try {
    const parsed = JSON.parse(input) as Record<string, unknown>;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const nested = parsed.arguments ?? parsed.args;
      if (nested !== undefined) input = typeof nested === "string" ? nested : JSON.stringify(nested);
    }
  } catch {
    // Streamed or plain-text arguments still participate in the fingerprint.
  }
  return `fingerprint:${JSON.stringify([value.kind || "", value.name || "", input])}`;
}

function mergeBlockThinking(
 a?: { content: string; done?: boolean; durationMs?: number },
 b?: { content: string; done?: boolean; durationMs?: number },
) {
 if (!a) return b;
 if (!b) return a;
 return {
 content: [a.content, b.content].filter(Boolean).join("\n\n"),
 done: a.done !== false && b.done !== false,
 durationMs: (a.durationMs || 0) + (b.durationMs || 0) || b.durationMs || a.durationMs,
 };
}

function coalesceActivityBlocks<TTool extends { kind?: string }>(
 blocks: AssistantViewBlock<TTool>[],
): AssistantViewBlock<TTool>[] {
 const out: AssistantViewBlock<TTool>[] = [];
 for (const block of blocks) {
 const last = out.at(-1);
 if (block.type === "tools" && last?.type === "thinking") {
 out.pop();
 out.push({
 type: "tools",
 tools: block.tools,
 thinking: mergeBlockThinking(
 { content: last.content, done: last.done, durationMs: last.durationMs },
 block.thinking,
 ),
 });
 continue;
 }
 if (block.type === "thinking" && last?.type === "tools") {
 last.thinking = mergeBlockThinking(last.thinking, {
 content: block.content,
 done: block.done,
 durationMs: block.durationMs,
 });
 continue;
 }
 if (block.type === "tools" && last?.type === "tools") {
 last.tools = [...last.tools, ...block.tools];
 last.thinking = mergeBlockThinking(last.thinking, block.thinking);
 continue;
 }
 out.push(block);
 }
 return out;
}

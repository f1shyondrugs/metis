import assert from "node:assert/strict";
import test from "node:test";
import { createClaudeRunSignals } from "../server/providers/claude-code/run-signals";
import type { CompactionEvent } from "../server/providers/adapters/provider-support";

function harness(heartbeatMs = 15_000) {
  let clock = 0;
  const thinking: Array<{ text?: string; done?: boolean }> = [];
  const compactions: CompactionEvent[] = [];
  const streams: Array<Record<string, unknown>> = [];
  const signals = createClaudeRunSignals({
    onThinking: (data) => thinking.push(data),
    onCompaction: (event) => compactions.push(event),
    onStream: (data) => streams.push(data),
  }, { heartbeatMs, now: () => clock, id: () => "c1" });
  return { signals, thinking, compactions, streams, tick: (ms: number) => { clock += ms; } };
}

test("native Claude auto-compaction becomes one started→completed compaction line", () => {
  const h = harness();
  h.signals.handle({ type: "system", subtype: "status", status: "compacting" });
  h.signals.handle({ type: "system", subtype: "compact_boundary", compact_metadata: { trigger: "auto", pre_tokens: 812_000, post_tokens: 41_000 } });
  assert.deepEqual(h.compactions.map(e => [e.id, e.status]), [["c1", "started"], ["c1", "completed"]]);
  assert.equal(h.compactions[1].beforeTokens, 812_000);
  assert.equal(h.compactions[1].afterTokens, 41_000);
});

test("failed native compaction is reported as an error, not silently dropped", () => {
  const h = harness();
  h.signals.handle({ type: "system", subtype: "status", status: "compacting" });
  h.signals.handle({ type: "system", subtype: "status", status: null, compact_result: "failed", compact_error: "boom" });
  assert.equal(h.compactions.at(-1)?.status, "error");
  assert.equal(h.compactions.at(-1)?.message, "boom");
});

test("thinking deltas surface as thinking and close when text starts", () => {
  const h = harness();
  h.signals.handle({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "thinking_delta", thinking: "plan" } } });
  h.signals.handle({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "text_delta", text: "hi" } } });
  assert.deepEqual(h.thinking, [{ text: "plan" }, { done: true }]);
});

test("silent SDK traffic is a throttled progress heartbeat (no stall during long reasoning)", () => {
  const h = harness(15_000);
  h.tick(20_000);
  h.signals.handle({ type: "stream_event", event: { type: "content_block_delta", delta: { type: "signature_delta" } } });
  h.tick(1_000);
  h.signals.handle({ type: "system", subtype: "api_retry", attempt: 1 });
  h.tick(15_000);
  h.signals.handle({ type: "rate_limit_event" });
  assert.equal(h.streams.length, 2);
  assert.ok(h.streams.every(s => s.type === "runtime.progress"));
});

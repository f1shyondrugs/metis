import assert from "node:assert/strict";
import test from "node:test";
import type { ModelMessage } from "ai";
import { createAiUsageAccumulator } from "../server/providers/ai-usage-accumulator";
import { compactIfNeeded } from "../server/providers/adapters/compaction";

const round = (inputTokens: number) => ({
  inputTokens, outputTokens: 10, totalTokens: inputTokens + 10,
  inputTokenDetails: { noCacheTokens: undefined, cacheReadTokens: undefined, cacheWriteTokens: undefined }, outputTokenDetails: { textTokens: undefined, reasoningTokens: undefined },
});

test("a multi-request turn reports the last request as context size, not the billing sum", () => {
  const accumulator = createAiUsageAccumulator();
  // One SDK round: three tool-loop requests, then the aggregate the SDK reports.
  accumulator.add(round(60_000 + 62_000 + 64_000), round(64_000));
  assert.equal(accumulator.usage.inputTokens, 186_000);
  assert.equal(accumulator.usage.usedTokens, 64_000);
});

test("a measurement larger than the window never compacts a small transcript", () => {
  const messages: ModelMessage[] = [
    { role: "user", content: "first question ".repeat(20) },
    { role: "assistant", content: "first answer ".repeat(20) },
    { role: "user", content: "second question" },
  ];
  assert.strictEqual(compactIfNeeded(messages, 65_536, "normal", undefined, 434_000), messages);
});

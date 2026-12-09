import assert from "node:assert/strict";
import test from "node:test";
import { contextDisplayBudget, selectContextSample, type ContextSample } from "../shared/model-picker/chat-context-usage";
import { modelAttrSummary } from "../shared/model-picker/model-label";
import type { ModelInfo } from "../shared/model-picker/model-types";

const selection = { providerKey: "claude-code", modelId: "opus", connectionId: "cli-fixture" };
const opus: ModelInfo = {
  id: "claude-code:cli-fixture:opus", displayName: "Opus · claude-opus-5-5",
  parameters: [{ id: "effort", values: [{ value: "high" }] }],
};
const sample: ContextSample = {
  ...selection, used: 81_000, estimated: false, completedAt: "2026-12-09T12:00:00Z",
  contextWindow: 1_000_000, configuredContextWindow: 200_000, contextWindowSource: "runtime",
};

test("the selected CLI run wins over the generic catalog fallback in both composer displays", () => {
  const match = selectContextSample({ estimatedTokens: 10, samples: [sample] }, {
    ...selection, contextWindow: 200_000,
  });
  const budget = contextDisplayBudget(opus, [{ id: "effort", value: "high" }], match);
  assert.deepEqual(budget, { total: 1_000_000, kind: "reported" });
  assert.equal(budget.total - sample.used, 919_000);
  assert.equal(modelAttrSummary(opus, [{ id: "effort", value: "high" }], budget), "1M high");
});

test("a run from a different account, model, or context tier cannot relabel the composer", () => {
  const usage = { estimatedTokens: 10, samples: [sample] };
  assert.equal(selectContextSample(usage, { ...selection, connectionId: "other", contextWindow: 200_000 }), undefined);
  // The same Claude Code session continues after a model or tier switch: its real
  // count stays, but the model-specific reported window never relabels the composer.
  for (const other of [
    { ...selection, modelId: "sonnet", contextWindow: 200_000 },
    { ...selection, contextWindow: 272_000 },
  ]) {
    const kept = selectContextSample(usage, other);
    assert.equal(kept?.used, sample.used);
    assert.equal(kept?.contextWindow, undefined);
    assert.deepEqual(contextDisplayBudget(opus, [], kept), { total: 0, kind: "unknown" });
  }
  assert.equal(selectContextSample(usage, { providerKey: "codex", modelId: "other", connectionId: "cli-fixture" }), undefined);
  const fallback = contextDisplayBudget(opus, [], undefined);
  // Claude Code reports its own window; no catalog estimate is shown instead.
  assert.deepEqual(fallback, { total: 0, kind: "unknown" });
  assert.equal(modelAttrSummary(opus, [{ id: "effort", value: "high" }], fallback), "high");
});

test("missing runtime data leaves an estimate, explicit options and catalog data keep their own meaning", () => {
  const broken = { ...sample, contextWindow: undefined };
  // Claude Code: no runtime window means no window, never a catalog guess.
  assert.deepEqual(contextDisplayBudget(opus, [], broken), { total: 0, kind: "unknown" });
  const model = { ...opus, contextWindow: 250_000, contextWindowSource: "provider" as const };
  assert.deepEqual(contextDisplayBudget(model, [], undefined), { total: 250_000, kind: "known" });
  assert.deepEqual(contextDisplayBudget(model, [{ id: "context_window", value: "272k" }], undefined),
    { total: 272_000, kind: "known" });
  assert.deepEqual(contextDisplayBudget({ ...model, contextWindowSource: "inferred" }, [], undefined),
    { total: 0, kind: "unknown" });
  // Other providers keep their labelled estimate.
  assert.deepEqual(contextDisplayBudget({ ...model, id: "codex:acct:gpt", contextWindowSource: "inferred" }, [], undefined),
    { total: 250_000, kind: "estimated" });
  assert.deepEqual(contextDisplayBudget({ id: "unlisted", displayName: "Unknown" }, [], undefined),
    { total: 0, kind: "unknown" });
});

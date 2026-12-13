import assert from "node:assert/strict";
import test from "node:test";
import type { ModelMessage } from "ai";
import { compactIfNeeded } from "../server/providers/adapters/compaction";
import type { ProviderContextContract } from "../server/providers/adapters/contract";
import { providerContextContract } from "../server/providers/adapters";
import { PROVIDERS } from "../server/providers/registry";
import { providerExecution } from "../server/providers/run-kind";
import {
  compactionThresholdTokens,
  contextTokensFromUsage,
  effectiveContextWindow,
  type CompactionDecision,
} from "../shared/model-picker/compaction-policy";

test("every registered provider declares how it feeds the compaction policy", () => {
  assert.ok(PROVIDERS.length > 0);
  for (const provider of PROVIDERS) {
    const execution = providerExecution(provider.key);
    // A new native kind must not silently fall back to the AI SDK contract.
    if (execution === "ai-sdk") {
      assert.ok(provider.kind === "ai-sdk" || provider.kind === "compatible", `${provider.key}: unmapped kind ${provider.kind}`);
    }
    const contract = providerContextContract(execution);
    assert.ok(contract, `${provider.key}: no context contract for ${execution}`);
    assert.ok(["native", "metis"].includes(contract.contextOwner), `${provider.key}: contextOwner`);
    assert.ok(["last-request", "input-tokens", "none"].includes(contract.contextUsage), `${provider.key}: contextUsage`);
  }
});

const transcript = (turns: number): ModelMessage[] => Array.from({ length: turns }, (_, index): ModelMessage[] => [
  { role: "user", content: `question ${index} ${"lorem ipsum ".repeat(300)}` },
  { role: "assistant", content: `answer ${index} ${"dolor sit ".repeat(300)}` },
]).flat();

/** A provider nobody wrote special code for: only the declared contract and its usage report. */
function fakeTurn(messages: ModelMessage[], usage: { usedTokens?: number; inputTokens?: number }, window: number | undefined, force = false) {
  const contract: ProviderContextContract = { contextOwner: "metis", contextUsage: "last-request" };
  const decisions: CompactionDecision[] = [];
  const next = compactIfNeeded(
    messages,
    effectiveContextWindow({ provider: window }).window,
    "normal",
    undefined,
    contextTokensFromUsage(contract.contextUsage, usage),
    0,
    force,
    (decision) => decisions.push(decision),
  );
  return { next, decision: decisions.at(-1) };
}

test("a new provider compacts correctly without provider-specific logic", () => {
  const small = transcript(2);
  assert.strictEqual(fakeTurn(small, { usedTokens: 2_000 }, 65_536).next, small);
  // Billing totals are not a context size.
  assert.strictEqual(fakeTurn(small, { inputTokens: 434_000 }, 65_536).next, small);
  assert.strictEqual(fakeTurn(small, { usedTokens: 434_000 }, 65_536).next, small);

  const large = transcript(30);
  const compacted = fakeTurn(large, {}, 32_768);
  assert.equal(compacted.decision?.action, "compact");
  assert.ok((compacted.decision?.afterTokens ?? Infinity) < compactionThresholdTokens(32_768));
  // The next prompt must not compact again.
  assert.strictEqual(fakeTurn(compacted.next, { usedTokens: compacted.decision?.afterTokens }, 32_768).next, compacted.next);
});

test("an unknown window never auto-compacts, while /compact still works", () => {
  const large = transcript(30);
  const skipped = fakeTurn(large, { usedTokens: 900_000 }, undefined);
  assert.strictEqual(skipped.next, large);
  assert.equal(skipped.decision?.reason, "unknown_window");
  const manual = fakeTurn(large, {}, undefined, true);
  assert.equal(manual.decision?.reason, "manual");
  assert.ok(manual.next.length < large.length);
});

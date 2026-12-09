import assert from "node:assert/strict";
import test from "node:test";
import type { ModelMessage } from "ai";
import { compactIfNeeded, type CompactionEvent } from "../server/providers/adapters/provider-support";
import { claudeAutoCompactWindow } from "../server/providers/claude-code/run-signals";
import { matchSlashCommand, BUILT_IN_SLASH_COMMANDS } from "../features/chat/composer/slash-commands";

const conversation: ModelMessage[] = Array.from({ length: 12 }, (_, index) => ({
  role: index % 2 ? "assistant" : "user",
  content: `Turn ${index}: ` + "relevant detail ".repeat(400),
}) as ModelMessage);
const size = (messages: ModelMessage[]) => JSON.stringify(messages).length;

test("automatic compaction stays idle below the threshold; /compact forces a real reduction", () => {
  const events: CompactionEvent[] = [];
  const idle = compactIfNeeded(conversation, 1_000_000, "normal", event => events.push(event));
  assert.equal(idle, conversation);
  assert.equal(events.length, 0);

  const forced = compactIfNeeded(conversation, 1_000_000, "normal", event => events.push(event), undefined, 0, true);
  assert.ok(size(forced) < size(conversation) * 0.75, "forced compaction shrinks the history");
  assert.ok(forced.length < conversation.length);
  assert.ok(events.some(event => event.status === "started"));
  // The latest turn is always kept verbatim.
  assert.deepEqual(forced.at(-1), conversation.at(-1));
});

test("Claude Code compacts at Metis' threshold of the real window, never below its minimum", () => {
  assert.equal(claudeAutoCompactWindow(1_000_000), 800_000);
  assert.equal(claudeAutoCompactWindow(200_000), 160_000);
  assert.equal(claudeAutoCompactWindow(100_000), 100_000);
  assert.equal(claudeAutoCompactWindow(undefined), undefined);
  assert.equal(claudeAutoCompactWindow(0), undefined);
  assert.equal(claudeAutoCompactWindow(Number.NaN), undefined);
});

test("/compact is a built-in command in every chat", () => {
  assert.ok(BUILT_IN_SLASH_COMMANDS.some(command => command.id === "compact"));
  assert.deepEqual(matchSlashCommand("/compact"), { id: "compact", argument: "" });
  assert.deepEqual(matchSlashCommand("  /COMPACT  "), { id: "compact", argument: "" });
  assert.equal(matchSlashCommand("/compactx"), null);
});

import { claudeResolvedModelId, selectContextSample, type ChatContextUsage } from "../shared/model-picker/chat-context-usage";

const usage: ChatContextUsage = { estimatedTokens: 1_370_000, samples: [
  { providerKey: "claude-code", connectionId: "c1", modelId: "claude-opus-5-5", used: 301_581, estimated: false,
    completedAt: "2026-12-09T11:10:41Z", contextWindow: 1_000_000, contextWindowSource: "runtime" },
  { providerKey: "codex", connectionId: "x", modelId: "gpt", used: 5_000, estimated: false, completedAt: "2026-12-09T10:00:00Z" },
] };

test("a Claude model switch keeps the session's real context instead of a transcript estimate", () => {
  const alias = selectContextSample(usage, { providerKey: "claude-code", connectionId: "c1", modelId: "opus",
    resolvedModelId: claudeResolvedModelId("Opus · claude-opus-5-5") });
  assert.equal(alias?.used, 301_581);
  assert.equal(alias?.contextWindow, 1_000_000, "an alias of the same model keeps the reported window");
  const other = selectContextSample(usage, { providerKey: "claude-code", connectionId: "c1", modelId: "sonnet",
    resolvedModelId: claudeResolvedModelId("Sonnet · claude-sonnet-5-5") });
  assert.equal(other?.used, 301_581);
  assert.equal(other?.contextWindow, undefined, "another model never inherits a model-specific window");
  assert.equal(selectContextSample(usage, { providerKey: "claude-code", connectionId: "c2", modelId: "opus" }), undefined);
  assert.equal(selectContextSample(usage, { providerKey: "codex", connectionId: "x", modelId: "other" }), undefined);
  assert.equal(claudeResolvedModelId("Default (recommended)"), undefined);
});

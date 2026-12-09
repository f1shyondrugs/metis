import assert from "node:assert/strict";
import test from "node:test";
import { claudeCallContextTokens } from "../server/providers/claude-code/adapter";
import { claudeModelRowsFromCli } from "../server/providers/claude-code/model-discovery";

const call = (usage: Record<string, number>, parent: string | null = null) =>
  ({ type: "assistant", parent_tool_use_id: parent, message: { usage } });

test("context is the last API call's size, not the turn-wide sum over tool steps", () => {
  // 15 tool steps each re-reading a ~100K cached prompt would sum to >1.5M.
  let last: number | undefined;
  for (let step = 0; step < 15; step++) {
    last = claudeCallContextTokens(call({ input_tokens: 40, cache_read_input_tokens: 100_000 + step * 900,
      cache_creation_input_tokens: 900, output_tokens: 300 })) ?? last;
  }
  assert.equal(last, 40 + 100_000 + 14 * 900 + 900 + 300);
  assert.ok(last! < 200_000);
});

test("subagent calls and non-assistant records never replace the main context size", () => {
  assert.equal(claudeCallContextTokens(call({ input_tokens: 5_000_000 }, "toolu_sub")), undefined);
  assert.equal(claudeCallContextTokens({ type: "result", usage: { input_tokens: 7_000_000 } }), undefined);
  assert.equal(claudeCallContextTokens(call({})), undefined);
});

test("OAuth model rows come from the CLI's own list, including aliases and thinking levels", () => {
  const models = claudeModelRowsFromCli([
    { value: "default", displayName: "Default", resolvedModel: "claude-opus-5-5", supportedEffortLevels: ["low", "high"] },
    { value: "sonnet[1m]", displayName: "Sonnet (1M)" },
  ]);
  assert.deepEqual(models.map(model => model.id), ["default", "sonnet[1m]"]);
  assert.equal(models[0].displayName, "Default · claude-opus-5-5");
  assert.deepEqual(models[0].parameters?.[0].values.map(value => value.value), ["low", "high"]);
  // OAuth discovery never offers Fast Mode (no prepared entitlement check).
  assert.equal(models[0].capabilities?.fast, undefined);
  assert.throws(() => claudeModelRowsFromCli("not a list"));
});

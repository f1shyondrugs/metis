import assert from "node:assert/strict";
import test from "node:test";
import { claudeModelEffort, claudeModelRowsFromInitialize, claudeModelSupportsFast } from "../server/providers/claude-code/model-discovery";
import { claudeOAuthUsagePayload } from "../server/providers/claude-code/oauth-discovery";
import { claudePlanWindows } from "../server/providers/claude-code/plan-usage";

const models = [
  { value: "default", displayName: "Default", resolvedModel: "claude-opus-5-5", supportsFastMode: true,
    supportsEffort: true, supportedEffortLevels: ["low", "medium", "high", "xhigh", "max"] },
  { value: "haiku", displayName: "Haiku", supportsFastMode: false, supportedEffortLevels: ["low"] },
];

test("OAuth connections get the CLI's Thinking levels and Fast only when the CLI confirms it", () => {
  const rows = claudeModelRowsFromInitialize({ models, fast_mode_state: "on" });
  assert.deepEqual(rows[0].parameters?.find(p => p.id === "effort")?.values.map(v => v.value),
    ["low", "medium", "high", "xhigh", "max"]);
  assert.equal(claudeModelEffort(rows[0], "xhigh"), "xhigh");
  assert.equal(claudeModelEffort(rows[1], "max"), undefined);
  assert.equal(claudeModelSupportsFast(rows[0]), true);
  assert.equal(claudeModelSupportsFast(rows[1]), false);
  assert.deepEqual(rows[0].defaultParams, [{ id: "speed", value: "standard" }]);
});

test("OAuth Fast stays hidden when the account is not eligible or the CLI is silent", () => {
  for (const init of [
    { models, fast_mode_state: "off" },
    { models, fast_mode_state: "on", fast_mode_disabled_reason: "extra_usage_disabled" },
    { models },
    { models: models.map(m => ({ ...m, metisFastModeEligible: true })) },
  ]) {
    const rows = claudeModelRowsFromInitialize(init);
    assert.equal(rows.some(claudeModelSupportsFast), false);
    assert.ok(rows[0].parameters?.some(p => p.id === "effort"));
  }
  assert.throws(() => claudeModelRowsFromInitialize({}));
});

test("OAuth usage projects real plan windows and explains missing data", () => {
  const payload = claudeOAuthUsagePayload({ rate_limits_available: true, rate_limits: {
    five_hour: { utilization: 42, resets_at: "2026-12-09T15:00:00Z" },
    seven_day: { utilization: 7, resets_at: "2026-12-14T00:00:00Z" },
  }, session: { cost: 1 } });
  assert.deepEqual(claudePlanWindows(payload).map(w => [w.label, w.usedPercent]), [["5h", 42], ["weekly", 7]]);
  assert.deepEqual(claudeOAuthUsagePayload({ rate_limits_available: false }), { usageStatus: "not_reported" });
  assert.deepEqual(claudeOAuthUsagePayload({ rate_limits_available: true }), { usageStatus: "empty" });
  assert.deepEqual(claudeOAuthUsagePayload(null), { usageStatus: "not_reported" });
});

import assert from "node:assert/strict";
import test from "node:test";
import { claudePlanWindows, claudeQuotaExplanation, readClaudePlanUsage } from "../server/providers/claude-code/plan-usage";
import { matchUsageProvider } from "../features/account/usage-display";
import type { ProviderConnection } from "../shared/model-picker/types";

test("only real finite Claude quota windows and bounded model labels are displayed", () => {
  assert.deepEqual(claudePlanWindows({
    five_hour: { utilization: 0, resets_at: "2027-01-02T03:04:05Z" },
    seven_day: { utilization: 100, resets_at: "not a date" },
    seven_day_opus: { utilization: null, resets_at: "2027-01-03T03:04:05Z" },
    seven_day_sonnet: { utilization: "11" },
    extra_usage: { utilization: 13 },
    model_scoped: [
      { display_name: "Synthetic", utilization: 8.5 },
      { display_name: "Synthetic", utilization: 40 },
      { display_name: "Bad\nname", utilization: 1 },
      { display_name: "Overflow", utilization: 101 },
    ],
  }), [
    { label: "5h", usedPercent: 0, resetsAt: "2027-01-02T03:04:05.000Z" },
    { label: "weekly", usedPercent: 100, resetsAt: null },
    { label: "weekly · Opus", usedPercent: null, resetsAt: "2027-01-03T03:04:05.000Z" },
    { label: "weekly · Synthetic", usedPercent: 8.5, resetsAt: null },
  ]);
  assert.deepEqual(claudePlanWindows(null), []);
  assert.deepEqual(claudePlanWindows({}), []);
  assert.match(claudeQuotaExplanation({ usageStatus: "not_reported" }), /not a zero balance/);
  assert.match(claudeQuotaExplanation({ usageStatus: "cli_no_response" }), /did not return quota data/);
});

test("the selected CLI profile never borrows another profile's quota", () => {
  const rows = ["a", "b"].map((id, i) => ({
    key: "claude-code", name: id, connectionId: id, status: "live" as const,
    windows: [{ label: "5h", resetsAt: null, usedPercent: i * 10 }],
  }));
  assert.equal(matchUsageProvider(rows, { providerId: "claude-code", connectionId: "b" }), rows[1]);
  assert.equal(matchUsageProvider(rows, { providerId: "claude-code", connectionId: "oauth" }), null);
  assert.equal(matchUsageProvider(rows, "claude-code"), null);
});

test("an unverified, disabled or foreign-owner connection is never probed; OAuth without sign-in is no_auth", async () => {
  const cli: ProviderConnection = {
    id: "fixture", ownerId: "a", providerKey: "claude-code", authType: "local", label: "Test", slug: "test",
    config: {}, enabled: true, hasSecret: false, createdAt: "", updatedAt: "",
  };
  assert.equal((await readClaudePlanUsage(cli, "a")).status, "no_auth");
  await assert.rejects(readClaudePlanUsage(cli, "b"));
  await assert.rejects(readClaudePlanUsage({ ...cli, enabled: false }, "a"));
  assert.equal((await readClaudePlanUsage({ ...cli, authType: "oauth" }, "a")).status, "no_auth");
  await assert.rejects(readClaudePlanUsage({ ...cli, authType: "api_key" }, "a"));
});

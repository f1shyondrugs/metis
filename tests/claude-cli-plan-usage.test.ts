import assert from "node:assert/strict";
import test from "node:test";
import { claudePlanWindows, claudeQuotaExplanation, forgetClaudePlanUsage, readClaudePlanUsage,
  CLAUDE_USAGE_MIN_INTERVAL_MS, CLAUDE_USAGE_RETRY_AFTER_EMPTY_MS } from "../server/providers/claude-code/plan-usage";
import type { UsageProvider } from "../shared/domain/account/usage-display";
import { matchUsageProvider } from "../shared/domain/account/usage-display";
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
    { label: "5h", usedPercent: 0, resetsAt: "2027-01-02T03:04:05.000Z", durationMinutes: 300 },
    { label: "weekly", usedPercent: 100, resetsAt: null, durationMinutes: 10080 },
    { label: "weekly · Opus", usedPercent: null, resetsAt: "2027-01-03T03:04:05.000Z", durationMinutes: 10080 },
    { label: "weekly · Synthetic", usedPercent: 8.5, resetsAt: null, durationMinutes: 10080 },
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

test("quota probes are throttled per connection and an empty answer keeps the last real percentage", async () => {
  forgetClaudePlanUsage();
  const connection: ProviderConnection = {
    id: "throttle", ownerId: "a", providerKey: "claude-code", authType: "oauth", label: "OAuth", slug: "oauth",
    config: {}, enabled: true, hasSecret: true, createdAt: "", updatedAt: "",
  };
  const t0 = Date.parse("2026-12-09T10:00:00Z");
  const base = { key: "claude-code", name: "OAuth", connectionId: "throttle", source: "provider" as const };
  const live: UsageProvider = { ...base, status: "live", windows: [
    { label: "5h", usedPercent: 59, resetsAt: "2026-12-09T13:20:00.000Z" },
    { label: "weekly", usedPercent: 7, resetsAt: "2026-12-13T02:00:00.000Z" }] };
  const empty: UsageProvider = { ...base, status: "stale", quotaNote: "no data",
    windows: [{ label: "5h", usedPercent: null, resetsAt: "2026-12-09T13:20:00.000Z" }] };
  const answers = [live, empty, empty];
  let calls = 0;
  const probe = async () => answers[calls++];
  assert.equal((await readClaudePlanUsage(connection, "a", probe, t0)).windows[0].usedPercent, 59);
  // Within the interval no second CLI query starts.
  await readClaudePlanUsage(connection, "a", probe, t0 + 60_000);
  assert.equal(calls, 1);
  // An empty answer keeps the last real values, labelled stale.
  const kept = await readClaudePlanUsage(connection, "a", probe, t0 + CLAUDE_USAGE_MIN_INTERVAL_MS);
  assert.equal(calls, 2);
  assert.equal(kept.status, "stale");
  assert.equal(kept.windows[0].usedPercent, 59);
  assert.match(kept.quotaNote ?? "", /Last reported by Claude 5 min ago/);
  // Back off after an empty answer.
  await readClaudePlanUsage(connection, "a", probe, t0 + CLAUDE_USAGE_MIN_INTERVAL_MS + 60_000);
  assert.equal(calls, 2);
  // Windows whose reset has passed never show an old percentage.
  const later = Date.parse("2026-12-09T13:30:00Z");
  const afterReset = await readClaudePlanUsage(connection, "a", probe, later);
  assert.equal(calls, 3);
  assert.equal(afterReset, empty, "a last value older than an hour or past its reset is not shown");
  assert.ok(CLAUDE_USAGE_RETRY_AFTER_EMPTY_MS > CLAUDE_USAGE_MIN_INTERVAL_MS);
  // Foreign owners are still rejected before any memory is consulted.
  await assert.rejects(readClaudePlanUsage(connection, "b", probe, later));
  forgetClaudePlanUsage();
});

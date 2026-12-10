import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { selectUsagePace, usagePace, usageWindowDurationMs } from "../features/account/usage-pace";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const now = Date.parse("2026-12-10T12:00:00.000Z");
// A weekly window that started exactly `days` ago.
const weekly = (usedPercent: number | null, days: number, label = "weekly") => ({
  label, usedPercent, durationMinutes: 7 * 24 * 60, resetsAt: new Date(now + (7 - days) * DAY).toISOString(),
});

test("the average per day is compared with an even spread of the plan", () => {
  const pace = usagePace(weekly(30, 3), now)!;
  assert.equal(pace.unit, "day");
  assert.equal(pace.averagePerUnit, 10);
  assert.ok(Math.abs(pace.budgetPerUnit - 100 / 7) < 1e-9);
  assert.equal(pace.projectedPercent, 70);
  assert.equal(pace.status, "on_track");
  assert.equal(usagePace(weekly(9, 3), now)?.status, "under");
});

test("a pace above the plan predicts when the limit runs out before the reset", () => {
  const pace = usagePace(weekly(60, 3), now)!;
  assert.equal(pace.status, "over");
  assert.equal(pace.averagePerUnit, 20);
  assert.equal(pace.projectedPercent, 140);
  // 40% left at 20%/day: two more days.
  assert.equal(pace.runsOutAt, new Date(now + 2 * DAY).toISOString());
  assert.equal(usagePace(weekly(100, 3), now)?.status, "exhausted");
});

test("no estimate without a reliable basis", () => {
  assert.equal(usagePace(weekly(5, 0.2), now), null, "too early in the window");
  assert.equal(usagePace(weekly(null, 3), now), null);
  assert.equal(usagePace({ label: "quota", usedPercent: 40, resetsAt: new Date(now + DAY).toISOString() }, now), null, "unknown length");
  assert.equal(usagePace({ ...weekly(40, 3), resetsAt: new Date(now - HOUR).toISOString() }, now), null, "already reset");
  assert.equal(usagePace({ ...weekly(40, 3), resetsAt: null }, now), null);
});

test("short windows use hours, and older cached snapshots fall back to their labels", () => {
  const pace = usagePace({ label: "5h", usedPercent: 50, resetsAt: new Date(now + 3 * HOUR).toISOString() }, now)!;
  assert.equal(pace.unit, "hour");
  assert.equal(pace.averagePerUnit, 25);
  assert.equal(pace.projectedPercent, 125);
  assert.equal(pace.status, "over");
  // Exactly the plan's spread is still on track.
  assert.equal(usagePace({ label: "5h", usedPercent: 40, resetsAt: new Date(now + 3 * HOUR).toISOString() }, now)?.status, "on_track");
  assert.equal(usageWindowDurationMs({ label: "weekly · Opus" }), 7 * DAY);
  assert.equal(usageWindowDurationMs({ label: "3d" }), 3 * DAY);
  assert.equal(usageWindowDurationMs({ label: "monthly" }), null);
});

test("the main weekly window describes the plan, otherwise the longest window", () => {
  const five = { label: "5h", usedPercent: 90, durationMinutes: 300, resetsAt: new Date(now + HOUR).toISOString() };
  assert.equal(selectUsagePace([five, weekly(80, 6, "weekly · Opus"), weekly(30, 3)], now)?.label, "weekly");
  assert.equal(selectUsagePace([five, weekly(80, 6, "weekly · Opus")], now)?.label, "weekly · Opus");
  assert.equal(selectUsagePace([five], now)?.label, "5h");
  assert.equal(selectUsagePace([], now), null);
});

test("the tooltip card states the pace quietly with one colored dot", async () => {
  Object.assign(globalThis, { React });
  const { UsagePaceCard } = await import("../features/chat/composer/usage-pace-card");
  const html = renderToStaticMarkup(<UsagePaceCard pace={usagePace(weekly(60, 3), now)!} />);
  assert.match(html, /Using faster than your plan/);
  assert.match(html, /Weekly pace/);
  assert.match(html, /20%<\/span>\/day · plan allows/);
  assert.match(html, /At this pace you run out/);
  assert.match(html, /data-usage-pace="over"/);
  assert.match(html, /bg-amber-400/);
  const calm = renderToStaticMarkup(<UsagePaceCard pace={usagePace(weekly(30, 3), now)!} />);
  assert.match(calm, /On track/);
  assert.match(calm, /~70% by the reset/);
});

import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

test("the usage tooltip places the pace card between the plan header and the limit bars", async () => {
  Object.assign(globalThis, { React });
  const { PlanUsagePanel } = await import("../features/chat/composer/quota-gauges");
  const now = Date.now();
  const provider = {
    key: "claude-code", name: "Claude Code", status: "live" as const, planLabel: "Max",
    windows: [
      { label: "5h", usedPercent: 20, durationMinutes: 300, resetsAt: new Date(now + 2 * 3_600_000).toISOString() },
      { label: "weekly", usedPercent: 60, durationMinutes: 10080, resetsAt: new Date(now + 4 * 86_400_000).toISOString() },
    ],
  };
  const html = renderToStaticMarkup(<PlanUsagePanel snapshot={{ fetchedAt: new Date().toISOString(), providers: [provider] }} />);
  const header = html.indexOf("Quota · Live");
  const card = html.indexOf("data-usage-pace=");
  const bars = html.indexOf("Resets in");
  assert.ok(header >= 0 && card > header && bars > card, "header, then pace card, then limits");
  assert.match(html, /data-usage-pace="over"/);
});

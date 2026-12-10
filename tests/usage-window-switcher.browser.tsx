import React from "react";
import { createRoot } from "react-dom/client";
import { PlanUsageGauge } from "../features/chat/composer/quota-gauges";
import { applyAppearanceTheme, createDefaultAppearanceState, getSelectedTheme } from "../shared/ui/appearance-storage";
import type { UsageProvider } from "../shared/domain/account/usage-display";

// In-page stand-in for /api/usage-display-preferences so the harness exercises
// the real client store: optimistic update, save, and re-read after reload.
const stored: Record<string, string> = JSON.parse(sessionStorage.getItem("harness-prefs") || "{}");
const failNext = { value: new URLSearchParams(location.search).has("fail") };
const realFetch = window.fetch.bind(window);
window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  if (!url.includes("/api/usage-display-preferences")) return realFetch(input, init);
  await new Promise((resolve) => setTimeout(resolve, 60));
  if (init?.method === "PUT") {
    if (failNext.value) return new Response("{}", { status: 500 });
    const body = JSON.parse(String(init.body));
    if (body.windowLabel === null) delete stored[body.providerKey]; else stored[body.providerKey] = body.windowLabel;
    sessionStorage.setItem("harness-prefs", JSON.stringify(stored));
  }
  return Response.json({ preferences: stored });
}) as typeof fetch;

const claude: UsageProvider = {
  key: "claude-code", name: "Claude Code", status: "live", planLabel: "Max",
  windows: [
    { label: "5h", usedPercent: 96, resetsAt: new Date(Date.now() + 2 * 3600_000).toISOString() },
    { label: "weekly", usedPercent: 11, resetsAt: new Date(Date.now() + 4 * 86400_000).toISOString() },
  ],
};
const many: UsageProvider = {
  key: "codex", name: "Codex", status: "live",
  windows: ["5h", "weekly", "weekly opus", "weekly sonnet", "monthly"].map((label, i) => ({
    label, usedPercent: 10 + i * 17, resetsAt: new Date(Date.now() + (i + 1) * 3600_000).toISOString(),
  })),
};
const single: UsageProvider = {
  key: "zai", name: "z.ai", status: "live", windows: [{ label: "5h", usedPercent: 30, resetsAt: null }],
};

applyAppearanceTheme(document.documentElement, getSelectedTheme(createDefaultAppearanceState()), "midnight");
createRoot(document.getElementById("root")!).render(
  <main className="flex min-h-dvh flex-col items-end gap-6 bg-background p-4 text-foreground">
    <p className="self-start text-xs text-muted-foreground">Click a percentage to open its limits.</p>
    <div id="claude" className="flex items-center gap-2"><span className="text-xs text-muted-foreground">Claude (2 limits)</span><PlanUsageGauge provider={claude} /></div>
    <div id="many" className="flex items-center gap-2"><span className="text-xs text-muted-foreground">Codex (5 limits)</span><PlanUsageGauge provider={many} /></div>
    <div id="single" className="flex items-center gap-2"><span className="text-xs text-muted-foreground">z.ai (1 limit)</span><PlanUsageGauge provider={single} /></div>
  </main>,
);

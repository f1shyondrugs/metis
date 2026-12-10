import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { PlanUsagePanel } from "../features/chat/composer/quota-gauges";
import type { UsageProvider } from "../shared/domain/account/usage-display";

// The test loader uses classic JSX for imported Next components.
Object.assign(globalThis, {React});

function render(provider: UsageProvider) {
  return renderToStaticMarkup(<PlanUsagePanel snapshot={{fetchedAt:new Date().toISOString(),providers:[provider]}} />);
}
const base = {key:"claude-code",name:"Claude Code CLI",connectionId:"fixture"} as const;
test("Claude Usage presents an unavailable reason instead of a zero percentage", () => {
  const absent = render({...base,status:"unsupported",windows:[],quotaNote:"Claude Code did not report subscription limits."});
  assert.match(absent,/did not report subscription limits/);
  assert.doesNotMatch(absent,/0% left/);
});
test("Claude Usage shows a genuine reset-only window and a genuine percentage separately", () => {
  const reset = new Date(Date.now()+3600_000).toISOString();
  const html = render({...base,status:"live",windows:[
    {label:"5h",usedPercent:null,resetsAt:reset},
    {label:"weekly",usedPercent:36,resetsAt:reset},
  ],quotaNote:"Some windows have a reset time but no percentage."});
  assert.match(html,/64% left/);
  assert.match(html,/5h/);
  assert.match(html,/Resets in/);
  assert.match(html,/reset time but no percentage/);
});

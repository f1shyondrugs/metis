import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path: string) =>
  readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

const cardSource = read("features/workspace/plan-workspace-card.tsx");
const workspaceCardSource = read("features/workspace/workspace-card.tsx");
const toolPreviewSource = read("features/chat/transcript/tool-call-preview.tsx");
const planPaneSource = read("features/workspace/plan-workspace-pane.tsx");

test("chat plan card stays compact and points to the workspace", () => {
  assert.match(cardSource, /compact\?:\s*boolean/);
  assert.match(cardSource, /workspaceLink\?:\s*string/);
  assert.match(cardSource, /compact=\{compact\}/);
  // The compact card shows a one-line summary and an "Open <kind>" action.
  assert.match(workspaceCardSource, /compact/);
  assert.match(workspaceCardSource, /onOpen/);
  assert.match(workspaceCardSource, /Open \{kind\}|Open \$\{kind\}/);
  // The chat transcript renders the plan card compact and wired to the workspace.
  assert.match(toolPreviewSource, /<PlanWorkspaceCard[\s\S]*?onOpen=\{onOpenWorkspace\}[\s\S]*?compact/);
});

test("workspace plan card keeps full content and parallel build affordance", () => {
  assert.match(planPaneSource, /Build in parallel/);
  assert.match(planPaneSource, /multiAgent: true/);
  assert.match(planPaneSource, /Subagents/);
  assert.match(toolPreviewSource, /multiAgent: true/);
});

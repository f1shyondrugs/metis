import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const shell = readFileSync(new URL("../components/app-shell.tsx", import.meta.url), "utf8");
const toolGroup = readFileSync(new URL("../components/tool-call-chip.tsx", import.meta.url), "utf8");

test("the trailing tool group defaults open until later answer content appears", () => {
  assert.match(shell, /autoExpand=\{bi === lastBlockIndex\}/);
  assert.match(toolGroup, /const groupOpen = userOpen \?\? \(!resolvedQuestionOnly && Boolean\(live \|\| autoExpand\)\)/);
});

test("auto-expanded tool activity can still be manually collapsed", () => {
  assert.match(toolGroup, /useState<boolean \| null>\(null\)/);
  assert.match(toolGroup, /open === null \? !groupOpen : !open/);
});

test("chat canvas cards hydrate live markdown instead of empty edit payloads", () => {
  const card = readFileSync(new URL("../components/canvas-workspace-card.tsx", import.meta.url), "utf8");
  const preview = readFileSync(new URL("../components/tool-call-preview.tsx", import.meta.url), "utf8");
  assert.match(preview, /hydrateCanvasPreview\(canvasFromToolPayload/);
  assert.match(toolGroup, /workspaces=\{workspaces\}/);
  assert.match(card, /<WorkspaceCard kind="canvas"/);
  const workspaceCard = readFileSync(new URL("../components/workspace-card.tsx", import.meta.url), "utf8");
  assert.match(workspaceCard, /workspace-card-preview max-h-72 overflow-auto/);
  assert.match(toolGroup, /loadToolPayload\(url\)\.then\(payload => onOpenWorkspace\?\.\(\{ \.\.\.tool, \.\.\.payload \}\)\)/);
  assert.match(shell, /workspaceIdFromLink\(preview\?\.workspaceLink, tool\.kind\)/);
  assert.match(shell, /workspaces=\{workspaces\}/);
});

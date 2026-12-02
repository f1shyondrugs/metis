import { readShellSource } from "./helpers/read-shell-implementation.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const shell = readShellSource() + "\n" + readFileSync(new URL("../features/chat/transcript/assistant-message-body.tsx", import.meta.url), "utf8");
const toolGroup = readFileSync(new URL("../features/chat/transcript/tool-call-chip.tsx", import.meta.url), "utf8");

test("the trailing tool group defaults open until later answer content appears", () => {
  assert.match(shell, /autoExpand=\{bi === lastBlockIndex\}/);
  assert.match(toolGroup, /const groupOpen = userOpen \?\? \(!resolvedQuestionOnly && Boolean\(live \|\| autoExpand\)\)/);
});

test("auto-expanded tool activity can still be manually collapsed", () => {
  assert.match(toolGroup, /useState<boolean \| null>\(null\)/);
  assert.match(toolGroup, /open === null \? !groupOpen : !open/);
});

test("chat canvas cards hydrate live markdown instead of empty edit payloads", () => {
  const card = readFileSync(new URL("../features/workspace/canvas-workspace-card.tsx", import.meta.url), "utf8");
  const preview = readFileSync(new URL("../features/chat/transcript/tool-call-preview.tsx", import.meta.url), "utf8");
  assert.match(preview, /hydrateCanvasPreview\(canvasFromToolPayload/);
  assert.match(toolGroup, /workspaces=\{workspaces\}/);
  assert.match(card, /<WorkspaceCard kind="canvas"/);
  const workspaceCard = readFileSync(new URL("../features/workspace/workspace-card.tsx", import.meta.url), "utf8");
  assert.match(workspaceCard, /workspace-card-preview max-h-72 overflow-auto/);
  assert.match(toolGroup, /resolveWorkspaceToolOpen\(tool\)/);
  assert.match(shell, /savedWorkspaceId \?\? workspaceIdFromLink\(/);
  assert.match(shell, /workspaces=\{workspaces\}/);
});

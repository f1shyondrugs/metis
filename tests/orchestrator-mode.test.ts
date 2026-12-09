import assert from "node:assert/strict";
import test from "node:test";
import { BUILT_IN_MODES, ORCHESTRATOR_MODE_ID, childModeAllowed, delegatedChildMode, modeById } from "../shared/contracts/modes";
import { formatSubchatModelCatalog } from "../server/providers/subchat-models";

test("the orchestrator only reads, plans, remembers and delegates", () => {
  const mode = modeById(ORCHESTRATOR_MODE_ID);
  assert.equal(mode.id, ORCHESTRATOR_MODE_ID);
  assert.ok(BUILT_IN_MODES.some(item => item.id === ORCHESTRATOR_MODE_ID && item.builtIn));
  assert.deepEqual([...mode.allowedCategories].sort(), ["memory", "plan", "read", "subagent"]);
  for (const denied of ["write", "terminal", "browser", "remote"] as const) assert.ok(!mode.allowedCategories.includes(denied));
  assert.deepEqual(mode.toolOverrides, { update_chat_title: true, update_chat_keywords: true });
  assert.match(mode.instructions, /do not do the work yourself/);
  assert.match(mode.instructions, /Available sub-chat models/);
});

test("orchestrator workers run as Agent (or Plan/Ask); other modes never escalate", () => {
  assert.equal(delegatedChildMode(ORCHESTRATOR_MODE_ID), "agent");
  assert.equal(delegatedChildMode(ORCHESTRATOR_MODE_ID, "plan"), "plan");
  assert.equal(delegatedChildMode(ORCHESTRATOR_MODE_ID, "ask"), "ask");
  assert.equal(delegatedChildMode(ORCHESTRATOR_MODE_ID, "deep-research"), "agent");
  assert.equal(delegatedChildMode(ORCHESTRATOR_MODE_ID, "custom-root"), "agent");
  assert.equal(delegatedChildMode("agent"), "agent");
  assert.equal(delegatedChildMode("agent", "plan"), "plan");
  assert.equal(delegatedChildMode("plan", "agent"), "plan");
  assert.equal(delegatedChildMode("ask", "agent"), "ask");
  assert.equal(delegatedChildMode("ask", ORCHESTRATOR_MODE_ID), "ask");

  assert.equal(childModeAllowed(ORCHESTRATOR_MODE_ID, "agent"), true);
  assert.equal(childModeAllowed(ORCHESTRATOR_MODE_ID, "plan"), true);
  assert.equal(childModeAllowed(ORCHESTRATOR_MODE_ID, "deep-research"), false);
  assert.equal(childModeAllowed("plan", "agent"), false);
  assert.equal(childModeAllowed("ask", ORCHESTRATOR_MODE_ID), false);
  assert.equal(childModeAllowed("agent", ORCHESTRATOR_MODE_ID), true);
});

test("the model catalog lists exact IDs and Thinking values, or says none is available", () => {
  const block = formatSubchatModelCatalog([
    { id: "claude-code:c1:opus", displayName: "Opus · claude-opus-5-5", connectionLabel: "Claude Code", contextWindow: 1_000_000,
      thinking: { option: "effort", values: ["low", "medium", "high"] } },
    { id: "ollama:o1:qwen", displayName: "Qwen", connectionLabel: "Local" },
  ]);
  assert.match(block, /^Available sub-chat models/);
  assert.ok(block.includes("- claude-code:c1:opus · Opus · claude-opus-5-5 · Claude Code · context 1000K · Thinking (modelOptions {\"effort\": …}): low|medium|high"));
  assert.ok(block.includes("- ollama:o1:qwen · Qwen · Local"));
  assert.match(formatSubchatModelCatalog([]), /none is available/);
});

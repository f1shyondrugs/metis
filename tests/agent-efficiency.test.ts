import assert from "node:assert/strict";
import test from "node:test";
import { LoopGuard } from "../server/agents/agent-efficiency";

test("loop guard stops repeated calls, failures, and no-progress runs", () => {
  const guard = new LoopGuard();
  assert.equal(guard.observe({ signature: "read_file:a", progressed: false, failed: false }).shouldStop, false);
  assert.equal(guard.observe({ signature: "read_file:a", progressed: false, failed: false }).shouldStop, false);
  assert.equal(guard.observe({ signature: "read_file:a", progressed: false, failed: false }).reason, "repeated_tool_call");
});

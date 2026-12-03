import assert from "node:assert/strict";
import test from "node:test";
import type { Msg, WorkspaceItem } from "../shared/contracts/chat-client";
import {
  appendRunBoundary, appendRunText, applyRunCompaction, applyRunThinking, applyRunTool, applyRunWorkspace,
  clearRunText, finishRunMessage, readRunToolUpdate, updateAssistantMessage,
} from "../features/chat/run/run-transcript";

const blank: Msg = { id: "agent", role: "assistant", content: "", parts: [], streaming: true };

test("thinking, streamed text, reset, and finalization preserve order and the latest checkpoint", () => {
  const thought = applyRunThinking(blank, { text: "Consider options" });
  const appended = appendRunText(appendRunText(thought, "First", 12), " answer", 11);
  assert.equal(appended.serverSequence, 12);
  assert.equal(appended.content, "First answer");
  assert.deepEqual(appended.parts?.map(part => part.type), ["thinking", "text"]);
  assert.equal(appended.thinkingDone, true);
  const retry = clearRunText(appended);
  assert.equal(retry.content, "");
  assert.equal(retry.parts?.length, 1);
  const finalMessage = finishRunMessage(retry, "Interrupted");
  assert.equal(finalMessage.errorMessage, "Interrupted");
  assert.equal(finalMessage.streaming, false);
  assert.equal(finalMessage.thinkingDone, true);

  const other: Msg = { id: "different-chat-activity", role: "user", content: "Untouched" };
  assert.deepEqual(updateAssistantMessage([other, blank], blank.id, () => finalMessage), [other, finalMessage]);
  assert.deepEqual(blank.parts, []);
});

test("durable workspace, tool deltas, attachments and compaction do not duplicate activity", () => {
  const workspace: WorkspaceItem = {
    id: "plan-a", type: "plan", name: "A plan", content: "Plan data",
    createdAt: "test", updatedAt: "test",
  };
  const draft = applyRunWorkspace(blank, workspace, "kind");
  const tool = readRunToolUpdate({
    callId: "call-a", name: "create_plan", status: "running", kind: "plan",
    phase: "preparing", inputChars: 9, detail: "Existing details",
  });
  const running = applyRunTool(draft, tool);
  assert.equal(running.parts?.length, 1);
  assert.equal(running.tools?.[0]?.id, "workspace-plan-a");
  const updated = applyRunTool(running, readRunToolUpdate({
    call_id: "call-a", name: "create_plan", status: "completed", kind: "plan",
    attachment: { id: "art", storedName: "art.md", mimeType: "text/markdown", kind: "file", name: "Artifact", size: 12 },
  }));
  assert.equal(updated.parts?.length, 1);
  assert.equal(updated.tools?.[0]?.detail, "Existing details");
  assert.equal(updated.attachments?.[0]?.id, "art");

  const compacted = applyRunCompaction(applyRunCompaction(updated, { status: "started" }), { status: "completed", afterTokens: 9 });
  assert.deepEqual(compacted.parts?.map(part => part.type), ["tool", "compaction"]);
  const boundary = { type: "provider-retry" as const, id: "retry-a", attempt: 1, maxRetries: 3, message: "Retry", detail: "Try again" };
  const retried = appendRunBoundary(appendRunBoundary(compacted, boundary), boundary);
  assert.equal(retried.parts?.filter(part => part.type === "provider-retry").length, 1);
  assert.equal(retried.streaming, false);
});

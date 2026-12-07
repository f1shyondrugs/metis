import assert from "node:assert/strict";
import test from "node:test";
import type { Msg, WorkspaceItem } from "../shared/contracts/chat-client";
import {
  appendRunBoundary, appendRunText, applyRunCompaction, applyRunThinking, applyRunTool, applyRunWorkspace,
  bindRunAssistantMessageId, clearRunText, finishRunMessage, readRunToolUpdate, updateAssistantMessage,
} from "../features/chat/run/run-transcript";

import { mergeChatMessages } from "../shared/contracts/tool-call-display";

const blank: Msg = { id: "agent", role: "assistant", content: "", parts: [], streaming: true };

test("checkpoint before assistantId and reconnected stream render one answer at the submitted turn", () => {
  const prompt: Msg = { id: "prompt", role: "user", content: "Next turn" };
  const identical: Msg = { id: "prior", role: "assistant", content: "Same answer" };
  const pending: Msg = { ...blank, id: "a-optimistic" };
  const canonical: Msg = { ...blank, id: "server-assistant", content: "Same answer", historyPosition: 3 };
  // A partial history refresh can contain the canonical answer before its prompt
  // has been acknowledged. The prompt's optimistic slot is still on screen.
  const polled = mergeChatMessages([identical, prompt, pending], [identical, canonical], pending.id);
  const bound = bindRunAssistantMessageId(polled, pending.id, canonical.id);
  assert.deepEqual(bound.map(message => message.id), [identical.id, prompt.id, canonical.id]);
  assert.equal(bound[2].content, "", "the owning SSE replay must not start with the checkpoint text already appended");
  assert.equal(bound[2].historyPosition, 3);
  assert.equal(bindRunAssistantMessageId(bound, canonical.id, canonical.id), bound);
  const streamed = updateAssistantMessage(bound, canonical.id, message => appendRunText(message, "Same answer", 10));
  const finished = updateAssistantMessage(streamed, canonical.id, finishRunMessage);
  const refreshed = mergeChatMessages(finished, [identical, prompt, { ...canonical, streaming: false }]);
  assert.deepEqual(refreshed.map(message => [message.id, message.content]), [
    [identical.id, "Same answer"], [prompt.id, "Next turn"], [canonical.id, "Same answer"],
  ]);
});

test("an owning stream does not guess the answer ID from an unrelated automation message", () => {
  const prompt: Msg = { id: "prompt", role: "user", content: "Request" };
  const pending: Msg = { ...blank, id: "a-optimistic" };
  const automation: Msg = { id: "automation-result", role: "assistant", content: "Independent result" };
  const polled = mergeChatMessages([prompt, pending], [prompt, automation], pending.id);
  assert.ok(polled.some(message => message.id === pending.id));
  const bound = bindRunAssistantMessageId(polled, pending.id, "server-assistant");
  assert.equal(bound.find(message => message.id === automation.id)?.content, "Independent result");
});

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

  const compacted = applyRunCompaction(applyRunCompaction(updated, { id: "compact-a", status: "started" }), { id: "compact-a", status: "completed", afterTokens: 9 });
  assert.deepEqual(compacted.parts?.map(part => part.type), ["tool", "compaction"]);
  assert.equal(compacted.parts?.[1]?.type === "compaction" && compacted.parts[1].id, "compact-a");
  const boundary = { type: "provider-retry" as const, id: "retry-a", attempt: 1, maxRetries: 3, message: "Retry", detail: "Try again" };
  const retried = appendRunBoundary(appendRunBoundary(compacted, boundary), boundary);
  assert.equal(retried.parts?.filter(part => part.type === "provider-retry").length, 1);
  assert.equal(retried.streaming, false);
});

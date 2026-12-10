import assert from "node:assert/strict";
import test from "node:test";
import { mergeChatMessages } from "../shared/contracts/tool-call-display";
import { appendRunText, finishRunMessage } from "../features/chat/run/run-transcript";
import { projectChatTranscript } from "../shared/domain/chat/chat-program-events";
import type { Msg } from "../shared/contracts/chat-client";

test("the previous answer stays above the new prompt through live checkpoints", () => {
  const prior: Msg = { id: "previous", role: "assistant", content: "", createdAt: "2026-12-02T10:00:00.000Z" };
  const saved = { ...prior, content: "Previous answer" };
  const answered = finishRunMessage(appendRunText(prior, saved.content, 123));
  const prompt: Msg = { id: "prompt", role: "user", content: "Next prompt", createdAt: "2026-12-02T10:01:00.000Z" };
  const optimistic: Msg = { id: "a-optimistic", role: "assistant", content: "", streaming: true, createdAt: prompt.createdAt };
  const next = { ...optimistic, id: "next" };
  let current = [answered, prompt, optimistic];
  for (const [incoming, owner, expected] of [
    // A compact checkpoint can omit the older answer already on screen.
    [[{ ...prompt, createdAt: "2026-12-02T10:01:00.500Z" }], optimistic.id, [prior.id, prompt.id, optimistic.id]],
    [[saved, prompt, next], next.id, [prior.id, prompt.id, next.id]],
  ] as const) {
    current = mergeChatMessages(current, [...incoming], owner);
    assert.deepEqual(projectChatTranscript(current).map(item => item.id), expected);
  }
  current = current.map(message => message.id === next.id ? appendRunText(message, "New reply", 3) : message);
  current = mergeChatMessages(current, [saved, prompt, next], next.id);
  assert.deepEqual(current.map(message => [message.id, message.content]), [
    [prior.id, "Previous answer"], [prompt.id, "Next prompt"], [next.id, "New reply"],
  ]);
});

test("checkpoint inserts newly persisted records at transcript anchors without moving visible messages", () => {
  const assistant: Msg = { id: "answer", role: "assistant", content: "Answer", createdAt: "2026-12-02T10:01:00.000Z" };
  const draft: Msg = { id: "draft", role: "user", content: "New prompt", createdAt: "2026-12-02T10:01:01.000Z" };
  const older: Msg = { ...draft, id: "older", content: "Older prompt" };
  const attached: Msg = { ...assistant, id: "activity", content: "Remote activity" };
  assert.deepEqual(mergeChatMessages([assistant, draft], [older, assistant, attached]).map(message => message.id),
    ["older", "answer", "activity", "draft"]);
});

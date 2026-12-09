import assert from "node:assert/strict";
import test from "node:test";
import { layoutAssistantParts } from "../shared/contracts/tool-call-display";
import { advanceLiveMessageMotion, initialLiveMessageMotion, toolMotionKey } from "../features/chat/run/live-message-motion";
import { prepareAssistantMarkdown } from "../features/devices/assistant-images";
import { applyRunTool, readRunToolUpdate } from "../features/chat/run/run-transcript";
import { withSyncedFlat } from "../features/chat/transcript/message-projection";
import type { Msg, MsgPart } from "../shared/contracts/chat-client";

const tool = (id: string, status = "completed"): MsgPart => ({ type: "tool", id, name: "execute_command", status, input: JSON.stringify({ command: "echo " + id }), result: status === "completed" ? "ok" : undefined } as MsgPart);
const toolsOf = (blocks: ReturnType<typeof layoutAssistantParts>) => blocks.flatMap(block => block.type === "tools" ? block.tools : []);

test("unchanged tool parts keep their laid-out identity while a new event replaces one part", () => {
  const parts: MsgPart[] = [tool("a"), tool("b"), { type: "text", content: "between" }, tool("c", "running")];
  const first = toolsOf(layoutAssistantParts(parts));
  const message = applyRunTool({ id: "m", role: "assistant", content: "", ...withSyncedFlat(parts) } as Msg,
    readRunToolUpdate({ callId: "c", name: "execute_command", status: "completed", result: "done" }));
  const second = toolsOf(layoutAssistantParts(message.parts ?? []));
  assert.equal(second[0], first[0]);
  assert.equal(second[1], first[1]);
  assert.notEqual(second[2], first[2]);
  assert.equal((second[2] as { status?: string }).status, "completed");
});

test("legacy in-place part edits and duplicate call merges never reuse stale or shared entries", () => {
  const part = tool("x", "running");
  const before = toolsOf(layoutAssistantParts([part]))[0] as { status?: string };
  (part as { status?: string }).status = "completed";
  const after = toolsOf(layoutAssistantParts([part]))[0] as { status?: string };
  assert.equal(after.status, "completed");
  assert.equal(before.status, "running");
  const update = { ...tool("x"), result: "merged" } as MsgPart;
  const merged = toolsOf(layoutAssistantParts([part, update]));
  assert.equal(merged.length, 1);
  assert.equal((merged[0] as { result?: string }).result, "merged");
  // The cached entry for the original part is untouched by the merge.
  assert.equal((toolsOf(layoutAssistantParts([part]))[0] as { result?: string }).result, undefined);
});

test("live motion state is reused for re-renders with the same message snapshots", () => {
  const assistant = { id: "a", role: "assistant", content: "x", parts: [tool("t1")] };
  const messages = [{ id: "u", role: "user", content: "hi" }, assistant];
  const state = advanceLiveMessageMotion(initialLiveMessageMotion("chat", messages), "chat", messages, 1000);
  assert.equal(advanceLiveMessageMotion(state, "chat", [...messages], 1001), state);
  const grown = [messages[0], { ...assistant, parts: [...assistant.parts, tool("t2")] }];
  const next = advanceLiveMessageMotion(state, "chat", grown, 1002);
  assert.notEqual(next, state);
  assert.equal(next.toolBirths.get(toolMotionKey("a", "t2")), 1002);
  assert.equal(next.toolBirths.has(toolMotionKey("a", "t1")), false);
});

test("prepared assistant markdown is reused for identical text and still finds images", () => {
  const text = "See ![chart](https://example.invalid/chart.png) now " + Math.random();
  const first = prepareAssistantMarkdown(text);
  assert.equal(prepareAssistantMarkdown(text), first);
  assert.deepEqual(first.images, [{ src: "https://example.invalid/chart.png", alt: "chart" }]);
});

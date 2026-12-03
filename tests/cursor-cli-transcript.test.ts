import assert from "node:assert/strict";
import test from "node:test";
import { parseLocalChatTranscript } from "../features/chat/session/chat-transcript";

const session_id = "c6b62c6f-7ead-4fd6-9922-e952131177ff";
const line = (event: object) => ({ session_id, ...event });
const msg = (type: "user" | "assistant", text: string) => line({
  type, message: { role: type, content: [{ type: "text", text }] },
});
const init = line({ type: "system", subtype: "init", cwd: "/private/folder", apiKeySource: "login" });
const result = line({ type: "result", subtype: "success", is_error: false, result: "DUPLICATE TERMINAL" });
const events = [
  init,
  msg("user", "Review the synthetic example"),
  msg("assistant", "First segment"),
  line({ type: "tool_call", subtype: "completed", tool_call: { readToolCall: { result: "PRIVATE TOOL RESULT" } } }),
  msg("assistant", "Second segment"),
  result,
];
const parse = (records: object[]) => parseLocalChatTranscript("run.jsonl", records.map(value => JSON.stringify(value)).join("\r\n") + "\r\n");

test("projects documented Cursor CLI text, without terminal duplicate, tool content or metadata", () => {
  assert.deepEqual(parse(events), {
    format: "metis-chat-text-v1",
    title: "Cursor CLI transcript",
    messages: [
      { role: "user", text: "Review the synthetic example" },
      { role: "assistant", text: "First segment" },
      { role: "assistant", text: "Second segment" },
    ],
  });
});

test("rejects incomplete, failed, partial-stream, mixed-session and mixed-format inputs", () => {
  for (const records of [
    events.slice(0, -1),
    [...events.slice(0, -1), { ...result, is_error: true }],
    [init, events[1], { ...events[2], timestamp_ms: 1 }, result],
    [init, events[1], { ...events[2], model_call_id: "id" }, result],
    [init, events[1], { ...events[2], session_id: "10e11780-df2f-45dc-a1ff-4540af32e9c0" }, result],
    [init, events[1], { type: "event_msg", payload: { type: "agent_message", message: "foreign" } }, result],
    [init, events[1], msg("assistant", "x".repeat(32769)), result],
    [...events, init],
  ]) assert.equal(parse(records), null);
  assert.equal(parseLocalChatTranscript("run.jsonl", JSON.stringify(result) + "\n"), null);
});

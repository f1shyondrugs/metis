import assert from "node:assert/strict";
import test from "node:test";
import { resolveSubagentChatId } from "../features/chat/transcript/subagent-chat-target";

const delegated = JSON.stringify([{ type: "text", text: JSON.stringify({ agentId: "job-1", chatId: "chat-1", title: "Boost card", delegated: true, status: "queued" }) }]);
const never = async () => { throw new Error("must not load"); };

test("a delegation opens its real sub-chat, also when the row lacks sub-chat metadata", async () => {
  assert.equal(await resolveSubagentChatId({ name: "mcp__gateway__delegate_subagent", subagent: { chatId: "chat-0" } }, never), "chat-0");
  // Older Claude rows: no metadata, but the result names the chat.
  assert.equal(await resolveSubagentChatId({ name: "mcp__gateway__delegate_subagent", kind: "subagent", result: delegated }, never), "chat-1");
  // Compact rows: load the full tool output once and read the chat from it.
  const urls: string[] = [];
  const load = async (url: string) => { urls.push(url); return { input: JSON.stringify({ title: "Boost card" }), result: delegated }; };
  assert.equal(await resolveSubagentChatId({ name: "mcp__gateway__delegate_subagent", kind: "subagent", resultUrl: "/api/chats/p/tool-result?messageId=m&toolId=t" }, load), "chat-1");
  assert.deepEqual(urls, ["/api/chats/p/tool-result?messageId=m&toolId=t"]);
  // A follow-up to an existing sub-chat names it in its input.
  const sent = JSON.stringify([{ type: "text", text: JSON.stringify({ agentId: "job-2", chatId: "chat-2", delegated: true }) }]);
  assert.equal(await resolveSubagentChatId({ name: "subchat_send", input: JSON.stringify({ chatId: "chat-2", prompt: "more" }), result: sent }, never), "chat-2");
});

test("provider-native agents without a Metis chat resolve to nothing instead of a separate screen", async () => {
  assert.equal(await resolveSubagentChatId({ name: "Task", kind: "subagent", input: JSON.stringify({ description: "Search", prompt: "find" }) }, never), undefined);
  assert.equal(await resolveSubagentChatId({ name: "Task", kind: "subagent", resultUrl: "/api/chats/p/tool-result?messageId=m&toolId=t" }, async () => ({ result: "done" })), undefined);
  assert.equal(await resolveSubagentChatId({ name: "mcp__gateway__delegate_subagent", resultUrl: "/api/chats/p/tool-result?messageId=m&toolId=t" }, async () => { throw new Error("offline"); }), undefined);
});

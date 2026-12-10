import assert from "node:assert/strict";
import test from "node:test";
import {
  dedupeChatBarSubagents,
  isBarSubagentLive,
  isChatBarSubagent,
  isSidebarSubagentTrace,
  isSubagentControlName,
  isSubagentSpawnName,
} from "../shared/contracts/subagent-bar";

test("status tools are not chat-bar subagents even with an agentId", () => {
  assert.equal(isSubagentControlName("subagent_status"), true);
  assert.equal(isSubagentSpawnName("subagent_status"), false);
  assert.equal(
    isChatBarSubagent({
      name: "subagent_status",
      kind: "subagent",
      subagent: { agentId: "job-1", chatId: "chat-1" },
    }),
    false,
  );
  assert.equal(
    isChatBarSubagent({
      name: "delegate_subagent",
      kind: "subagent",
      subagent: { agentId: "job-1", chatId: "chat-1" },
    }),
    true,
  );
});

test("managed delegation in the transcript does not add duplicate Sidebar rows without a receipt", () => {
  const toolRows = [
    { name: "delegate_subagent", kind: "subagent", status: "completed" },
    { name: "mcp__metis_ai__delegate_subagent", status: "running" },
    { name: "metis_ai.delegate_subagent", status: "completed", subagent: { title: "Test" } },
    { name: "subchat_send", status: "completed" },
    { name: "task", status: "completed", subagent: { chatId: "real-child" } },
    { name: "spawn_subagent", status: "completed" },
    { name: "Task", status: "running" },
  ];
  assert.equal(isChatBarSubagent(toolRows[0]), true, "managed runs remain available to the transcript/composer");
  assert.deepEqual(toolRows.filter(isSidebarSubagentTrace).map(row => row.name), ["spawn_subagent", "Task"]);
});

test("chat bar keeps one chip per child agent", () => {
  const tools = dedupeChatBarSubagents([
    { id: "spawn", subagent: { agentId: "job-1", chatId: "chat-1" } },
    { id: "status", subagent: { agentId: "job-1", chatId: "chat-1" } },
  ]);
  assert.deepEqual(tools.map((tool) => tool.id), ["spawn"]);
});

test("a completed spawn stays live while the child run is waiting", () => {
  assert.equal(
    isBarSubagentLive(
      { status: "completed", subagent: { chatId: "chat-1" }, sourceMessageIsLatestAssistant: true },
      "waiting_for_user",
      () => false,
    ),
    true,
  );
  assert.equal(
    isBarSubagentLive(
      { status: "completed", subagent: { chatId: "chat-1" }, sourceMessageIsLatestAssistant: true },
      "completed",
      () => false,
    ),
    false,
  );
});

test("a blocking wait on a sub-chat is announced with its title instead of looking stuck", async () => {
  const { subagentWaitActivity, subagentWaitTarget } = await import("../shared/contracts/subagent-bar");
  const delegation = { subagent: { agentId: "job-1", chatId: "chat-1", title: "Boost card" } };
  const poll = (input: Record<string, unknown>, status = "running") => ({ name: "mcp__gateway__subagent_status", status, input: JSON.stringify(input) });
  assert.deepEqual(subagentWaitActivity([poll({ agentId: "job-1", waitMs: 90000 })], [delegation]),
    { label: "Waiting for sub-chat “Boost card” to finish", key: "subagent-wait:job-1" });
  // The same wait keeps one key across repeated polls, so elapsed time keeps counting.
  assert.equal(subagentWaitActivity([poll({ agentId: "job-1", waitMs: 60000 })], [delegation])?.key, "subagent-wait:job-1");
  assert.deepEqual(subagentWaitActivity([poll({ waitMs: 60000 })], [delegation]), { label: "Waiting for sub-chat to finish", key: "subagent-wait:any" });
  assert.equal(subagentWaitActivity([{ name: "wait_for", status: "running", input: JSON.stringify({ event: "subagent.terminal", targetId: "job-1" }) }], [delegation])?.label,
    "Waiting for sub-chat “Boost card” to finish");
  assert.equal(subagentWaitActivity([{ name: "mcp__gateway__delegate_subagent", status: "running", input: JSON.stringify({ title: "Research", prompt: "x" }) }], [])?.label,
    "Waiting for sub-chat “Research” to finish");
  assert.equal(subagentWaitActivity([
    poll({ agentId: "job-1", waitMs: 1 }),
    { name: "wait_for", status: "running", input: JSON.stringify({ event: "subagent.terminal", targetId: "job-2" }) },
  ], [delegation])?.label, "Waiting for 2 sub-chats to finish");
  // Not a wait: instant status reads, finished polls, non-blocking delegations and other tools.
  assert.equal(subagentWaitActivity([poll({ agentId: "job-1" })], [delegation]), null);
  assert.equal(subagentWaitActivity([poll({ agentId: "job-1", waitMs: 90000 }, "completed")], [delegation]), null);
  assert.equal(subagentWaitTarget({ name: "delegate_subagent", status: "running", input: JSON.stringify({ wait: false }) }), null);
  assert.equal(subagentWaitTarget({ name: "wait_for", status: "running", input: JSON.stringify({ event: "browser.download.completed", targetId: "t" }) }), null);
  assert.equal(subagentWaitTarget({ name: "mcp__gateway__execute_command", status: "running", input: "{}" }), null);
  assert.equal(subagentWaitTarget({ name: "mcp__gateway__subagent_status", status: "running", input: JSON.stringify({ waitMs: 5 }), result: "done" }), null);
});

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { dedupeChatBarSubagents, isChatBarSubagent } from "../shared/contracts/subagent-bar";
import { subagentMetadataFromTool } from "../shared/contracts/subagent-tool";

const root = mkdtempSync(path.join(os.tmpdir(), "metis-reusable-subchats-"));
const token = "synthetic-subchat-token";
Object.assign(process.env, {
  NODE_ENV: "test", CHAT_DATA_DIR: root, CHAT_DB_PATH: path.join(root, "db.sqlite"),
  AI_CHAT_ROOT: root, AGENT_CWD: root, AI_CHAT_MCP_STATE_DIR: path.join(root, "mcp-state"),
  AI_CHAT_INTERNAL_ORIGIN: "http://127.0.0.1:1",
  AI_CHAT_SUBAGENT_URL: "http://127.0.0.1:1/api/internal/mcp-subagent",
  AI_CHAT_WORKER_CONCURRENCY: "8", MCP_BEARER_TOKEN: token,
});
for (const key of ["AI_CHAT_TEST_BYPASS_LEASE", "AI_CHAT_WORKER_ID", "AI_CHAT_JOB_LEASE_TOKEN", "AI_CHAT_JOB_ID"])
  delete process.env[key];
after(() => rmSync(root, { recursive: true, force: true }));

test("the gateway finds an earlier Sub-chat and sends exactly one follow-up to the existing transcript", async t => {
  const [chats, jobs, auth, route, gateway] = await Promise.all([
    import("../server/db/db-store"), import("../server/db/db-jobs"), import("../server/auth/auth"),
    import("../app/api/internal/mcp-subagent/route"), import("../packages/mcp-gateway/src/dispatch/gateway-core.mjs"),
  ]);
  const owner = auth.createUser("reusable-subchat-owner", "synthetic-password").id;
  const outsider = auth.createUser("reusable-subchat-other", "synthetic-password").id;
  const parent = chats.createChat("Parent", undefined, owner);
  const unrelated = chats.createChat("Unrelated", undefined, owner);
  const foreign = chats.createChat("Foreign", undefined, outsider);
  chats.updateChat(parent.id, { runtimeMode: "approval-required" }, owner);

  const run = (chatId: string, userId: string, modeId = "agent", incognito = false) => {
    const job = jobs.enqueueJob({ chatId, userId, message: "Parent turn", modeId, incognito });
    const claimed = jobs.claimNextJob({ workerId: "subchat-test-worker" })!;
    assert.equal(claimed.id, job.id);
    return { userId, chatId, jobId: job.id, workerId: claimed.leaseOwner!, leaseToken: claimed.leaseToken!, runtimeMode: "approval-required" };
  };
  const path = "http://127.0.0.1:1/api/internal/mcp-subagent";
  t.mock.method(globalThis, "fetch", async (url: string | URL | Request, init?: RequestInit) => {
    const req = new Request(url, init);
    if (new URL(req.url).pathname === "/api/internal/mcp-question") return Response.json({ waitingForUser: false });
    assert.equal(req.url, path);
    return route.POST(req);
  });
  const call = (name: string, args: Record<string, unknown>, context: ReturnType<typeof run>) =>
    gateway.dispatchGatewayTool(name, args, { auditCall: false, context });
  const data = (result: Awaited<ReturnType<typeof call>>) => {
    assert.ok(!result.isError, JSON.stringify(result));
    return JSON.parse(result.content[0].text!);
  };
  const request = (c: ReturnType<typeof run>, body: Record<string, unknown>, headers: Record<string, string> = {}) =>
    route.POST(new Request(path, { method: "POST", headers: {
      authorization: `Bearer ${token}`, "x-ai-chat-user-id": c.userId, "x-ai-chat-id": c.chatId,
      "x-ai-chat-job-id": c.jobId, "x-ai-chat-worker-id": c.workerId, "x-ai-chat-lease-token": c.leaseToken, ...headers,
    }, body: JSON.stringify(body) }));

  const prior = run(parent.id, owner);
  const created = data(await call("delegate_subagent", { title: "Catalog", prompt: "Initial assignment", wait: false }, prior));
  const child = created.chatId;
  assert.equal(chats.getChatMetadata(child, owner)?.runtimeMode, "approval-required");
  jobs.updateJob(created.jobId, { status: "completed" }, { control: true });
  for (let i = 0; i < 26; i++) chats.appendMessage(child, {
    role: "assistant", content: i === 0 ? "Älterer Katalogfund" : `Previous answer ${i}`,
  }, owner);
  chats.updateChat(child, { runStatus: "completed" }, owner);
  jobs.updateJob(prior.jobId, { status: "completed" }, { control: true });
  assert.equal((await request(prior, { action: "search" })).status, 401);

  const later = run(parent.id, owner);
  const matches = data(await call("subchat_search", { query: "catalog" }, later));
  assert.deepEqual(matches.subchats.map((hit: { chatId: string }) => hit.chatId), [child]);
  const recent = data(await call("subchat_search", { chatId: child, query: "älterer katalogfund" }, later)).subchats[0];
  assert.deepEqual(recent.messages, []);
  const older = data(await call("subchat_search", { chatId: child, query: "älterer katalogfund", before: recent.nextBefore }, later)).subchats[0];
  assert.deepEqual(older.messages, [{ role: "assistant", text: "Älterer Katalogfund" }]);
  for (const [headers, status] of [
    [{ "x-ai-chat-lease-token": "wrong" }, 401],
    [{ "x-ai-chat-user-id": outsider }, 401],
    [{ "x-ai-chat-id": unrelated.id }, 401],
  ] as const) assert.equal((await request(later, { action: "search", chatId: child }, headers)).status, status);
  for (const id of [foreign.id, unrelated.id, parent.id]) {
    const nope = await request(later, { action: "send", chatId: id, prompt: "Not allowed", requestId: "denied", wait: false });
    assert.equal(nope.status, 404);
  }

  const payload = { chatId: child, prompt: "New question for the same catalog", requestId: "follow-up-one", wait: false };
  chats.updateChat(child, { runtimeMode: "full-access" }, owner);
  assert.equal((await request(later, { action: "send", ...payload })).status, 403);
  chats.updateChat(child, { runtimeMode: "approval-required" }, owner);
  const followup = data(await call("subchat_send", payload, later));
  assert.equal(followup.chatId, child);
  assert.notEqual(followup.jobId, created.jobId);
  assert.equal(jobs.getJob(followup.jobId)?.parentJobId, later.jobId);
  assert.equal(jobs.getJob(created.jobId)?.status, "completed");
  const duplicate = data(await call("subchat_send", payload, later));
  assert.equal(duplicate.jobId, followup.jobId);
  assert.equal(duplicate.deduplicated, true);
  assert.equal((await request(later, { action: "send", ...payload, prompt: "Different message for same key" })).status, 409);
  assert.equal((await request(later, { action: "send", ...payload, requestId: "while-busy" })).status, 409);
  const history = chats.getChat(child, owner)!.messages;
  assert.equal(history[0]?.content, "Initial assignment");
  assert.equal(history.filter(message => message.content === payload.prompt).length, 1);
  assert.equal(history.length, 28);
  assert.equal(chats.getChatMetadata(child, owner)?.archived, true);
  assert.deepEqual(chats.getChat(parent.id, owner)?.messages, []);

  const resultPromise = call("subchat_send", { ...payload, wait: true }, later);
  await delay(20);
  chats.appendMessage(child, { role: "assistant", content: "Answer in the reused Sub-chat" }, owner);
  jobs.updateJob(followup.jobId, { status: "completed" }, { control: true });
  const final = data(await resultPromise);
  assert.equal(final.output, "Answer in the reused Sub-chat");
  assert.deepEqual(final.messages.map((message: { text: string }) => message.text), [payload.prompt, final.output]);

  const otherParent = run(unrelated.id, owner);
  assert.deepEqual(data(await call("subchat_search", {}, otherParent)).subchats, []);
  assert.equal((await request(otherParent, { action: "send", ...payload })).status, 404);
  const incognito = run(chats.createChat("Incognito run", undefined, owner).id, owner, "agent", true);
  assert.equal((await request(incognito, { action: "search", chatId: child })).status, 404);
  assert.equal((await request(incognito, { action: "send", ...payload })).status, 404);
});

test("successful follow-ups update one Sub-chat row; failed dispatch and native tools remain separate", () => {
  const input = { chatId: "chat-1", prompt: "More details" };
  const original = { id: "original", name: "delegate_subagent", subagent: { chatId: "chat-1", agentId: "job-1" } };
  const native = { id: "native", name: "Task", subagent: { agentId: "job-3" } };
  const followup = { id: "follow-up", name: "mcp__metis_ai__subchat_send",
    subagent: subagentMetadataFromTool("mcp__metis_ai__subchat_send", input, { chatId: "chat-1", agentId: "job-2", delegated: true }) };
  assert.equal(isChatBarSubagent(followup), true);
  assert.equal(subagentMetadataFromTool("subchat_send", input, { error: "Not found" }), undefined);
  assert.equal(subagentMetadataFromTool("subchat_send", input, { chatId: "wrong", agentId: "foreign", delegated: true }), undefined);
  assert.equal(isChatBarSubagent({ ...followup, subagent: undefined }), false);
  assert.deepEqual(dedupeChatBarSubagents([original, native, followup]).map(tool => tool.id), ["follow-up", "native"]);
});

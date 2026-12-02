import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { goalCompletionToken } from "../server/chats/goal-completion";
import type { AgentJob } from "../server/chats/jobs";
import type { ChatMessage } from "../server/db/store";

const dir = mkdtempSync(path.join(os.tmpdir(), "metis-goal-completion-"));
Object.assign(process.env, {
  CHAT_DATA_DIR: dir, CHAT_DB_PATH: path.join(dir, "chat.sqlite"),
  AI_CHAT_ROOT: dir, AGENT_CWD: dir, MCP_BEARER_TOKEN: "synthetic-goal-bearer",
  AI_CHAT_INTERNAL_ORIGIN: "http://127.0.0.1:1", AI_CHAT_AGENT_STATE_URL: "http://127.0.0.1:1/api/internal/mcp-agent-state",
});
for (const name of ["AI_CHAT_JOB_ID", "AI_CHAT_WORKER_ID", "AI_CHAT_JOB_LEASE_TOKEN", "AI_CHAT_TEST_BYPASS_LEASE"]) delete process.env[name];
test.after(() => rmSync(dir, { recursive: true, force: true }));

const loaded = Promise.all([
  import("../server/db/db-jobs"), import("../server/db/db-store"), import("../server/db/sqlite"),
  import("../app/api/internal/mcp-agent-state/route"),
]);
const goal = "Deliver and verify the working export";
const assistantId = "assistant-proof";
const todo = (status: string): NonNullable<ChatMessage["tools"]>[number] => ({
  id: "tasks", name: "write_todos", kind: "todo", status: "completed",
  result: JSON.stringify({ todos: [{ id: "verify", content: "Verify delivered export", status }] }),
});

async function fixture(options: { statuses?: string[]; configured?: Partial<AgentJob>; emptyReport?: boolean } = {}) {
  const [jobs, store, sqlite, route] = await loaded;
  const ownerId = crypto.randomUUID();
  sqlite.getDatabase().prepare("INSERT INTO users(id, username, password_hash, created_at) VALUES(?,?,?,?)")
    .run(ownerId, ownerId, "unused", new Date().toISOString());
  const chat = store.createChat("Goal completion fixture", undefined, ownerId);
  store.updateChat(chat.id, {
    sessionState: {
      goal, input: "Unsaved UI draft",
      goalReferences: [{ kind: "file", id: "export", label: "Export artifact" }],
      workspaceTab: "files",
    },
  }, ownerId);
  store.appendMessage(chat.id, {
    id: assistantId, role: "assistant", content: options.emptyReport ? "" : "Export delivered and verified.",
    ...(options.statuses ? { tools: options.statuses.map((status, i) => ({ ...todo(status), id: "tasks" + i })) } : {}),
  }, ownerId);
  const queued = jobs.enqueueJob({ chatId: chat.id, userId: ownerId, message: "Deliver the export", ...options.configured });
  let job = jobs.claimNextJob({ workerId: "test-goal-worker" })!;
  assert.equal(job.id, queued.id);
  const state = () => store.getChatMetadata(chat.id, ownerId)?.sessionState;
  const token = () => goalCompletionToken(state(), jobs.getJob(job.id)!);
  const mark = (value: string | null = token(), headers: Record<string, string> = {}, verification = "Read the delivered artifact and matched its checksum.") =>
    route.POST(new Request("http://localhost/api/internal/mcp-agent-state", {
      method: "POST",
      headers: {
        authorization: "Bearer synthetic-goal-bearer",
        "content-type": "application/json",
        "x-ai-chat-id": chat.id, "x-ai-chat-user-id": ownerId, "x-ai-chat-job-id": job.id,
        "x-ai-chat-worker-id": job.leaseOwner!, "x-ai-chat-lease-token": job.leaseToken!,
        ...headers,
      },
      body: JSON.stringify({ action: "complete_goal", token: value, verification }),
    }));
  const finish = (reportId = assistantId) => jobs.commitWithUserInputContinuation(job.id, () => {
    assert.ok(jobs.updateJob(job.id, { status: "completed" }));
  }, undefined, reportId);
  const changeAttempt = () => {
    jobs.updateJob(job.id, { status: "queued" });
    job = jobs.claimNextJob({ workerId: "test-goal-worker" })!;
    assert.equal(job.id, queued.id);
  };
  return { jobs, store, chat, job, ownerId, state, token, mark, finish, changeAttempt };
}

test("leased evidence only clears at durable success; draft and workspace survive", async () => {
  const f = await fixture({ statuses: ["completed"] });
  const marked = await f.mark();
  assert.equal(marked.status, 200);
  assert.deepEqual(await marked.json(), { accepted: true, clearsAfterSuccessfulTurn: true });
  assert.equal(f.state()?.goal, goal, "tool must not clear eagerly");
  assert.equal(f.finish(), "completed");
  assert.equal(f.jobs.getJob(f.job.id)?.status, "completed");
  assert.equal(f.state()?.goal, undefined);
  assert.equal(f.state()?.goalReferences, undefined);
  assert.equal(f.state()?.input, "Unsaved UI draft");
  assert.equal(f.state()?.workspaceTab, "files");
});

test("gateway exposes the tool only with its write grant and sends the current lease", async t => {
  const f = await fixture();
  const [{ dispatchGatewayTool }, route, { formatChatGoal }] = await Promise.all([
    import("../packages/mcp-gateway/src/dispatch/gateway-core.mjs"), loaded.then(items => items[3]), import("../server/chats/chat-goal"),
  ]);
  const context = {
    userId: f.ownerId, chatId: f.chat.id, jobId: f.job.id, source: "agent",
    workerId: f.job.leaseOwner!, leaseToken: f.job.leaseToken!, runtimeMode: "full-access",
  };
  const token = f.token()!;
  assert.ok(formatChatGoal(f.state(), f.ownerId, f.chat.id, false, f.job).includes(`token "${token}"`));
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string | URL | Request, options?: RequestInit) => {
    const request = new Request(url, options);
    const pathname = new URL(request.url).pathname;
    if (pathname !== "/api/internal/mcp-agent-state") return Response.json({ waitingForUser: false });
    calls.push(pathname);
    assert.equal(request.headers.get("x-ai-chat-lease-token"), f.job.leaseToken);
    return route.POST(request);
  });
  const input = { token, verification: "Export checksum matched the supplied reference." };
  const forbidden = await dispatchGatewayTool("complete_goal", input, {
    auditCall: false, context: { ...context, modePolicy: JSON.stringify({ allowedCategories: ["read", "plan"] }) },
  });
  assert.equal(forbidden.isError, true);
  assert.deepEqual(calls, []);
  const accepted = await dispatchGatewayTool("complete_goal", input, {
    auditCall: false, context: { ...context, modePolicy: JSON.stringify({ allowedCategories: ["write"] }) },
  });
  assert.equal(accepted.isError, undefined, JSON.stringify(accepted));
  assert.equal(JSON.parse(accepted.content[0].text!).accepted, true);
  assert.deepEqual(calls, ["/api/internal/mcp-agent-state"]);
  assert.equal(f.finish(), "completed");
  assert.equal(f.state()?.goal, undefined);
});

test("provider success or completed checklist alone is not proof; skipped/cancelled/blocked lists stay active", async () => {
  const unverified = await fixture({ statuses: ["completed"] });
  assert.equal(unverified.finish(), "completed");
  assert.equal(unverified.state()?.goal, goal);
  for (const status of ["skipped", "cancelled", "blocked", "pending", "in_progress"]) {
    const f = await fixture({ statuses: [status] });
    assert.equal((await f.mark()).status, 200);
    assert.equal(f.finish(), "completed");
    assert.equal(f.state()?.goal, goal, status);
  }
});

test("reaffirmed or re-edited goal is never cleared by a stale receipt, even when the text matches again", async () => {
  const f = await fixture();
  const old = f.token();
  assert.equal((await f.mark(old)).status, 200);
  f.store.updateChat(f.chat.id, { sessionState: { goal: "Different goal" } }, f.ownerId);
  f.store.updateChat(f.chat.id, { sessionState: { goal, goalRevision: f.state()?.goalRevision } }, f.ownerId);
  assert.notEqual(f.token(), old);
  assert.equal((await f.mark(old)).status, 409);
  assert.equal(f.finish(), "completed");
  assert.equal(f.state()?.goal, goal);
});

test("draft-only metadata updates preserve the receipt, but edits to goal references renew it", async () => {
  const f = await fixture();
  const old = f.token();
  f.store.updateChat(f.chat.id, { sessionState: { input: "Live draft", goalRevision: "injected" } }, f.ownerId);
  assert.equal(f.token(), old);
  assert.equal((await f.mark()).status, 200);
  f.store.updateChat(f.chat.id, { sessionState: { goalReferences: [{ kind: "file", id: "second", label: "New reference" }] } }, f.ownerId);
  assert.notEqual(f.token(), old);
  assert.equal(f.finish(), "completed");
  assert.equal(f.state()?.goalReferences?.[0].id, "second");
  assert.equal(f.state()?.goal, goal);
});

test("expired job context, wrong owner/chat and missing evidence cannot record completion", async () => {
  const f = await fixture();
  assert.equal((await f.mark(undefined, { "x-ai-chat-user-id": crypto.randomUUID() })).status, 401);
  assert.equal((await f.mark(undefined, { "x-ai-chat-id": crypto.randomUUID() })).status, 401);
  assert.equal((await f.mark(undefined, { "x-ai-chat-lease-token": "wrong" })).status, 401);
  assert.equal((await f.mark(undefined, {}, "  ")).status, 400);
  assert.equal(f.jobs.getJob(f.job.id)?.goalCompletion, undefined);
  f.jobs.updateJob(f.job.id, { status: "error" });
  assert.equal((await f.mark()).status, 401);
  assert.equal(f.finish(), "stopped");
  assert.equal(f.state()?.goal, goal);
});

test("both a new lease attempt and an in-lease provider retry invalidate older proof", async () => {
  for (const transition of ["retry", "lease"]) {
    const f = await fixture();
    const old = f.token();
    assert.equal((await f.mark(old)).status, 200);
    if (transition === "lease") f.changeAttempt();
    else f.jobs.updateJob(f.job.id, { providerRetryCount: 1 });
    assert.notEqual(f.token(), old);
    assert.equal((await f.mark(old)).status, 409);
    assert.equal(f.finish(), "completed");
    assert.equal(f.state()?.goal, goal);
  }
});

test("awaiting user input, missing final response and unsuccessful finalization preserve the goal", async () => {
  const awaiting = await fixture();
  assert.equal((await awaiting.mark()).status, 200);
  awaiting.jobs.updateJob(awaiting.job.id, { status: "waiting_input" });
  assert.equal(awaiting.finish(), "waiting");
  assert.equal(awaiting.state()?.goal, goal);
  awaiting.jobs.updateJob(awaiting.job.id, { status: "cancelled" });

  const empty = await fixture({ emptyReport: true });
  assert.equal((await empty.mark()).status, 200);
  assert.equal(empty.finish(), "completed");
  assert.equal(empty.state()?.goal, goal);

  const interrupted = await fixture();
  assert.equal((await interrupted.mark()).status, 200);
  assert.throws(() => interrupted.jobs.commitWithUserInputContinuation(interrupted.job.id, () => {
    throw new Error("commit failed");
  }, undefined, assistantId), /commit failed/);
  assert.equal(interrupted.state()?.goal, goal);
  assert.equal(interrupted.jobs.getJob(interrupted.job.id)?.status, "running");
  interrupted.jobs.updateJob(interrupted.job.id, { status: "cancelled" });
});

async function checkpointIncompleteGoal(f: Awaited<ReturnType<typeof fixture>>) {
  const { requestTaskContinuation } = await import("../server/runtime/task-continuation");
  const checkpoint = {
    id: "incomplete-goal-checkpoint", role: "assistant" as const,
    content: "Verifying the export is still pending.", tools: [todo("pending")],
  };
  assert.equal(requestTaskContinuation({
    jobId: f.job.id, assistantMessage: checkpoint, outcome: "success",
    checkpoint: () => { assert.ok(f.store.appendMessage(f.chat.id, checkpoint, f.ownerId)); },
  }), true);
  assert.equal(f.jobs.getJob(f.job.id)?.status, "switching");
  f.changeAttempt();
}

test("an unchanged Goal keeps its pending checkpoint across a resumed final answer without a Tasks rewrite", async () => {
  const f = await fixture();
  await checkpointIncompleteGoal(f);
  f.store.appendMessage(f.chat.id, { id: "resumed-final", role: "assistant", content: "Export verified." }, f.ownerId);
  assert.equal((await f.mark()).status, 200);
  assert.equal(f.finish("resumed-final"), "completed");
  assert.equal(f.state()?.goal, goal);
});

test("a confirmed current checklist can complete the same Goal's previously pending checkpoint", async () => {
  const f = await fixture();
  await checkpointIncompleteGoal(f);
  f.store.appendMessage(f.chat.id, {
    id: "resumed-final", role: "assistant", content: "Export verified.", tools: [todo("done")],
  }, f.ownerId);
  assert.equal((await f.mark()).status, 200);
  assert.equal(f.finish("resumed-final"), "completed");
  assert.equal(f.state()?.goal, undefined);
});

test("a replaced Goal revision never inherits the old checkpoint, even when the visible text matches", async () => {
  const f = await fixture();
  await checkpointIncompleteGoal(f);
  const firstRevision = f.state()?.goalRevision;
  f.store.updateChat(f.chat.id, { sessionState: { goal: "Another Goal" } }, f.ownerId);
  f.store.updateChat(f.chat.id, { sessionState: { goal } }, f.ownerId);
  assert.notEqual(f.state()?.goalRevision, firstRevision);
  f.store.appendMessage(f.chat.id, { id: "resumed-final", role: "assistant", content: "New export verified." }, f.ownerId);
  assert.equal((await f.mark()).status, 200);
  assert.equal(f.finish("resumed-final"), "completed");
  assert.equal(f.state()?.goal, undefined);
});

test("automations and inherited goals cannot use another run to clear owner goal state", async () => {
  const f = await fixture({ configured: { automationId: "synthetic" } });
  assert.equal(f.token(), null);
  assert.equal((await f.mark("a".repeat(64))).status, 409);
  assert.equal(f.finish(), "completed");
  assert.equal(f.state()?.goal, goal);

  const child = await fixture();
  child.store.updateChat(child.chat.id, { sessionState: { goalOriginChatId: f.chat.id } }, child.ownerId);
  assert.equal(child.token(), null);
  assert.equal((await child.mark("a".repeat(64))).status, 409);
  assert.equal(child.finish(), "completed");
  assert.equal(child.state()?.goal, goal);
});

import assert from "node:assert/strict";
import { rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import test, { after, before } from "node:test";
import { automationSidebarBounds, clampAutomationSidebarWidth } from "../features/automations/automation-sidebar-layout";

const dataDir = path.join(os.tmpdir(), `metis-automations-${randomUUID()}`);
process.env.CHAT_DATA_DIR = dataDir;
process.env.CHAT_DB_PATH = path.join(dataDir, "chat.sqlite");
process.env.MCP_BEARER_TOKEN = "automation-test-token";

const modulesPromise = Promise.all([
  import("../server/auth/auth"),
  import("../server/db/db-store"),
  import("../server/automations/automations"),
  import("../server/db/db-jobs"),
  import("../server/db/sqlite"),
]);
let modules!: Awaited<typeof modulesPromise>;

before(async () => {
  modules = await modulesPromise;
});

after(async () => {
  await rm(dataDir, { recursive: true, force: true });
});

test("automation runs are isolated, durable, tool-capable jobs with long runtime limits", () => {
  const { createUser } = modules[0];
  const { appendMessage, createChat, getChat, listChatsForUser, updateChat } = modules[1];
  const {
    claimDueAutomations,
    createAutomation,
    deleteAutomation,
    finalizeAutomationRunForJob,
    getAutomation,
    queueAutomationRun,
  } = modules[2];
  const { getJob, updateJob } = modules[3];
  const { getDatabase } = modules[4];

  const user = createUser("automation-owner", "test-password");
  const contextChat = createChat("Automation context", {
    tabs: [{ id: "tab-1", title: "Initial", url: "https://example.com" }],
    activeTabId: "tab-1",
    sessionKey: "automation-browser-session",
    updatedAt: new Date().toISOString(),
  }, user.id);

  appendMessage(contextChat.id, { role: "user", content: "Use the existing signed-in browser session for this automation." }, user.id);

  const automation = createAutomation({
    ownerId: user.id,
    chatId: contextChat.id,
    name: "Long browser task",
    prompt: "Use the browser and MCP tools to complete the task.",
    creator: "user",
    maxRunMinutes: 3 * 24 * 60,
    schedule: { kind: "interval", everyMinutes: 60 },
    timezone: "Europe/Berlin",
  });

  assert.equal(automation.modeId, "agent");
  assert.equal(automation.projectId, undefined);
  assert.equal(automation.maxRunMinutes, 4320);
  assert.deepEqual(automation.graph.nodes.map((node) => node.kind), ["trigger", "agent", "tools"]);
  assert.equal(automation.graph.nodes.at(-1)?.config?.browser, true);
  assert.equal(automation.graph.nodes.at(-1)?.config?.mcp, "all");

  const queued = queueAutomationRun(automation, "manual");
  const job = getJob(queued.job.id);
  assert.equal(job?.maxRuntimeMs, 4320 * 60_000);
  assert.equal(job?.modeId, "agent");
  assert.equal(job?.automationId, automation.id);
  assert.match(job?.automationContext || "", /existing signed-in browser session/);

  const runChat = getChat(queued.run.chatId, user.id);
  assert.ok(runChat);
  assert.notEqual(runChat?.id, contextChat.id);
  assert.equal(runChat?.automationId, automation.id);
  assert.equal(runChat?.automationRunId, queued.run.id);
  assert.equal(runChat?.browserContext?.sessionKey, "automation-browser-session");
  assert.equal(runChat?.messages[0]?.content, automation.prompt);

  const normalChatIds = listChatsForUser(user.id).map((chat) => chat.id);
  assert.ok(normalChatIds.includes(contextChat.id));
  assert.ok(!normalChatIds.includes(queued.run.chatId), "run chats stay out of the normal sidebar index");

  // Even if the schedule becomes overdue, a long active run must never be claimed a second time.
  getDatabase().prepare(
    "UPDATE automations SET next_run_at = ?, claimed_at = NULL WHERE id = ?",
  ).run(new Date(Date.now() - 60_000).toISOString(), automation.id);
  assert.equal(claimDueAutomations().some((item) => item.id === automation.id), false);

  updateChat(queued.run.chatId, {
    browserContext: {
      tabs: [{ id: "tab-2", title: "Finished", url: "https://example.com/finished" }],
      activeTabId: "tab-2",
      sessionKey: "automation-browser-session",
      updatedAt: new Date().toISOString(),
    },
  }, user.id);
  appendMessage(queued.run.chatId, { role: "assistant", content: "Task completed with browser + MCP tools." }, user.id);
  updateJob(queued.job.id, { status: "completed" });
  finalizeAutomationRunForJob(queued.job.id);

  const completed = getAutomation(automation.id, user.id);
  assert.equal(completed?.status, "active");
  assert.equal(completed?.runs?.[0]?.status, "completed");
  assert.match(completed?.runs?.[0]?.resultPreview || "", /Task completed/);
  assert.equal(getChat(contextChat.id, user.id)?.browserContext?.activeTabId, "tab-2", "browser state carries forward to the next isolated run");

  assert.equal(deleteAutomation(automation.id, user.id), true);
  assert.equal(getChat(queued.run.chatId, user.id), null, "deleting an automation removes its auxiliary run chats");
  assert.ok(getChat(contextChat.id, user.id), "the user-selected context chat is preserved");
});

test("scheduled runs use the initiating chat by default or an explicit destination and persist only the final reply", async t => {
  const [auth, store, automation, jobs] = modules;
  const { POST: agentAutomation } = await import("../app/api/internal/mcp-automation/route");
  const { GET: readChat } = await import("../app/api/chats/[id]/route");
  const { aiSdkAdapter } = await import("../server/providers/adapters/ai-sdk");
  const { runAlternativeProviderJob } = await import("../server/providers/runner");
  const providers = await import("../server/providers/provider-connections");
  const access = await import("../server/providers/model-access");
  const user = auth.createUser("delivery-product-owner", "test-password");
  const other = auth.createUser("delivery-product-outsider", "test-password");
  const origin = store.createChat("Origin", undefined, user.id);
  const target = store.createChat("Explicit target", undefined, user.id);
  const connection = providers.upsertProviderConnection(user.id, {
    providerKey: "ollama", authType: "local", slug: "fixture-model", label: "Fixture model",
    baseUrl: "http://127.0.0.1:1",
  });
  assert.ok(connection);
  providers.saveProviderModels(connection.id, [{ id: "fixture-model", displayName: "Fixture model" }]);
  access.ensureAllModelAccess(user.id);
  const modelId = `ollama:${connection.id}:fixture-model`;
  const initiatingJob = jobs.enqueueJob({ chatId: origin.id, userId: user.id, message: "Create an automation", modelId });
  const lease = jobs.claimNextJob({ workerId: "automation-product-initiator" })!;
  assert.equal(lease.id, initiatingJob.id);
  const headers = {
    authorization: "Bearer automation-test-token",
    "x-ai-chat-id": origin.id, "x-ai-chat-user-id": user.id, "x-ai-chat-job-id": lease.id,
    "x-ai-chat-worker-id": lease.leaseOwner!, "x-ai-chat-lease-token": lease.leaseToken!,
  };
  const make = async (targetId?: string, override: Record<string, string> = {}) => agentAutomation(new Request("http://fixture/api/internal/mcp-automation", {
    method: "POST", headers: { ...headers, ...override },
    body: JSON.stringify({ action: "create", name: "Fixture delivery", prompt: "Return the result", modelId,
      ...(targetId === undefined ? {} : { chatId: targetId }),
      schedule: { kind: "once", at: new Date(Date.now() + 60_000).toISOString() },
    }),
  }));
  assert.equal((await make(undefined, { "x-ai-chat-id": target.id })).status, 401);
  assert.notEqual((await make(store.createChat("Foreign", undefined, other.id).id)).status, 200);
  const fromOrigin = await make(" ");
  assert.equal(fromOrigin.status, 200);
  const sourceAutomation = (await fromOrigin.json()).automation;
  assert.equal(sourceAutomation.chatId, origin.id);
  const toExplicit = await make(target.id);
  assert.equal(toExplicit.status, 200);
  const explicitAutomation = (await toExplicit.json()).automation;
  assert.equal(explicitAutomation.chatId, target.id);
  jobs.updateJob(lease.id, { status: "completed" }, { control: true });
  store.appendMessage(origin.id, { role: "assistant", content: "Setup explanation" }, user.id);

  const localModel = t.mock.method(aiSdkAdapter, "runTurn", async (context: Parameters<typeof aiSdkAdapter.runTurn>[0]) => {
    context.onText("Fixed synthetic final answer.");
    return {};
  });
  async function persistedMessages(id: string) {
    const session = auth.createUserSession(user.id);
    const response = await readChat(new Request("http://fixture/api/chats/" + id, {
      headers: { cookie: "ai_chat_auth=" + session.token },
    }), { params: Promise.resolve({ id }) });
    assert.equal(response.status, 200);
    return (await response.json()).chat.messages as { id: string; content: string; role: string }[];
  }
  for (const [created, expectedDestination] of [[sourceAutomation, origin], [explicitAutomation, target]] as const) {
    // Exercise the scheduled queue path and real worker persistence, substituting only the model.
    const queued = automation.queueAutomationRun(created, "scheduled");
    assert.notEqual(queued.run.chatId, expectedDestination.id);
    const job = jobs.claimNextJob({ workerId: "automation-product-worker" })!;
    assert.equal(job.id, queued.job.id);
    await runAlternativeProviderJob(job, store.getChat(job.chatId, user.id)!);
    assert.equal(jobs.getJob(job.id)?.status, "completed", jobs.getJob(job.id)?.error);
    // A later assistant message in the same transcript must not become this run's result.
    store.appendMessage(job.chatId, { role: "user", content: "Another turn" }, user.id);
    store.appendMessage(job.chatId, { role: "assistant", content: "Different answer" }, user.id);
    automation.finalizeAutomationRunForJob(job.id);
    automation.reconcileTerminalAutomationRuns((_id, error) => { throw error; });
    automation.finalizeAutomationRunForJob(job.id);
    store.clearStoreCaches();
    for (let reload = 0; reload < 2; reload++) {
      const messages = await persistedMessages(expectedDestination.id);
      assert.deepEqual(messages.filter(m => m.id === `automation-result-${queued.run.id}`).map(m => m.content), ["Fixed synthetic final answer."]);
      assert.ok(!messages.some(m => m.content === "Different answer"));
    }
  }
  assert.equal(localModel.mock.callCount(), 2);
  assert.deepEqual((await persistedMessages(origin.id)).map(m => m.content), ["Setup explanation", "Fixed synthetic final answer."]);
  assert.deepEqual((await persistedMessages(target.id)).map(m => m.content), ["Fixed synthetic final answer."]);
});

test("result publication rolls back with finalization and recovers once to the queued destination", () => {
  const { createUser } = modules[0];
  const { appendMessage, createChat, getChat } = modules[1];
  const { createAutomation, finalizeAutomationRunForJob, getAutomation, queueAutomationRun, reconcileTerminalAutomationRuns, updateAutomation } = modules[2];
  const { updateJob } = modules[3];
  const db = modules[4].getDatabase();
  const owner = createUser("automation-publish-owner", "test-password").id;
  const source = createChat("Original destination", undefined, owner);
  const replacement = createChat("New destination", undefined, owner);
  const automation = createAutomation({
    ownerId: owner, chatId: source.id, name: "One-off", prompt: "Summarize.",
    schedule: { kind: "once", at: new Date(Date.now() + 60_000).toISOString() },
  });
  const queued = queueAutomationRun(automation);
  updateAutomation(automation.id, owner, { chatId: replacement.id });
  const result = "# Result\n\n" + "long result ".repeat(50).trimEnd();
  appendMessage(queued.run.chatId, { role: "assistant", content: result }, owner);
  updateJob(queued.job.id, { status: "completed" });

  db.exec(`CREATE TEMP TRIGGER block_automation_completion BEFORE UPDATE OF completed_at ON automation_runs
    BEGIN SELECT RAISE(ABORT, 'injected completion failure'); END;`);
  try {
    assert.throws(() => finalizeAutomationRunForJob(queued.job.id), /injected completion failure/);
    assert.equal(getChat(source.id, owner)?.messages.length, 0);
    assert.equal(getAutomation(automation.id, owner)?.runs?.[0]?.status, "running");
  } finally {
    db.exec("DROP TRIGGER block_automation_completion");
  }
  reconcileTerminalAutomationRuns((_id, error) => { throw error; });
  finalizeAutomationRunForJob(queued.job.id);
  reconcileTerminalAutomationRuns((_id, error) => { throw error; });

  assert.deepEqual(getChat(source.id, owner)?.messages.map(({ role, content }) => ({ role, content })), [{ role: "assistant", content: result }]);
  assert.equal(getChat(replacement.id, owner)?.messages.length, 0);
  const completed = getAutomation(automation.id, owner);
  assert.equal(completed?.status, "completed", "a completed one-off remains in the list");
  assert.equal(completed?.runs?.[0]?.status, "completed");
  assert.equal(completed?.runs?.[0]?.resultPreview?.length, 320);
});

test("completed results are not sent to archived, moved, foreign, or unknown destinations", async () => {
  const { createUser } = modules[0];
  const { appendMessage, createChat, getChat, updateChat } = modules[1];
  const { createAutomation, finalizeAutomationRunForJob, getAutomation, queueAutomationRun } = modules[2];
  const { updateJob } = modules[3];
  const db = modules[4].getDatabase();
  const { createProject } = await import("../server/projects/projects");
  const owner = createUser("automation-publish-guard", "test-password").id;
  const other = createUser("automation-publish-other", "test-password").id;
  const project = createProject({ ownerId: owner, name: "Shared destination" });
  db.prepare("INSERT INTO project_members VALUES (?, ?, ?)").run(project.id, other, new Date().toISOString());
  const foreign = createChat("Other member's chat", undefined, other, undefined, { projectId: project.id });
  assert.ok(getChat(foreign.id, owner), "the project owner can normally access the member's chat");
  const base = { ownerId: owner, name: "Guarded", prompt: "Summarize.", schedule: { kind: "interval" as const, everyMinutes: 60 } };
  assert.throws(() => createAutomation({ ...base, chatId: foreign.id, projectId: project.id }), /chat you own/);

  for (const reason of ["archived", "moved", "foreign", "legacy", "cancelled"]) {
    const source = createChat(reason, undefined, owner, undefined, { projectId: project.id });
    const automation = createAutomation({ ...base, chatId: source.id, projectId: project.id });
    const run = queueAutomationRun(automation);
    if (reason === "archived") updateChat(source.id, { archived: true }, owner);
    if (reason === "moved") updateChat(source.id, { projectId: null }, owner);
    if (reason === "foreign" || reason === "legacy") {
      db.prepare("UPDATE automation_runs SET context_chat_id = ? WHERE id = ?").run(reason === "foreign" ? foreign.id : null, run.run.id);
    }
    appendMessage(run.run.chatId, { role: "assistant", content: "Isolated result" }, owner);
    updateJob(run.job.id, { status: reason === "cancelled" ? "cancelled" : "completed" });
    finalizeAutomationRunForJob(run.job.id);
    assert.equal(getChat(source.id, owner)?.messages.length, 0, reason);
    assert.equal(getAutomation(automation.id, owner)?.runs?.[0]?.status, reason === "cancelled" ? "cancelled" : "completed");
  }
  assert.equal(getChat(foreign.id, other)?.messages.length, 0);
});

test("opted-in one-off deletion and publishing commit together and retry once", () => {
  const { createUser } = modules[0];
  const { appendMessage, createChat, getChat } = modules[1];
  const { createAutomation, finalizeAutomationRunForJob, getAutomation, queueAutomationRun, reconcileTerminalAutomationRuns } = modules[2];
  const { getJob, updateJob } = modules[3];
  const db = modules[4].getDatabase();
  const owner = createUser("automation-remove-owner", "test-password").id;
  const source = createChat("Keep result", undefined, owner);
  const automation = createAutomation({
    ownerId: owner, chatId: source.id, name: "Remove only after result", prompt: "Report.",
    schedule: { kind: "once", at: new Date(Date.now() + 60_000).toISOString() }, deleteAfterCompletion: true,
  });
  const queued = queueAutomationRun(automation);
  appendMessage(queued.run.chatId, { role: "assistant", content: "Saved completion" }, owner);
  updateJob(queued.job.id, { status: "completed" });
  db.exec(`CREATE TEMP TRIGGER block_automation_delete BEFORE DELETE ON automations BEGIN
    SELECT CASE WHEN NOT EXISTS (
      SELECT 1 FROM chats, json_each(chats.data, '$.messages')
      WHERE chats.id = OLD.chat_id AND json_extract(json_each.value, '$.content') = 'Saved completion'
    ) THEN RAISE(ABORT, 'delete attempted before result') END;
    SELECT RAISE(ABORT, 'injected delete failure');
  END;`);
  try {
    assert.throws(() => finalizeAutomationRunForJob(queued.job.id), /injected delete failure/);
    assert.equal(getChat(source.id, owner)?.messages.length, 0);
    assert.equal(getAutomation(automation.id, owner)?.runs?.[0]?.status, "running");
  } finally {
    db.exec("DROP TRIGGER block_automation_delete");
  }
  reconcileTerminalAutomationRuns((_id, error) => { throw error; });
  finalizeAutomationRunForJob(queued.job.id);
  assert.equal(getAutomation(automation.id, owner), null);
  assert.equal(getJob(queued.job.id)?.status, "completed");
  assert.deepEqual(getChat(source.id, owner)?.messages.map((message) => message.content), ["Saved completion"]);
});

test("auto-delete retains failed, undeliverable, retargeted, rescheduled and opted-out runs", () => {
  const { createUser } = modules[0];
  const { appendMessage, createChat, getChat, updateChat } = modules[1];
  const { createAutomation, finalizeAutomationRunForJob, getAutomation, queueAutomationRun, updateAutomation } = modules[2];
  const { updateJob } = modules[3];
  const owner = createUser("automation-remove-guards", "test-password").id;
  const at = new Date(Date.now() + 60_000).toISOString();
  for (const reason of ["failed", "archived", "retargeted", "rescheduled", "opted-out", "late-opt-in"]) {
    const source = createChat(reason, undefined, owner);
    const automation = createAutomation({
      ownerId: owner, chatId: source.id, name: reason, prompt: "Report.",
      schedule: { kind: "once", at }, deleteAfterCompletion: reason !== "late-opt-in",
    });
    const queued = queueAutomationRun(automation);
    if (reason === "archived") updateChat(source.id, { archived: true }, owner);
    if (reason === "retargeted") updateAutomation(automation.id, owner, { chatId: createChat("New chat", undefined, owner).id });
    if (reason === "rescheduled") updateAutomation(automation.id, owner, { schedule: { kind: "once", at: new Date(Date.now() + 120_000).toISOString() } });
    if (reason === "opted-out" || reason === "late-opt-in") updateAutomation(automation.id, owner, { deleteAfterCompletion: reason === "late-opt-in" });
    appendMessage(queued.run.chatId, { role: "assistant", content: "Final reply" }, owner);
    updateJob(queued.job.id, { status: reason === "failed" ? "error" : "completed" });
    finalizeAutomationRunForJob(queued.job.id);
    assert.ok(getAutomation(automation.id, owner), reason);
    assert.equal(getChat(source.id, owner)?.messages.length, reason === "failed" || reason === "archived" ? 0 : 1, reason);
  }
});

test("agent auto-delete requires an assistant message linked to that job", async () => {
  const { createUser } = modules[0];
  const { appendMessage, getChat } = modules[1];
  const { createAutomation, finalizeAutomationRunForJob, getAutomation, queueAutomationRun } = modules[2];
  const { appendRunEvent, updateJob } = modules[3];
  const { createProject } = await import("../server/projects/projects");
  const { createProjectAgent } = await import("../server/projects/project-team");
  const owner = createUser("automation-agent-remove", "test-password").id;
  const project = createProject({ ownerId: owner, name: "Team", mode: "agents" });
  const agent = createProjectAgent({ ownerId: owner, projectId: project.id, name: "Reporter", role: "Reports" });
  appendMessage(agent.chatId, { role: "assistant", content: "Old reply" }, owner);
  for (const linked of [false, true]) {
    const automation = createAutomation({
      ownerId: owner, chatId: agent.chatId, projectId: project.id, name: "Agent report", prompt: "Report.",
      schedule: { kind: "once", at: new Date(Date.now() + 60_000).toISOString() }, deleteAfterCompletion: true,
    });
    const queued = queueAutomationRun(automation);
    if (linked) {
      const messageId = randomUUID();
      appendRunEvent(queued.job.id, agent.chatId, owner, "assistantId", { messageId });
      appendMessage(agent.chatId, { id: messageId, role: "assistant", content: "New reply" }, owner);
    }
    updateJob(queued.job.id, { status: "completed" });
    finalizeAutomationRunForJob(queued.job.id);
    assert.equal(getAutomation(automation.id, owner) === null, linked);
  }
  assert.deepEqual(getChat(agent.chatId, owner)?.messages.filter((m) => m.role === "assistant").map((m) => m.content), ["Old reply", "New reply"]);
});

test("automation model params persist and are copied onto isolated runs", () => {
  const { createUser } = modules[0];
  const { createChat, getChat } = modules[1];
  const { createAutomation, queueAutomationRun, updateAutomation } = modules[2];
  const { getJob } = modules[3];

  const user = createUser("automation-params-owner", "test-password");
  const contextChat = createChat("Params context", undefined, user.id);
  const automation = createAutomation({
    ownerId: user.id,
    chatId: contextChat.id,
    name: "Reasoning run",
    prompt: "Think carefully.",
    modelId: "gpt-5",
    modelParams: [
      { id: "effort", value: "high" },
      { id: "fast", value: "true" },
    ],
    schedule: { kind: "interval", everyMinutes: 60 },
    timezone: "UTC",
  });

  assert.deepEqual(automation.modelParams, [
    { id: "effort", value: "high" },
    { id: "fast", value: "true" },
  ]);
  assert.deepEqual(
    automation.graph.nodes.find((node) => node.kind === "agent")?.config?.modelParams,
    automation.modelParams,
  );

  const queued = queueAutomationRun(automation, "manual");
  const job = getJob(queued.job.id);
  assert.deepEqual(job?.modelParams, automation.modelParams);
  const runChat = getChat(queued.run.chatId, user.id);
  assert.equal(runChat?.modelId, "gpt-5");
  assert.deepEqual(runChat?.modelParams, automation.modelParams);

  const updated = updateAutomation(automation.id, user.id, {
    modelParams: [{ id: "effort", value: "low" }, { id: "fast", value: "false" }],
  });
  assert.deepEqual(updated?.modelParams, [
    { id: "effort", value: "low" },
    { id: "fast", value: "false" },
  ]);
});

test("automation extended model params persist and are copied onto isolated runs", () => {
  const { createUser } = modules[0];
  const { createChat, getChat } = modules[1];
  const { createAutomation, queueAutomationRun, updateAutomation } = modules[2];
  const { getJob } = modules[3];

  const user = createUser("automation-extended-params-owner", "test-password");
  const contextChat = createChat("Extended params context", undefined, user.id);
  const automation = createAutomation({
    ownerId: user.id,
    chatId: contextChat.id,
    name: "Extended reasoning run",
    prompt: "Delegate carefully.",
    modelId: "gpt-5",
    extendedModelId: "gpt-5.4",
    modelParams: [{ id: "effort", value: "medium" }],
    extendedModelParams: [
      { id: "effort", value: "high" },
      { id: "fast", value: "true" },
    ],
    schedule: { kind: "interval", everyMinutes: 60 },
    timezone: "UTC",
  });

  assert.deepEqual(automation.extendedModelParams, [
    { id: "effort", value: "high" },
    { id: "fast", value: "true" },
  ]);
  assert.deepEqual(
    automation.graph.nodes.find((node) => node.kind === "agent")?.config?.extendedModelParams,
    automation.extendedModelParams,
  );

  const queued = queueAutomationRun(automation, "manual");
  const job = getJob(queued.job.id);
  assert.equal(job?.extendedModelId, "gpt-5.4");
  assert.deepEqual(job?.extendedModelParams, automation.extendedModelParams);
  const runChat = getChat(queued.run.chatId, user.id);
  assert.equal(runChat?.modelId, "gpt-5");
  assert.deepEqual(runChat?.modelParams, automation.modelParams);

  const updated = updateAutomation(automation.id, user.id, {
    extendedModelParams: [{ id: "effort", value: "low" }, { id: "fast", value: "false" }],
  });
  assert.deepEqual(updated?.extendedModelParams, [
    { id: "effort", value: "low" },
    { id: "fast", value: "false" },
  ]);

  const cleared = updateAutomation(automation.id, user.id, { extendedModelId: "" });
  assert.equal(cleared?.extendedModelId, undefined);
  assert.equal(cleared?.extendedModelParams, undefined);
});

test("destinations enforce ownership, project scope and mandatory active project agents before creating chats", async () => {
  const { createUser } = modules[0];
  const { createChat, getChat, listChatsForUser } = modules[1];
  const { createAutomation, updateAutomation } = modules[2];
  const { createProject } = await import("../server/projects/projects");
  const { createProjectAgent, archiveProjectAgent } = await import("../server/projects/project-team");
  const owner = createUser("automation-target-owner", "test-password").id;
  const other = createUser("automation-target-other", "test-password").id;
  const regular = createProject({ ownerId: owner, name: "Regular" });
  const team = createProject({ ownerId: owner, name: "Team", mode: "agents" });
  const agent = createProjectAgent({ projectId: team.id, ownerId: owner, name: "Coordinator", role: "Plans work" });
  const regularChat = createChat("Project context", undefined, owner, undefined, { projectId: regular.id });
  const looseChat = createChat("General context", undefined, owner);
  const foreignChat = createChat("Other account", undefined, other);
  const incognito = createChat("Private", undefined, owner, undefined, { incognito: true });
  const base = { ownerId: owner, name: "Scoped automation", prompt: "Summarize progress", schedule: { kind: "interval" as const, everyMinutes: 60 } };
  const before = listChatsForUser(owner).length;
  assert.throws(() => createAutomation({ ...base, projectId: team.id }), /Select an active agent/);
  assert.throws(() => createAutomation({ ...base, projectId: regular.id, chatId: looseChat.id }), /belong/);
  assert.throws(() => createAutomation({ ...base, projectId: null, chatId: regularChat.id }), /belong/);
  assert.throws(() => createAutomation({ ...base, chatId: foreignChat.id }), /available/);
  assert.throws(() => createAutomation({ ...base, chatId: incognito.id }), /available/);
  assert.throws(() => createAutomation({ ...base, projectId: "missing-project" }), /not found/);
  assert.equal(listChatsForUser(owner).length, before, "invalid destinations must not create orphan chats");
  const fresh = createAutomation({ ...base, projectId: regular.id });
  assert.equal(getChat(fresh.chatId, owner)?.projectId, regular.id);
  const existing = createAutomation({ ...base, projectId: regular.id, chatId: regularChat.id });
  assert.equal(existing.chatId, regularChat.id);
  const inferred = createAutomation({ ...base, chatId: agent.chatId });
  assert.equal(inferred.projectId, team.id, "MCP context-chat calls infer their project");
  assert.throws(() => updateAutomation(existing.id, owner, { projectId: team.id, chatId: "" }), /Select an active agent/);
  const moved = updateAutomation(existing.id, owner, { projectId: team.id, chatId: agent.chatId });
  assert.equal(moved?.chatId, agent.chatId);
  const newContext = updateAutomation(fresh.id, owner, { chatId: "", projectId: null });
  assert.notEqual(newContext?.chatId, fresh.chatId);
  assert.equal(newContext?.projectId, undefined);
  archiveProjectAgent(team.id, agent.id, owner);
  assert.throws(() => createAutomation({ ...base, projectId: team.id, chatId: agent.chatId }), /available|active agent/);
});

test("project automation runs retain context and team identity, reject busy agents atomically, and preserve the agent on deletion", async () => {
  const { createUser } = modules[0];
  const { appendMessage, createChat, getChat, updateChat } = modules[1];
  const { createAutomation, deleteAutomation, queueAutomationRun, finalizeAutomationRunForJob } = modules[2];
  const { enqueueJob, updateJob } = modules[3];
  const { getDatabase } = modules[4];
  const { createProject } = await import("../server/projects/projects");
  const { createProjectAgent, getProjectAgent, projectTeamContextBlock } = await import("../server/projects/project-team");
  const owner = createUser("automation-team-run-owner", "test-password").id;
  const regular = createProject({ ownerId: owner, name: "Regular", instructions: "Preserve project decisions" });
  const team = createProject({ ownerId: owner, name: "Team", mode: "agents" });
  const agent = createProjectAgent({ projectId: team.id, ownerId: owner, name: "Researcher", role: "Research", systemPrompt: "Cite sources" });
  const chat = createChat("Regular context", undefined, owner, undefined, { projectId: regular.id });
  const base = { ownerId: owner, name: "Project run", prompt: "Summarize progress", schedule: { kind: "interval" as const, everyMinutes: 60 } };
  const ordinary = createAutomation({ ...base, projectId: regular.id, chatId: chat.id });
  const isolated = queueAutomationRun(ordinary);
  assert.notEqual(isolated.run.chatId, chat.id);
  assert.equal(getChat(isolated.run.chatId, owner)?.projectId, regular.id);
  appendMessage(isolated.run.chatId, { role: "assistant", content: "Project result" }, owner);
  updateJob(isolated.job.id, { status: "completed" });
  finalizeAutomationRunForJob(isolated.job.id);
  assert.deepEqual(getChat(chat.id, owner)?.messages.map((message) => message.content), ["Project result"]);
  updateChat(agent.chatId, { runtimeMode: "approval-required" }, owner);
  const automation = createAutomation({ ...base, projectId: team.id, chatId: agent.chatId });
  const busy = enqueueJob({ chatId: agent.chatId, userId: owner, message: "Other work" });
  const before = getChat(agent.chatId, owner)?.messages.length;
  assert.throws(() => queueAutomationRun(automation), /already has an active run/);
  assert.equal(getChat(agent.chatId, owner)?.messages.length, before, "busy rejection must not append a prompt");
  assert.equal((getDatabase().prepare("SELECT count(*) AS n FROM automation_runs WHERE automation_id = ?").get(automation.id) as { n: number }).n, 0);
  updateJob(busy.id, { status: "completed" });
  const run = queueAutomationRun(automation);
  assert.equal(run.run.chatId, agent.chatId);
  assert.equal(run.job.projectTeamId, team.id);
  assert.equal(getChat(agent.chatId, owner)?.runtimeMode, "approval-required");
  assert.match(projectTeamContextBlock(run.job.chatId, owner), /Researcher/);
  assert.match(projectTeamContextBlock(run.job.chatId, owner), /Cite sources/);
  assert.equal(getChat(agent.chatId, owner)?.automationId, undefined, "agent chat is not a disposable automation transcript");
  appendMessage(agent.chatId, { role: "assistant", content: "Team result" }, owner);
  updateJob(run.job.id, { status: "completed" });
  finalizeAutomationRunForJob(run.job.id);
  finalizeAutomationRunForJob(run.job.id);
  assert.deepEqual(getChat(agent.chatId, owner)?.messages.filter((message) => message.role === "assistant").map((message) => message.content), ["Team result"]);
  assert.equal(deleteAutomation(automation.id, owner), true);
  assert.ok(getChat(agent.chatId, owner));
  assert.ok(getProjectAgent(team.id, agent.id, owner));
});

test("destination API lists only owned chats in the chosen scope and active agents without transcripts", async () => {
  const auth = modules[0];
  const { createChat } = modules[1];
  const { createProject } = await import("../server/projects/projects");
  const { createProjectAgent, archiveProjectAgent } = await import("../server/projects/project-team");
  const { GET } = await import("../app/api/automations/targets/route");
  const owner = auth.createUser("automation-target-api", "test-password").id;
  const other = auth.createUser("automation-target-api-other", "test-password").id;
  const token = auth.authenticateUser("automation-target-api", "test-password")!.token;
  const cookie = `ai_chat_auth=${token}`;
  const project = createProject({ ownerId: owner, name: "Normal" });
  const foreign = createProject({ ownerId: other, name: "Foreign" });
  const team = createProject({ ownerId: owner, name: "Team", mode: "agents" });
  const loose = createChat("General", undefined, owner);
  const scoped = createChat("Scoped", undefined, owner, undefined, { projectId: project.id });
  modules[4].getDatabase().prepare("INSERT INTO project_members VALUES (?, ?, ?)").run(project.id, other, new Date().toISOString());
  createChat("Same project, other owner", undefined, other, undefined, { projectId: project.id });
  createChat("Foreign chat", undefined, other);
  createChat("Incognito", undefined, owner, undefined, { incognito: true });
  const agent = createProjectAgent({ ownerId: owner, projectId: team.id, name: "Writer", role: "Writes" });
  const archived = createProjectAgent({ ownerId: owner, projectId: team.id, name: "Retired", role: "Old" });
  archiveProjectAgent(team.id, archived.id, owner);
  async function list(id = "") { return GET(new Request(`http://test/api/automations/targets?projectId=${id}`, { headers: { cookie } })); }
  assert.equal((await GET(new Request("http://test/api/automations/targets"))).status, 401);
  assert.deepEqual(await (await list()).json(), { agents: [], chats: [{ id: loose.id, title: "General" }] });
  assert.deepEqual(await (await list(project.id)).json(), { agents: [], chats: [{ id: scoped.id, title: "Scoped" }] });
  assert.deepEqual(await (await list(team.id)).json(), { chats: [], agents: [{ id: agent.id, chatId: agent.chatId, name: "Writer", role: "Writes" }] });
  assert.equal((await list(foreign.id)).status, 404);
});

test("public create and edit APIs enforce the same destination rules and honor a new-chat selection", async () => {
  const auth = modules[0];
  const { createChat, getChat } = modules[1];
  const { createProject } = await import("../server/projects/projects");
  const { createProjectAgent } = await import("../server/projects/project-team");
  const { POST } = await import("../app/api/automations/route");
  const { PATCH } = await import("../app/api/automations/[id]/route");
  const owner = auth.createUser("automation-create-api", "test-password").id;
  const token = auth.authenticateUser("automation-create-api", "test-password")!.token;
  const headers = { cookie: `ai_chat_auth=${token}`, "content-type": "application/json" };
  const project = createProject({ ownerId: owner, name: "Project" });
  const team = createProject({ ownerId: owner, name: "Team", mode: "agents" });
  const agent = createProjectAgent({ ownerId: owner, projectId: team.id, name: "Planner", role: "Plans" });
  const chat = createChat("Context", undefined, owner, undefined, { projectId: project.id });
  const body = { name: "API automation", prompt: "Summarize", schedule: { kind: "interval", everyMinutes: 60 } };
  function request(method: string, value: unknown) { return new Request("http://test/api/automations", { method, headers, body: JSON.stringify(value) }); }
  assert.equal((await POST(request("POST", { ...body, projectId: team.id, chatId: "" }))).status, 400);
  assert.equal((await POST(request("POST", { ...body, deleteAfterCompletion: true }))).status, 400);
  const once = { ...body, schedule: { kind: "once", at: new Date(Date.now() + 60_000).toISOString() } };
  assert.equal((await POST(request("POST", { ...once, deleteAfterCompletion: "true" }))).status, 400);
  const enabled = await POST(request("POST", { ...once, deleteAfterCompletion: true }));
  assert.equal(enabled.status, 201);
  const { automation: oneOff } = await enabled.json();
  assert.equal(oneOff.deleteAfterCompletion, true);
  const oneOffParams = { params: Promise.resolve({ id: oneOff.id }) };
  const recurring = await PATCH(request("PATCH", { schedule: body.schedule }), oneOffParams);
  assert.equal(recurring.status, 200);
  assert.equal((await recurring.json()).automation.deleteAfterCompletion, false);
  const response = await POST(request("POST", { ...body, projectId: project.id, chatId: chat.id }));
  assert.equal(response.status, 201);
  const { automation } = await response.json();
  assert.equal(automation.chatId, chat.id);
  const params = { params: Promise.resolve({ id: automation.id }) };
  const rejected = await PATCH(request("PATCH", { projectId: team.id, chatId: chat.id }), params);
  assert.equal(rejected.status, 400);
  const moved = await PATCH(request("PATCH", { projectId: team.id, chatId: agent.chatId }), params);
  assert.equal(moved.status, 200);
  assert.equal((await moved.json()).automation.chatId, agent.chatId);
  const fresh = await PATCH(request("PATCH", { projectId: null, chatId: "" }), params);
  assert.equal(fresh.status, 200);
  const newChat = (await fresh.json()).automation.chatId;
  assert.notEqual(newChat, agent.chatId);
  assert.equal(getChat(newChat, owner)?.projectId, undefined);
});

test("legacy project automations with unassigned context chats keep running with project instructions", async () => {
  const owner = modules[0].createUser("automation-legacy-project", "test-password").id;
  const { createAutomation, getAutomation, queueAutomationRun } = modules[2];
  const { createProject } = await import("../server/projects/projects");
  const project = createProject({ ownerId: owner, name: "Legacy project" });
  const automation = createAutomation({ ownerId: owner, name: "Old task", prompt: "Summarize", schedule: { kind: "interval", everyMinutes: 60 } });
  modules[4].getDatabase().prepare("UPDATE automations SET project_id = ? WHERE id = ?").run(project.id, automation.id);
  const legacy = getAutomation(automation.id, owner)!;
  const run = queueAutomationRun(legacy);
  assert.equal(modules[1].getChat(run.run.chatId, owner)?.projectId, project.id);
  assert.equal(modules[1].getChat(automation.chatId, owner)?.projectId, undefined);
});

test("the sidebar preserves a readable list and usable form at desktop widths", () => {
  for (const width of [660, 800, 1040, 1200, 1800]) {
    const bounds = automationSidebarBounds(width);
    for (const requested of [100, 360, 480, 700, 5000]) {
      const actual = clampAutomationSidebarWidth(requested, width);
      assert.ok(actual >= 360 && actual <= 960);
      assert.ok(width - actual >= 240, "resizing must not cover the automation list");
      assert.ok(actual >= bounds.min && actual <= bounds.max);
    }
  }
});

test("a preferred width survives temporary constraints without overflowing", () => {
  const preferred = 700;
  assert.equal(clampAutomationSidebarWidth(preferred, 800), 560);
  assert.equal(clampAutomationSidebarWidth(preferred, 1200), preferred);
  for (const width of [0, 100, 300, 500]) {
    const actual = clampAutomationSidebarWidth(preferred, width);
    assert.ok(actual >= 0 && actual <= width);
    assert.ok(width - actual >= Math.floor(Math.min(240, width * 0.4)));
  }
});

test("non-finite sizes use the default and out-of-range gestures clamp to the nearest edge", () => {
  for (const size of [NaN, Infinity]) {
    assert.equal(clampAutomationSidebarWidth(size, 1040), 480);
    assert.equal(clampAutomationSidebarWidth(size, 660), 420);
  }
  assert.equal(clampAutomationSidebarWidth(-300, 1040), 360);
  assert.equal(clampAutomationSidebarWidth(0, 1040), 360);
  assert.equal(clampAutomationSidebarWidth(480, NaN), 0);
  assert.equal(clampAutomationSidebarWidth(480, -100), 0);
});

test("dragging a right sidebar left widens it and its bounds apply in both directions", () => {
  const startWidth = 480, startX = 800;
  assert.equal(clampAutomationSidebarWidth(startWidth + startX - 700, 1200), 580);
  assert.equal(clampAutomationSidebarWidth(startWidth + startX - 900, 1200), 380);
  assert.equal(clampAutomationSidebarWidth(startWidth + startX - 2000, 1200), 360);
  assert.equal(clampAutomationSidebarWidth(startWidth + startX, 1200), 960);
});

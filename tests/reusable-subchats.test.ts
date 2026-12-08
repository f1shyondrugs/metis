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
  NODE_ENV: "test", AI_CHAT_SERVER_SOURCE_DIR:path.resolve(import.meta.dirname,".."), CHAT_DATA_DIR: root, CHAT_DB_PATH: path.join(root, "db.sqlite"),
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
  const providers = await import("../server/providers/provider-connections");
  (await import("../server/providers/model-access")).ensureAllModelAccess(owner);
  const connection = providers.upsertProviderConnection(owner, {
    providerKey: "ollama", slug: "fixture", label: "Fixture", authType: "local", baseUrl: "http://127.0.0.1:1",
  });
  const foreignConnection = providers.upsertProviderConnection(outsider, {
    providerKey: "ollama", slug: "fixture", label: "Fixture", authType: "local", baseUrl: "http://127.0.0.1:1",
  });
  assert.ok(connection && foreignConnection);
  for (const id of [connection.id, foreignConnection.id]) {
    providers.saveProviderModels(id, [{ id: "fixture-chat-model", displayName: "Fixture model",parameters:[{id:"effort",displayName:"Effort",values:[{value:"low"},{value:"high"}]}] },{id:"fixture-other",displayName:"Other fixture"}]);
  }
  const modelId = `ollama:${connection.id}:fixture-chat-model`;
  chats.saveGlobalModelSettings({ ...chats.getGlobalModelSettings(owner), subagentModelEnabled: true, subagentModelId: "gpt-6.1-sol" }, owner);
  const parent = chats.createChat("Parent", undefined, owner, { id: modelId });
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
  for (const invalidModel of ["gpt-6.1-sol", `ollama:${foreignConnection.id}:fixture-chat-model`, `ollama:${connection.id}:invented`]) {
    const rejected = await request(prior, { title: "Catalog", prompt: "Initial assignment", modelId: invalidModel, wait: false });
    assert.equal(rejected.status, 400);
    assert.match((await rejected.json()).error, /model is unavailable/);
    assert.equal(jobs.listChildJobs(prior.jobId, owner).length, 0);
  }
  for (const options of [{effort:"bogus"}, {runtimeMode:"full-access"}, ["not an object"]]) {
    assert.equal((await request(prior,{prompt:"Initial assignment",title:"Invalid",modelOptions:options,wait:false})).status,400);
  }
  assert.equal(jobs.listChildJobs(prior.jobId,owner).length,0);
  const created = data(await call("delegate_subagent", { title: "Catalog", prompt: "Initial assignment", modelOptions:{effort:"high",temperature:0.25}, wait: false }, prior));
  assert.equal(created.model, modelId, "A stale preferred Cursor model must not override the connected parent model");
  const child = created.chatId;
  assert.deepEqual(jobs.getJob(created.jobId)?.modelParams,chats.getChatMetadata(child,owner)?.modelParams);
  assert.ok(jobs.getJob(created.jobId)?.modelParams?.some(p=>p.id==="effort" && p.value==="high"));
  assert.ok(jobs.getJob(created.jobId)?.modelParams?.some(p=>p.value==='{"temperature":0.25}'));
  assert.equal((await request(prior,{action:"configure",chatId:child,modelOptions:{}})).status,409);
  assert.equal(chats.getChatMetadata(child, owner)?.runtimeMode, "approval-required");
  assert.equal(chats.listChatsForUser(owner, { sidebar: true }).find(chat => chat.id === child)?.parentChatId, parent.id);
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

  for (const chatId of [foreign.id,unrelated.id]) assert.equal((await request(later,{action:"configure",chatId,modelOptions:{}})).status,404);
  const otherModel=`ollama:${connection.id}:fixture-other`;
  assert.equal((await request(later,{action:"configure",chatId:child,modelId:`ollama:${foreignConnection.id}:fixture-other`})).status,400);
  const chains=await import("../server/providers/model-chains");
  const chain=chains.saveModelChain(owner,{name:"Locked child",steps:[{modelId},{modelId:otherModel}]});
  chains.setChatModelChain(owner,child,chain.id);
  assert.equal((await request(later,{action:"configure",chatId:child,modelOptions:{}})).status,409);
  assert.equal((await request(later,{action:"send",chatId:child,prompt:"Locked",requestId:"lock",modelOptions:{},wait:false})).status,409);
  chains.setChatModelChain(owner,child,null);
  const projects=await import("../server/projects/projects");
  const lockedProject=projects.createProject({ownerId:owner,name:"Locked",mode:"agents",defaultModelEnabled:true,defaultModelId:modelId,defaultModelParams:[{id:"effort",value:"low"}]});
  chats.updateChat(parent.id,{projectId:lockedProject.id},owner);
  assert.equal((await request(later,{action:"configure",chatId:child,modelOptions:{effort:"high"}})).status,409);
  chats.updateChat(parent.id,{projectId:null},owner);
  const configured=data(await call("subchat_configure",{chatId:child,modelId:otherModel,modelOptions:{}},later));
  assert.equal(configured.model,otherModel);
  assert.deepEqual(chats.getChatMetadata(child,owner)?.modelParams,[]);
  assert.equal(jobs.listChildJobs(later.jobId,owner).length,0);
  const payload = { chatId: child, prompt: "New question for the same catalog", requestId: "follow-up-one", modelId, modelOptions:{effort:"low"}, wait: false };
  chats.updateChat(child, { runtimeMode: "full-access" }, owner);
  assert.equal((await request(later, { action: "send", ...payload })).status, 403);
  chats.updateChat(child, { runtimeMode: "approval-required" }, owner);
  providers.updateProviderConnection(connection.id, owner, { enabled: false });
  const disconnected = await request(later, { action: "send", ...payload,modelId:undefined });
  assert.equal(disconnected.status, 409);
  assert.match((await disconnected.json()).error, /model is no longer available/);
  assert.equal(jobs.listChildJobs(later.jobId, owner).length, 0);
  providers.updateProviderConnection(connection.id, owner, { enabled: true });
  const followup = data(await call("subchat_send", payload, later));
  assert.equal(followup.chatId, child);
  assert.deepEqual(jobs.getJob(followup.jobId)?.modelParams,[{id:"effort",value:"low"}]);
  assert.deepEqual(chats.getChatMetadata(child,owner)?.modelParams,jobs.getJob(followup.jobId)?.modelParams);
  assert.equal((await request(later,{...payload,action:"send",modelOptions:{effort:"high"}})).status,409);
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
  assert.equal(Boolean(chats.getChatMetadata(child, owner)?.archived), false);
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

test("inline user messages keep the archived Sub-chat openable, queue behind a run, and notify both agents", async () => {
  const [chats, jobs, auth, route, delivery] = await Promise.all([
    import("../server/db/db-store"), import("../server/db/db-jobs"), import("../server/auth/auth"),
    import("../app/api/chats/[id]/subchat-message/route"), import("../server/chats/subchat-user-messages"),
  ]);
  const owner = auth.createUser("inline-subchat-owner", "synthetic-password");
  const other = auth.createUser("inline-subchat-other", "synthetic-password");
  const cookie = (user: typeof owner) => "ai_chat_auth=" + auth.authenticateUser(user.username, "synthetic-password")!.token;
  const parent = chats.createChat("Parent", undefined, owner.id);
  const decoy = chats.createChat("Decoy parent", undefined, owner.id);
  const child = chats.createChat("Review", undefined, owner.id);
  chats.updateChat(child.id, { archived: true }, owner.id);
  const delegation = jobs.enqueueJob({
    chatId: child.id, userId: owner.id, parentChatId: parent.id, parentJobId: "test-parent",
    subagentDedupeId: "test-child", message: "Initial assignment",
  });
  const request = (message: string, requestId: string, options: { parentId?: string; origin?: string; user?: typeof owner; id?: string } = {}) => {
    const id = options.id || child.id;
    return route.POST(new Request("http://fixture/api/chats/" + id + "/subchat-message", {
      method: "POST", headers: { cookie: cookie(options.user || owner), origin: options.origin || "http://fixture" },
      body: JSON.stringify({ parentChatId: options.parentId || parent.id, message, requestId }),
    }), { params: Promise.resolve({ id }) });
  };
  assert.equal((await request("Message", "bad-origin", { origin: "https://unrelated.example" })).status, 403);
  assert.equal((await request("Message", "bad-owner", { user: other })).status, 404);
  assert.equal((await request("Message", "bad-parent", { parentId: decoy.id })).status, 404);
  assert.equal((await request("Message", "unrelated", { id: decoy.id })).status, 404);
  assert.equal((await request(" ", "empty")).status, 400);

  const first = await request("Please check the update", "queued-1");
  assert.equal(first.status, 202);
  const { messageId } = await first.json();
  assert.equal((await (await request("Please check the update", "queued-1")).json()).delivery, "queued");
  assert.equal((await request("Different text", "queued-1")).status, 409);
  assert.equal(chats.getChatMetadata(child.id, owner.id)?.queuedMessages?.length, 1);
  assert.equal(jobs.getJob(delegation.id)?.status, "queued");
  assert.equal(jobs.getJobForMessageId(child.id, messageId), null);
  const hint = delivery.subchatMessagePrompt({ chatId: parent.id, userId: owner.id }, parent);
  assert.match(hint, /New message in chat "Review"/);
  assert(!hint.includes("Please check the update"));
  const { searchReusableSubchats } = await import("../server/chats/reusable-subchats");
  const parentRun = jobs.enqueueJob({ chatId: parent.id, userId: owner.id, message: "Parent turn" });
  const result = searchReusableSubchats({ chat: parent, ownerId: owner.id, job: parentRun }, { query: "", chatId: child.id, offset: 0 });
  assert.equal(result.recentUserMessages?.[0]?.chatId, child.id);
  assert.equal(delivery.subchatMessagePrompt({ chatId: decoy.id, userId: owner.id }, decoy), "");
  assert.equal(delivery.subchatMessagePrompt({ chatId: parent.id, userId: other.id }, parent), "");
  assert.equal(delivery.subchatMessagePrompt({ chatId: parent.id, userId: owner.id, incognito: true }, parent), "");
  assert.deepEqual(chats.getChat(parent.id, owner.id)?.messages, []);

  jobs.updateJob(delegation.id, { status: "completed" }, { control: true });
  const next = jobs.drainNextQueuedMessage(child.id, owner.id)!;
  assert.equal(next.chatId, child.id);
  assert.equal(next.message, "Please check the update");
  assert.match(delivery.subchatMessagePrompt(next, child), /current user turn was sent directly/);
  assert.equal(chats.getChatMetadata(child.id, owner.id)?.archived, true);
  assert.equal((await (await request("Please check the update", "queued-1")).json()).delivery, "sent");
  assert.equal(chats.getChat(child.id, owner.id)?.messages.filter(m => m.id === messageId).length, 1);

  jobs.updateJob(next.id, { status: "completed" }, { control: true });
  const immediate = await request("Second follow-up", "idle-2");
  assert.equal(immediate.status, 202);
  assert.equal((await immediate.json()).delivery, "sent");

  chats.updateChat(decoy.id, { archived: true, queuedMessages: [{ id: "ordinary", text: "Do not wake the archive" }] }, owner.id);
  assert.equal(jobs.drainNextQueuedMessage(decoy.id, owner.id), null);
  assert.equal(chats.getChatMetadata(decoy.id, owner.id)?.queuedMessages?.length, 1);
});

test("normal chat listing, settings, submit and queue work for a nested Sub-chat", async () => {
  const [chats, jobs, auth, db, index, details, submit, delivery, hierarchy] = await Promise.all([
    import("../server/db/db-store"), import("../server/db/db-jobs"), import("../server/auth/auth"),
    import("../server/db/sqlite"), import("../app/api/chats/route"), import("../app/api/chats/[id]/route"),
    import("../server/chats/chat-submit"), import("../server/chats/subchat-user-messages"),
    import("../features/chat/session/sidebar-chat-hierarchy"),
  ]);
  const owner = auth.createUser("standard-subchat-owner", "synthetic-password");
  const other = auth.createUser("standard-subchat-other", "synthetic-password");
  const headers = (actor: typeof owner) => ({
    cookie: "ai_chat_auth=" + auth.authenticateUser(actor.username, "synthetic-password")!.token,
    "Content-Type": "application/json",
  });
  const parent = chats.createChat("Parent", undefined, owner.id);
  const decoy = chats.createChat("Decoy", undefined, other.id);
  const child = chats.createChat("Original child", undefined, owner.id);
  const delegated = jobs.enqueueJob({
    chatId: child.id, userId: owner.id, parentChatId: parent.id, parentJobId: "test-parent",
    subagentDedupeId: "test-child", message: "Initial assignment",
  });
  jobs.updateJob(delegated.id, { status: "completed" }, { control: true });
  db.getDatabase().prepare("UPDATE chat_list SET last_message_sent = ? WHERE id = ?").run("2026-01-01T00:00:00.000Z", parent.id);
  const sidebar = await index.GET(new Request("http://fixture/api/chats?sidebar=true&limit=1", { headers: headers(owner) }));
  const result = await sidebar.json();
  assert.equal(sidebar.status, 200);
  assert.equal(result.nextCursor, null, "children do not consume the root quota");
  assert.deepEqual(result.chats.map((chat: { id: string }) => chat.id), [parent.id]);
  const branch = await index.GET(new Request("http://fixture/api/chats?sidebar=true&parentChatId="+parent.id,{headers:headers(owner)}));
  result.chats.push(...(await branch.json()).chats);
  assert.deepEqual(hierarchy.flattenSidebarChatTree(result.chats as { id: string; parentChatId?: string }[], parent.id).map(row => [row.chat.id, row.depth]), [[parent.id, 0], [child.id, 1]]);
  const anotherSidebar = await index.GET(new Request("http://fixture/api/chats?sidebar=true", { headers: headers(other) }));
  assert.deepEqual((await anotherSidebar.json()).chats.map((chat: { id: string }) => chat.id), [decoy.id]);

  const url = "http://fixture/api/chats/" + child.id;
  const params = { params: Promise.resolve({ id: child.id }) };
  const change = await details.PATCH(new Request(url, { method: "PATCH", headers: headers(owner),
    body: JSON.stringify({ title: "Renamed child", pinned: true, runtimeMode: "approval-required", sessionState: { modeId: "ask" } }),
  }), params);
  assert.equal(change.status, 200);
  const loaded = await details.GET(new Request(url, { headers: headers(owner) }), params);
  const saved = (await loaded.json()).chat;
  assert.equal(saved.id, child.id);
  assert.equal(saved.title, "Renamed child");
  assert.equal(saved.pinned, true);
  assert.equal(saved.runtimeMode, "approval-required");
  assert.equal(saved.sessionState?.modeId, "ask");
  assert.notEqual(chats.getChatMetadata(parent.id, owner.id)?.runtimeMode, saved.runtimeMode);
  assert.equal((await details.GET(new Request(url, { headers: headers(other) }), params)).status, 404);
  const parentRef = await details.GET(new Request(url + "?parent=true", { headers: headers(owner) }), params);
  assert.deepEqual(await parentRef.json(), { parentChat: { id: parent.id, title: parent.title } });
  assert.equal(parentRef.headers.get("Cache-Control"), "private, no-store");
  assert.equal((await details.GET(new Request(url + "?parent=true", { headers: headers(other) }), params)).status, 404);
  const rootRef = await details.GET(new Request("http://fixture/api/chats/" + parent.id + "?parent=true", { headers: headers(owner) }), { params: Promise.resolve({ id: parent.id }) });
  assert.deepEqual(await rootRef.json(), { parentChat: null });

  const sent = await submit.submitChat(new Request("http://fixture/api/chat", { method: "POST", headers: headers(owner),
    body: JSON.stringify({ chatId: child.id, message: "Normal follow-up", messageId: "normal-child-message" }),
  }));
  assert.equal(sent.status, 202);
  const job = jobs.getJobForMessageId(child.id, "normal-child-message")!;
  assert.equal(job.chatId, child.id);
  assert.match(delivery.subchatMessagePrompt(job, saved), /current user turn was sent directly/);
  assert.match(delivery.subchatMessagePrompt({ chatId: parent.id, userId: owner.id }, parent), /New message in chat "Renamed child"/);
  assert.deepEqual(chats.getChat(parent.id, owner.id)?.messages, []);
  const queue = await details.PATCH(new Request(url, { method: "PATCH", headers: headers(owner),
    body: JSON.stringify({ queuedMessages: [{ id: "normal-child-queued", text: "Next normal message" }] }),
  }), params);
  assert.equal(queue.status, 200);
  assert.equal(jobs.getJobForMessageId(child.id, "normal-child-queued"), null);
  jobs.updateJob(job.id, { status: "completed" }, { control: true });
  assert.equal(jobs.drainNextQueuedMessage(child.id, owner.id)?.messageId, "normal-child-queued");
  assert.equal(chats.getChat(child.id, owner.id)?.messages.at(-1)?.content, "Next normal message");

  const { createProject } = await import("../server/projects/projects");
  const { filterProjectChats } = await import("../features/projects/project-chat-visibility");
  const project = createProject({ ownerId: owner.id, name: "Parent project" });
  chats.updateChat(parent.id, { projectId: project.id }, owner.id);
  const projectUrl = "http://fixture/api/chats?sidebar=true&projectId=" + project.id;
  const projectList = await index.GET(new Request(projectUrl, { headers: headers(owner) }));
  const visible = filterProjectChats([...(await projectList.json()).chats,...(await (await index.GET(new Request(projectUrl+"&parentChatId="+parent.id,{headers:headers(owner)}))).json()).chats] as { id: string; projectId?: string; parentChatId?: string; archived?: boolean }[], [project], project.id);
  assert.deepEqual(visible.map(chat => chat.id), [parent.id, child.id]);
  assert.equal(visible.find(chat => chat.id === child.id)?.projectId, project.id, "authorized child inherits the root project");
  const privateList = await index.GET(new Request(projectUrl, { headers: headers(other) }));
  assert.deepEqual((await privateList.json()).chats, []);

  await details.PATCH(new Request(url, { method: "PATCH", headers: headers(owner),
    body: JSON.stringify({ archived: true }),
  }), params);
  const refreshed = await index.GET(new Request("http://fixture/api/chats?sidebar=true", { headers: headers(owner) }));
  assert.deepEqual((await refreshed.json()).chats.map((chat: { id: string }) => chat.id), [parent.id]);
});

test("delegated Sub-chats cannot be assigned to projects and are not ordinary search results", async () => {
  const [chats, jobs, auth, details, index, search, references, projects, moves] = await Promise.all([
    import("../server/db/db-store"), import("../server/db/db-jobs"), import("../server/auth/auth"),
    import("../app/api/chats/[id]/route"), import("../app/api/chats/route"),
    import("../app/api/chats/search/route"), import("../app/api/references/route"),
    import("../server/projects/projects"), import("../server/chats/chat-projects"),
  ]);
  const owner = auth.createUser("subchat-visibility-owner", "synthetic-password");
  const headers = {
    cookie: "ai_chat_auth=" + auth.authenticateUser(owner.username, "synthetic-password")!.token,
    "Content-Type": "application/json",
  };
  const get = (path: string) => new Request("http://fixture" + path, { headers });
  const project = projects.createProject({ ownerId: owner.id, name: "Sub-chat parent project" });
  const parent = chats.createChat("Parent", undefined, owner.id, undefined, { projectId: project.id });
  const ordinary = chats.createChat("ScopedNeedle ordinary", undefined, owner.id);
  const child = chats.createChat("ScopedNeedle delegated", undefined, owner.id);
  chats.appendMessage(ordinary.id, { role: "user", content: "InlineNeedle" }, owner.id);
  chats.appendMessage(child.id, { role: "user", content: "InlineNeedle" }, owner.id);
  const job = jobs.enqueueJob({ chatId: child.id, userId: owner.id, message: "Initial assignment",
    parentChatId: parent.id, parentJobId: "visibility-parent-job", subagentDedupeId: "visibility-child" });
  jobs.updateJob(job.id, { status: "completed" }, { control: true });

  const side = await index.GET(get("/api/chats?sidebar=true&projectId=" + project.id));
  const rows = [...(await side.json()).chats, ...(await (await index.GET(get("/api/chats?sidebar=true&projectId="+project.id+"&parentChatId="+parent.id))).json()).chats];
  assert.equal(side.status, 200);
  assert.deepEqual(rows.map((row: { id: string }) => row.id), [parent.id, child.id]);
  assert.equal(rows[1].parentChatId, parent.id);
  assert.equal(rows[1].isSubchat, true);
  assert.equal(rows[1].projectId, project.id);

  const params = { params: Promise.resolve({ id: child.id }) };
  const url = "http://fixture/api/chats/" + child.id;
  const move = await details.PATCH(new Request(url, { method: "PATCH", headers,
    body: JSON.stringify({ projectId: project.id }) }), params);
  assert.equal(move.status, 400);
  assert.equal((await move.json()).error, "Sub-chats cannot be assigned to projects.");
  assert.throws(() => moves.moveChatToProject(child.id, project.id, owner.id), /Sub-chats cannot be assigned/);
  assert.equal(moves.moveChatToProject(ordinary.id, project.id, owner.id).projectId, project.id);
  assert.equal(chats.getChatMetadata(child.id, owner.id)?.projectId, project.id);
  assert.equal(chats.getChatMetadata(child.id)?.projectId, undefined, "no direct assignment stored");

  for (const q of ["ScopedNeedle", "InlineNeedle"]) {
    const global = await search.GET(get("/api/chats/search?group=chat&related=1&q=" + q));
    assert.equal(global.status, 200);
    assert.deepEqual((await global.json()).results.map((hit: { chatId: string }) => hit.chatId), [ordinary.id]);
    assert.deepEqual((await chats.searchChatsForUser(q, owner.id)).map(hit => hit.chatId), [ordinary.id]);
    for (const kind of ["&kind=chat", ""]) {
      const mentions = await references.GET(get("/api/references?chatId=" + parent.id + "&q=" + q + kind));
      assert.equal(mentions.status, 200);
      assert.deepEqual((await mentions.json()).results.filter((hit: {kind: string}) => hit.kind === "chat")
        .map((hit: { chatId: string }) => hit.chatId), [ordinary.id]);
    }
  }

  assert.equal(chats.deleteChat(parent.id, owner.id), true);
  assert.equal((await details.GET(get("/api/chats/" + child.id), params)).status, 200);
  assert.deepEqual((await chats.searchChatsForUser("ScopedNeedle", owner.id)).map(hit => hit.chatId), [ordinary.id]);
  assert.throws(() => moves.moveChatToProject(child.id, project.id, owner.id), /Sub-chats cannot be assigned/);
});

test("sidebar keeps sibling chats visible while expanding only the active branch", async () => {
  const { flattenSidebarChatTree } = await import("../features/chat/session/sidebar-chat-hierarchy");
  const chats = [
    { id: "parent" },
    { id: "child", parentChatId: "parent" },
    { id: "sibling", parentChatId: "parent" },
    { id: "grandchild", parentChatId: "child" },
    { id: "grandchild-peer", parentChatId: "child" },
    { id: "sibling-child", parentChatId: "sibling" },
    { id: "other" },
    { id: "other-child", parentChatId: "other" },
    { id: "partial-child", parentChatId: "not-in-list" },
    { id: "partial-peer", parentChatId: "not-in-list" },
  ];
  const rows = (active: string | null) => flattenSidebarChatTree(chats, active);
  const ids = (active: string | null) => rows(active).map(({ chat }) => chat.id);
  assert.deepEqual(ids(null), ["parent", "other"]);
  assert.deepEqual(ids("parent"), ["parent", "child", "sibling", "other"]);
  assert.deepEqual(ids("other"), ["parent", "other", "other-child"]);
  assert.deepEqual(ids("child"), ["parent", "child", "grandchild", "grandchild-peer", "sibling", "other"]);
  assert.deepEqual(ids("sibling"), ["parent", "child", "sibling", "sibling-child", "other"]);
  assert.deepEqual(rows("grandchild").map(({ chat, depth }) => [chat.id, depth]), [
    ["parent", 0], ["child", 1], ["grandchild", 2], ["grandchild-peer", 2], ["sibling", 1], ["other", 0],
  ]);
  assert.deepEqual(ids("partial-child"), ["parent", "other", "partial-child"]);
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

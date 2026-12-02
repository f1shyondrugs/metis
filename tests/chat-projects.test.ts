import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";

const root = mkdtempSync(path.join(tmpdir(), "metis-chat-projects-"));
Object.assign(process.env, { CHAT_DATA_DIR: root, CHAT_DB_PATH: path.join(root, "chat.sqlite"),
  AI_CHAT_ROOT: root, AGENT_CWD: root, AI_CHAT_INTERNAL_ORIGIN: "http://fixture", MCP_BEARER_TOKEN: "synthetic-project-tool-token" });
for (const key of ["AI_CHAT_JOB_ID", "AI_CHAT_WORKER_ID", "AI_CHAT_JOB_LEASE_TOKEN", "AI_CHAT_TEST_BYPASS_LEASE"]) delete process.env[key];
const modules = Promise.all([import("../lib/sqlite"), import("../lib/db-store"), import("../lib/auth"),
  import("../lib/projects"), import("../lib/project-sharing"), import("../lib/chat-projects"),
  import("../app/api/internal/mcp-chat/route")]);
test.after(async () => { (await modules)[0].getDatabase().close(); rmSync(root, { recursive: true, force: true }); });

test("agent project tools preserve history and enforce the current account, run and project boundaries", async t => {
  const [sqlite, store, auth, projects, sharing, moves, route] = await modules;
  const db = sqlite.getDatabase();
  const owner = auth.createUser("move-owner", "synthetic-password").id;
  const member = auth.createUser("move-member", "synthetic-password").id;
  const stranger = auth.createUser("move-stranger", "synthetic-password").id;
  const project = projects.createProject({ ownerId: owner, name: "Metis" });
  const foreign = projects.createProject({ ownerId: stranger, name: "Other account" });
  const team = projects.createProject({ ownerId: owner, name: "Agents", mode: "agents" });
  const chat = store.createChat("Keep this history", undefined, owner);
  store.appendMessage(chat.id, { role: "user", content: "Develop Metis" }, owner);
  const originalMessages = store.getChat(chat.id, owner)!.messages;
  const jobId = randomUUID(), workerId = randomUUID(), lease = randomUUID(), stamp = new Date().toISOString();
  db.prepare("INSERT INTO jobs (id,chat_id,user_id,data,status,updated_at) VALUES (?,?,?,?,'running',?)").run(jobId, chat.id, owner,
    JSON.stringify({ id: jobId, chatId: chat.id, userId: owner, message: "Develop Metis", status: "running", attempts: 1, createdAt: stamp, updatedAt: stamp }), stamp);
  db.prepare("INSERT INTO job_leases (job_id,worker_id,lease_token,expires_at,updated_at) VALUES (?,?,?,?,?)").run(
    jobId, workerId, lease, new Date(Date.now() + 120_000).toISOString(), stamp);
  const call = (body: unknown, extra: Record<string,string> = {}) => route.POST(new Request("http://fixture/api/internal/mcp-chat", {
    method: "POST", headers: { authorization: "Bearer synthetic-project-tool-token", "content-type": "application/json",
      "x-ai-chat-id": chat.id, "x-ai-chat-user-id": owner, "x-ai-chat-job-id": jobId,
      "x-ai-chat-worker-id": workerId, "x-ai-chat-lease-token": lease, ...extra }, body: JSON.stringify(body),
  }));

  await t.test("listing returns real accessible chat projects", async () => {
    const response = await call({ action: "projects" });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.deepEqual(body.projects.map((p: {id:string}) => p.id), [project.id]);
    assert.equal(body.currentProjectId, null);
    assert.equal(body.projects[0].shared, false);
  });
  await t.test("canonical gateway publishes and forwards the title list and moves with the active lease", async sub => {
    const { dispatchGatewayTool, visibleToolsForContext } = await import("../lib/mcp-core/gateway-core.mjs");
    const { CORE_MCP_TOOL_ALLOWLIST } = await import("../lib/mcp-bridge");
    assert.ok(CORE_MCP_TOOL_ALLOWLIST.includes("list_chat_titles"));
    sub.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
      const url = new URL(String(input));
      if (url.pathname === "/api/internal/mcp-chat") return route.POST(new Request(url, init));
      return Response.json({ waitingForUser: false });
    });
    const context = { chatId: chat.id, userId: owner, jobId, workerId, leaseToken: lease, runtimeMode: "agent" };
    const listed = await dispatchGatewayTool("list_projects", {}, { auditCall: false, context });
    assert.equal(listed.isError, undefined, JSON.stringify(listed));
    const catalog = visibleToolsForContext(context);
    assert.ok(Array.isArray(catalog));
    const titlesTool = catalog.find((tool: { name: string }) => tool.name === "list_chat_titles");
    assert.equal(titlesTool?.annotations.readOnlyHint, true);
    const target = store.createChat("Distinct target", undefined, owner);
    const titles = await dispatchGatewayTool("list_chat_titles", { projectId: null }, { auditCall: false, context });
    assert.equal(titles.isError, undefined, JSON.stringify(titles));
    assert.match(JSON.stringify(titles), /Distinct target/);
    const different = await dispatchGatewayTool("move_chat_to_project", { chatId: target.id, projectId: project.id }, { auditCall: false, context });
    assert.equal(different.isError, undefined, JSON.stringify(different));
    assert.equal(store.getChat(target.id, owner)!.projectId, project.id);
    assert.equal(store.getChat(chat.id, owner)!.projectId, undefined);
    const askContext = { ...context, modeId: "ask", modePolicy: JSON.stringify({ allowedCategories: ["read"] }) };
    const askTitles = await dispatchGatewayTool("list_chat_titles", {}, { auditCall: false, context: askContext });
    assert.equal(askTitles.isError, undefined, JSON.stringify(askTitles));
    const askMove = await dispatchGatewayTool("move_chat_to_project", { chatId: target.id, projectId: null }, {
      auditCall: false, context: askContext,
    });
    assert.equal(askMove.isError, true, JSON.stringify(askMove));
    assert.equal(store.getChat(target.id, owner)!.projectId, project.id);
    const privateList = await dispatchGatewayTool("list_chat_titles", {}, { auditCall: false, context: { ...context, incognito: true } });
    assert.equal(privateList.isError, true, JSON.stringify(privateList));
    const moved = await dispatchGatewayTool("move_chat_to_project", { projectId: project.id }, { auditCall: false, context });
    assert.equal(moved.isError, undefined, JSON.stringify(moved));
    assert.equal(store.getChat(chat.id, owner)!.projectId, project.id);
    moves.moveChatToProject(chat.id, null, owner);
  });
  await t.test("moving and removing assignment persist without changing transcript", async () => {
    const moved = await call({ action: "move-project", projectId: project.id });
    assert.equal(moved.status, 200);
    assert.equal((await moved.json()).projectId, project.id);
    assert.equal(store.getChat(chat.id, owner)!.projectId, project.id);
    assert.deepEqual(store.getChat(chat.id, owner)!.messages, originalMessages);
    assert.equal((await call({ action: "move-project", projectId: null })).status, 200);
    assert.equal(store.getChat(chat.id, owner)!.projectId, undefined);
    assert.deepEqual(store.getChat(chat.id, owner)!.messages, originalMessages);
  });
  await t.test("foreign projects, team projects and malformed IDs are rejected", async () => {
    assert.equal((await call({ action: "move-project", projectId: foreign.id })).status, 404);
    assert.equal((await call({ action: "move-project", projectId: team.id })).status, 400);
    for (const projectId of ["", {}, 12, undefined]) assert.equal((await call({ action: "move-project", projectId })).status, 400);
    assert.equal(store.getChat(chat.id, owner)!.projectId, undefined);
  });
  await t.test("missing identity, changed chat context and expired leases cannot move chats", async () => {
    assert.equal((await call({ action: "projects" }, { "x-ai-chat-user-id": "" })).status, 401);
    const other = store.createChat("Same owner, different run", undefined, owner);
    assert.equal((await call({ action: "move-project", projectId: project.id }, { "x-ai-chat-id": other.id })).status, 403);
    assert.equal((await call({ action: "move-project", projectId: project.id }, { "x-ai-chat-lease-token": "wrong" })).status, 409);
    assert.equal(store.getChat(other.id, owner)!.projectId, undefined);
  });
  await t.test("shared project peers cannot move a chat they did not create", () => {
    const invitation = sharing.inviteProjectMember(project.id, owner, "move-member");
    sharing.respondProjectInvitation(invitation.id, member, "accept");
    const sharedChat = store.createChat("Owner transcript", undefined, owner, undefined, { projectId: project.id });
    const destination = projects.createProject({ ownerId: member, name: "Member project" });
    assert.throws(() => moves.moveChatToProject(sharedChat.id, destination.id, member), /Only the chat creator/);
    assert.equal(store.getChat(sharedChat.id, owner)!.projectId, project.id);
    assert.equal(moves.chatProjectChoices(member).find(p => p.id === project.id)?.shared, true);
  });
  await t.test("title pages return the sidebar projection, not messages or hidden chats", async () => {
    const target = store.createChat("A renamed sidebar title", undefined, owner);
    store.appendMessage(target.id, { role: "user", content: "Title listing must never include this body" }, owner);
    const archived = store.createChat("Archived", undefined, owner);
    store.updateChat(archived.id, { archived: true }, owner);
    const automated = store.createChat("Automation transcript", undefined, owner);
    store.saveChat({ ...automated, automationRunId: "fixture-automation" });
    const hidden = [
      archived, automated,
      store.createChat("Foreign personal chat", undefined, stranger),
      store.createChat("Incognito", undefined, owner, undefined, { incognito: true }),
    ];
    const expected = store.listChatsForUser(owner).filter(row => !row.projectId);
    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const response = await call({ action: "list-titles", limit: 1, projectId: null, cursor });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("Cache-Control"), "private, no-store");
      const page = await response.json();
      assert.equal(page.chats.length, 1);
      const row = expected[seen.length];
      assert.deepEqual(page.chats[0], { id: row.id, title: row.title, projectId: null, owned: true });
      seen.push(row.id);
      cursor = page.nextCursor ?? undefined;
    } while (cursor && seen.length <= expected.length);
    assert.deepEqual(seen, expected.map(row => row.id));
    assert.ok(seen.includes(target.id));
    const all = await (await call({ action: "list-titles" })).json();
    assert.ok(all.chats.some((row: {projectId:string}) => row.projectId === project.id));
    assert.ok(hidden.every(hiddenChat => !JSON.stringify(all).includes(hiddenChat.id)));
    assert.doesNotMatch(JSON.stringify(all), /Title listing must never include this body/);
    for (const fields of [{ limit: 0 }, { limit: 101 }, { cursor: "invalid" }, { projectId: "" }]) {
      assert.equal((await call({ action: "list-titles", ...fields })).status, 400);
    }
    const expiresAt = db.prepare("SELECT expires_at FROM job_leases WHERE job_id=?").get(jobId)!.expires_at as string;
    db.prepare("UPDATE job_leases SET expires_at=? WHERE job_id=?").run("2000-01-01T00:00:00.000Z", jobId);
    assert.equal((await call({ action: "list-titles" })).status, 409);
    db.prepare("UPDATE job_leases SET expires_at=? WHERE job_id=?").run(expiresAt, jobId);
    assert.equal((await call({ action: "list-titles" }, { "x-ai-chat-user-id": "" })).status, 401);
  });
  await t.test("a cross-chat move respects ownership, visibility, run state and sharing", async () => {
    const target = store.createChat("Move only me", undefined, owner);
    store.appendMessage(target.id, { role: "user", content: "Keep on move" }, owner);
    const history = store.getChat(target.id, owner)!.messages;
    const ownerOnly = projects.createProject({ ownerId: owner, name: "Private archive project" });
    const foreign = store.createChat("Not visible", undefined, stranger);
    const hiddenPrivate = store.createChat("Private", undefined, owner, undefined, { incognito: true });
    const peer = store.createChat("Peer owns this", undefined, member, undefined, { projectId: project.id });
    const { createProjectAgent } = await import("../lib/project-team");
    const teamChat = createProjectAgent({ projectId: team.id, ownerId: owner, name: "Team agent", role: "Test" });
    const archived = store.createChat("Archived target", undefined, owner);
    store.updateChat(archived.id, { archived: true }, owner);
    const automated = store.createChat("Automated target", undefined, owner);
    store.saveChat({ ...automated, automationRunId: "fixture-automation" });
    const move = (chatId: unknown, projectId: string | null, allowShared?: unknown) =>
      call({ action: "move-project", chatId, projectId, allowShared });

    assert.equal((await move("", ownerOnly.id)).status, 400);
    assert.equal((await move(null, ownerOnly.id)).status, 400);
    assert.equal((await move(foreign.id, ownerOnly.id)).status, 404);
    assert.equal((await move(hiddenPrivate.id, ownerOnly.id)).status, 404);
    assert.equal((await move(peer.id, null)).status, 403); // Even the project owner may not refile a peer's chat by ID.
    for (const id of [teamChat.chatId, archived.id, automated.id]) assert.equal((await move(id, ownerOnly.id)).status, 400);
    assert.equal((await move(target.id, project.id)).status, 409);
    assert.equal((await move(target.id, project.id, "true")).status, 400);
    for (const status of ["queued", "running", "switching", "waiting_input", "waiting_for_user"]) {
      const id = randomUUID();
      db.prepare("INSERT INTO jobs (id,chat_id,user_id,data,status,updated_at) VALUES (?,?,?,?,?,?)")
        .run(id, target.id, owner, JSON.stringify({ id, chatId: target.id, status }), status, stamp);
      assert.equal((await move(target.id, ownerOnly.id)).status, 409, status);
      db.prepare("DELETE FROM jobs WHERE id=?").run(id);
    }
    assert.equal(store.getChat(target.id, owner)!.projectId, undefined);
    const moved = await move(target.id, project.id, true);
    assert.equal(moved.status, 200);
    assert.equal((await moved.json()).chatId, target.id);
    assert.deepEqual(store.getChat(target.id, owner)!.messages, history);
    assert.equal(store.getChat(chat.id, owner)!.projectId, undefined);
    assert.equal(store.getChat(peer.id, member)!.projectId, project.id);

    assert.equal((await call({ action: "move-project", projectId: project.id })).status, 409);
    assert.equal((await call({ action: "move-project", projectId: project.id, allowShared: true })).status, 200);
    const sharedTitles = await (await call({ action: "list-titles" })).json();
    assert.ok(sharedTitles.chats.every((row: {projectId:string}) => row.projectId === project.id));
    assert.deepEqual(sharedTitles.chats.find((row: {id:string}) => row.id === peer.id),
      { id: peer.id, title: peer.title, projectId: project.id, owned: false });
    assert.equal((await call({ action: "list-titles", projectId: null })).status, 403);
    assert.equal((await move(target.id, ownerOnly.id)).status, 403);
    assert.equal(store.getChat(target.id, owner)!.projectId, project.id);
    assert.equal((await call({ action: "move-project", projectId: null })).status, 200);
    assert.equal((await move(target.id, ownerOnly.id)).status, 200);
    assert.equal((await move(target.id, null)).status, 200);

    store.saveChat({ ...store.getChat(chat.id, owner)!, incognito: true });
    assert.equal((await call({ action: "list-titles" })).status, 400);
    assert.equal((await move(target.id, ownerOnly.id)).status, 400);
    store.saveChat({ ...store.getChat(chat.id, owner)!, incognito: false });
  });
  await t.test("Incognito remains outside project organization", () => {
    const privateChat = store.createChat("Private", undefined, owner, undefined, { incognito: true });
    assert.throws(() => moves.moveChatToProject(privateChat.id, project.id, owner), /Private chats/);
    assert.equal(store.getChat(privateChat.id, owner)!.projectId, undefined);
  });
});

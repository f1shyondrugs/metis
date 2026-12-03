import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import type { AgentJob } from "../server/chats/jobs";
import type { ProjectRule, ProjectRuleList } from "../shared/contracts/project-rule-types";

const root = mkdtempSync(path.join(tmpdir(), "metis-project-rules-"));
const gatewayToken = "synthetic-project-rules-token";
Object.assign(process.env, {
  AI_CHAT_ROOT: root, CHAT_DATA_DIR: root, CHAT_DB_PATH: path.join(root, "chat.sqlite"),
  AGENT_CWD: root, AI_CHAT_INTERNAL_ORIGIN: "http://fixture", MCP_BEARER_TOKEN: gatewayToken,
});
for (const key of ["AI_CHAT_JOB_ID", "AI_CHAT_WORKER_ID", "AI_CHAT_JOB_LEASE_TOKEN", "AI_CHAT_TEST_BYPASS_LEASE"]) delete process.env[key];

const modules = Promise.all([
  import("../server/db/sqlite"), import("../server/auth/auth"), import("../server/db/db-store"),
  import("../server/projects/projects"), import("../server/projects/project-sharing"),
  import("../app/api/projects/[id]/rules/route"), import("../app/api/internal/mcp-chat/route"),
  import("../server/providers/prompt-context"), import("../server/projects/project-rules"),
]);
test.after(async () => { (await modules)[0].getDatabase().close(); rmSync(root, { recursive: true, force: true }); });

test("project Agent Rules persist across chats and enforce project, account and run boundaries", async t => {
  const [sqlite, auth, store, projects, sharing, route, internal, prompts, rules] = await modules;
  const db = sqlite.getDatabase();
  const owner = auth.createUser("rules-owner", "synthetic-password").id;
  const member = auth.createUser("rules-member", "synthetic-password").id;
  const stranger = auth.createUser("rules-stranger", "synthetic-password").id;
  const project = projects.createProject({ ownerId: owner, name: "Metis", instructions: "Keep pull requests small." });
  const other = projects.createProject({ ownerId: owner, name: "Different project" });
  const team = projects.createProject({ ownerId: owner, name: "Team", mode: "agents" });
  const invitation = sharing.inviteProjectMember(project.id, owner, "rules-member");
  const sessions = new Map<string, string>([owner, member, stranger].map(id => [id, auth.createUserSession(id).token]));
  const chat = store.createChat("Decisions", undefined, owner, undefined, { projectId: project.id });
  const laterChat = store.createChat("Later chat", undefined, owner, undefined, { projectId: project.id });
  const noProject = store.createChat("Unassigned", undefined, owner);
  const privateChat = store.createChat("Private", undefined, owner, undefined, { incognito: true });
  const otherChat = store.createChat("Different project", undefined, owner, undefined, { projectId: other.id });
  const teamChat = store.createChat("Team chat", undefined, owner, undefined, { projectId: team.id });
  const now = new Date().toISOString();
  const linux = "Metis must stay compatible with Linux.";
  const replacement = "Metis must support Linux and macOS.";
  const sample = { kind: "decision", content: linux };
  let saved: ProjectRule;

  function web(method: "GET" | "POST" | "PATCH", userId?: string, body?: unknown, id = project.id) {
    return route[method](new Request("http://fixture/api/projects/" + id + "/rules", {
      method,
      headers: userId ? { cookie: auth.CHAT_COOKIE + "=" + sessions.get(userId) } : {},
      ...(method === "GET" ? {} : { body: JSON.stringify(body) }),
    }), { params: Promise.resolve({ id }) });
  }

  function run(chatId: string, userId: string, fields: Partial<AgentJob> = {}) {
    const job: AgentJob = {
      id: randomUUID(), chatId, userId, message: "What should we build next?",
      status: "running", attempts: 1, createdAt: now, updatedAt: now, ...fields,
    };
    const workerId = randomUUID(), leaseToken = randomUUID();
    db.prepare("INSERT INTO jobs (id,chat_id,user_id,data,status,updated_at) VALUES (?,?,?,?,?,?)")
      .run(job.id, chatId, userId, JSON.stringify(job), job.status, now);
    db.prepare("INSERT INTO job_leases (job_id,worker_id,lease_token,expires_at,updated_at) VALUES (?,?,?,?,?)")
      .run(job.id, workerId, leaseToken, new Date(Date.now() + 120_000).toISOString(), now);
    const headers = {
      "x-ai-chat-id": chatId, "x-ai-chat-user-id": userId, "x-ai-chat-job-id": job.id,
      "x-ai-chat-worker-id": workerId, "x-ai-chat-lease-token": leaseToken,
    };
    return {
      job, context: { chatId, userId, jobId: job.id, workerId, leaseToken, runtimeMode: "full-access" },
      call: (body: unknown, extra: Record<string, string> = {}) => internal.POST(new Request("http://fixture/api/internal/mcp-chat", {
        method: "POST", headers: { authorization: `Bearer ${gatewayToken}`, ...headers, ...extra }, body: JSON.stringify(body),
      })),
    };
  }
  const mainRun = run(chat.id, owner);
  const laterRun = run(laterChat.id, owner);
  const list = { action: "list-project-rules" };
  const save = { action: "save-project-rule", projectId: project.id, ...sample };

  await t.test("UI API starts empty and scopes shared roles and project types", async () => {
    assert.equal((await web("GET")).status, 401);
    assert.equal((await web("GET", member)).status, 404, "pending invite is not membership");
    assert.equal((await web("GET", stranger)).status, 404);
    assert.deepEqual(await (await web("GET", owner)).json(), { projectId: project.id, canEdit: true, rules: [] });
    assert.deepEqual(await (await web("GET", owner, undefined, team.id)).json(), { projectId: team.id, canEdit: true, rules: [] });
    sharing.respondProjectInvitation(invitation.id, member, "accept");
    assert.equal((await (await web("GET", member)).json() as ProjectRuleList).canEdit, false);
    assert.equal((await web("POST", member, sample)).status, 403);
    for (const body of [null, [], { kind: "guess", content: linux }, { kind: "rule", content: " " }, { kind: "rule", content: "x".repeat(2001) }]) {
      assert.equal((await web("POST", owner, body)).status, 400);
    }
    const manual = await web("POST", owner, { kind: "rule", content: "Run the checks before merging." });
    assert.equal(manual.status, 201);
    assert.equal((await manual.json()).rule.lastChangedBy, "user");
  });

  await t.test("canonical gateway saves confirmed decisions and retries creation without duplicates", async sub => {
    const gateway = await import("../packages/mcp-gateway/src/dispatch/gateway-core.mjs");
    assert.equal(gateway.modeToolCategory("list_project_rules"), "read");
    assert.equal(gateway.runtimeModeRequiresApproval("approval-required", gateway.modeToolCategory("save_project_rule")), true);
    assert.ok(gateway.tools.some(tool => tool.name === "save_project_rule"));
    sub.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
      const url = new URL(String(input));
      if (url.pathname === "/api/internal/mcp-chat") return internal.POST(new Request(url, init));
      return Response.json({ waitingForUser: false });
    });
    const dispatch = (name: string, args: Record<string, unknown>, context = mainRun.context) =>
      gateway.dispatchGatewayTool(name, args, { auditCall: false, context });
    const listed = await dispatch("list_project_rules", {});
    assert.equal(listed.isError, undefined, JSON.stringify(listed));
    const args = { projectId: project.id, ...sample };
    const created = await dispatch("save_project_rule", args);
    assert.equal(created.isError, undefined, JSON.stringify(created));
    const visible = await (await web("GET", member)).json() as ProjectRuleList;
    saved = visible.rules.find(rule => rule.kind === "decision")!;
    assert.equal(saved.content, linux);
    assert.equal(saved.lastChangedBy, "agent");
    assert.equal((await (await mainRun.call(save)).json()).changed, false);
    assert.equal(rules.listProjectRules(project.id, owner).rules.length, 2);
    const denied = await dispatch("save_project_rule", args, { ...mainRun.context, modeId: "plan", modePolicy: '{"allowedCategories":["read","memory","plan"]}' } as typeof mainRun.context);
    assert.equal(denied.isError, true);
    const incognito = await dispatch("list_project_rules", {}, { ...mainRun.context, incognito: true } as typeof mainRun.context);
    assert.equal(incognito.isError, true);
  });

  await t.test("unrelated later turns receive the active constraint, conflict policy and correct write guidance", () => {
    const later = prompts.buildProviderPromptParts({ job: laterRun.job }).instructions;
    assert.ok(later.includes(linux));
    assert.match(later, /one-time exception or a permanent change/);
    assert.match(later, /surface the conflict again on a later independent request/);
    assert.match(later, /even without a separate 'remember this' request/);
    assert.match(later, /Keep pull requests small/);
    const readOnly = prompts.buildProviderPromptParts({ job: { ...laterRun.job, modeId: "ask" } }).instructions;
    assert.ok(readOnly.includes(linux));
    assert.match(readOnly, /This run cannot change the project's rules/);
    assert.doesNotMatch(readOnly, /save_project_rule/);
    const peer = run(chat.id, member);
    assert.match(prompts.buildProviderPromptParts({ job: peer.job }).instructions, /This run cannot change the project's rules/);
    for (const target of [otherChat, privateChat, noProject]) {
      assert.ok(!prompts.buildProviderPromptParts({ job: run(target.id, owner).job }).instructions.includes(linux));
    }
    rules.saveProjectRule(team.id, owner, "user", "add", { kind: "decision", content: "Use a dedicated team environment." });
    assert.match(prompts.buildProviderPromptParts({ job: run(teamChat.id, owner).job }).instructions, /Use a dedicated team environment/);
  });

  await t.test("run lease, current assignment, incognito, member and unattended guards reject writes", async () => {
    assert.equal((await mainRun.call(save, { "x-ai-chat-lease-token": "stale" })).status, 409);
    assert.equal((await mainRun.call(save, { "x-ai-chat-id": laterChat.id })).status, 403);
    assert.equal((await mainRun.call(save, { "x-ai-chat-user-id": member })).status, 403);
    assert.equal((await run(chat.id, member).call(save)).status, 403);
    assert.equal((await run(noProject.id, owner).call(list)).status, 400);
    assert.equal((await run(privateChat.id, owner, { incognito: true }).call(list)).status, 403);
    assert.equal((await run(chat.id, owner, { automationId: "scheduled" }).call(save)).status, 403);
    assert.equal((await run(chat.id, owner, { parentJobId: "delegated" }).call(save)).status, 403);
    assert.equal((await run(chat.id, owner, { status: "cancelled" }).call(save)).status, 409);
    store.updateChat(chat.id, { projectId: other.id }, owner);
    assert.equal((await mainRun.call(save)).status, 409);
    assert.deepEqual(await (await mainRun.call(list)).json(), { projectId: other.id, canEdit: true, rules: [] });
    store.updateChat(chat.id, { projectId: project.id }, owner);
  });

  await t.test("confirmed revisions, archival, restoration and project deletion change what later chats see", async () => {
    assert.ok(saved);
    const record = (version: number) => ({ id: saved.id, version });
    const patch = await mainRun.call({ ...save, ...record(saved.version), content: replacement });
    assert.equal(patch.status, 200);
    const revised = (await patch.json()).rule as ProjectRule;
    assert.equal((await web("PATCH", owner, { ...record(saved.version), content: "Stale edit" })).status, 409);
    assert.equal((await web("PATCH", owner, { ...record(revised.version), archived: true }, other.id)).status, 404);
    assert.ok(!prompts.buildProviderPromptParts({ job: laterRun.job }).instructions.includes(linux));
    assert.ok(prompts.buildProviderPromptParts({ job: laterRun.job }).instructions.includes(replacement));
    const archived = (await (await web("PATCH", owner, { ...record(revised.version), archived: true })).json()).rule as ProjectRule;
    assert.equal(archived.archived, true);
    assert.ok(!prompts.buildProviderPromptParts({ job: laterRun.job }).instructions.includes(replacement));
    assert.equal((await (await mainRun.call(list)).json() as ProjectRuleList).rules.length, 1);
    assert.equal((await (await mainRun.call({ ...list, includeArchived: true })).json() as ProjectRuleList).rules.length, 2);
    const restored = await web("PATCH", owner, { ...record(archived.version), archived: false });
    assert.equal(restored.status, 200);
    assert.ok(prompts.buildProviderPromptParts({ job: laterRun.job }).instructions.includes(replacement));
    assert.equal(projects.getProject(project.id, owner)?.instructions, "Keep pull requests small.");
    assert.ok(projects.deleteProject(project.id, owner));
    assert.equal((db.prepare("SELECT COUNT(*) AS count FROM project_agent_rules WHERE project_id=?").get(project.id) as { count: number }).count, 0);
    assert.ok(!prompts.buildProviderPromptParts({ job: laterRun.job }).instructions.includes(replacement));
  });
});

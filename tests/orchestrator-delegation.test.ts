import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";

const root = mkdtempSync(path.join(os.tmpdir(), "metis-orchestrator-"));
const token = "synthetic-orchestrator-token";
Object.assign(process.env, {
  NODE_ENV: "test", AI_CHAT_SERVER_SOURCE_DIR: path.resolve(import.meta.dirname, ".."), CHAT_DATA_DIR: root, CHAT_DB_PATH: path.join(root, "db.sqlite"),
  AI_CHAT_ROOT: root, AGENT_CWD: root, AI_CHAT_MCP_STATE_DIR: path.join(root, "mcp-state"),
  AI_CHAT_INTERNAL_ORIGIN: "http://127.0.0.1:1",
  AI_CHAT_SUBAGENT_URL: "http://127.0.0.1:1/api/internal/mcp-subagent",
  AI_CHAT_WORKER_CONCURRENCY: "8", MCP_BEARER_TOKEN: token,
});
for (const key of ["AI_CHAT_TEST_BYPASS_LEASE", "AI_CHAT_WORKER_ID", "AI_CHAT_JOB_LEASE_TOKEN", "AI_CHAT_JOB_ID"]) delete process.env[key];
after(() => rmSync(root, { recursive: true, force: true }));

test("an orchestrator delegates to Agent workers with its runtime permissions; read-only modes stay read-only", async t => {
  const [chats, jobs, auth, route, gateway, providers, access, catalog] = await Promise.all([
    import("../server/db/db-store"), import("../server/db/db-jobs"), import("../server/auth/auth"),
    import("../app/api/internal/mcp-subagent/route"), import("../packages/mcp-gateway/src/dispatch/gateway-core.mjs"),
    import("../server/providers/provider-connections"), import("../server/providers/model-access"), import("../server/providers/subchat-models"),
  ]);
  const owner = auth.createUser("orchestrator-owner", "synthetic-password").id;
  access.ensureAllModelAccess(owner);
  const connection = providers.upsertProviderConnection(owner, {
    providerKey: "ollama", slug: "fixture", label: "Fixture", authType: "local", baseUrl: "http://127.0.0.1:1",
  })!;
  providers.saveProviderModels(connection.id, [
    { id: "strong", displayName: "Strong", parameters: [{ id: "effort", displayName: "Effort", values: [{ value: "low" }, { value: "high" }] }] },
    { id: "fast", displayName: "Fast" },
  ]);
  const strong = `ollama:${connection.id}:strong`, fast = `ollama:${connection.id}:fast`;

  // The orchestrator sees exactly the startable models with their Thinking values.
  const entries = catalog.listSubchatModelCatalog(owner);
  assert.deepEqual(entries.map(entry => entry.id).sort(), [fast, strong].sort());
  assert.deepEqual(entries.find(entry => entry.id === strong)?.thinking, { option: "effort", values: ["low", "high"] });

  const chatFor = (modeId: string) => {
    const chat = chats.createChat("Parent " + modeId, undefined, owner, { id: strong });
    chats.updateChat(chat.id, { runtimeMode: "approval-required", sessionState: { modeId } }, owner);
    const job = jobs.enqueueJob({ chatId: chat.id, userId: owner, message: "Big task", modeId });
    const claimed = jobs.claimNextJob({ workerId: "orchestrator-test-worker" })!;
    assert.equal(claimed.id, job.id);
    return { userId: owner, chatId: chat.id, jobId: job.id, workerId: claimed.leaseOwner!, leaseToken: claimed.leaseToken!, runtimeMode: "approval-required" };
  };
  t.mock.method(globalThis, "fetch", async (url: string | URL | Request, init?: RequestInit) => {
    const req = new Request(url, init);
    if (new URL(req.url).pathname === "/api/internal/mcp-question") return Response.json({ waitingForUser: false });
    return route.POST(req);
  });
  const delegate = async (context: ReturnType<typeof chatFor>, args: Record<string, unknown>) => {
    const result = await gateway.dispatchGatewayTool("delegate_subagent", { prompt: "Part", wait: false, ...args }, { auditCall: false, context });
    assert.ok(!result.isError, JSON.stringify(result));
    return JSON.parse(result.content[0].text!) as { jobId: string; chatId: string; model: string; mode: string };
  };

  const orchestrator = chatFor("orchestrator");
  const worker = await delegate(orchestrator, { title: "Implement", modelId: fast });
  assert.equal(worker.mode, "agent");
  assert.equal(worker.model, fast);
  assert.equal(jobs.getJob(worker.jobId)?.modeId, "agent");
  assert.equal(chats.getChatMetadata(worker.chatId, owner)?.runtimeMode, "approval-required", "runtime permissions are inherited, never raised");
  const researcher = await delegate(orchestrator, { title: "Research", modelId: strong, modeId: "plan", modelOptions: { effort: "high" } });
  assert.equal(researcher.mode, "plan");
  assert.deepEqual(jobs.getJob(researcher.jobId)?.modelParams, [{ id: "effort", value: "high" }]);
  assert.equal((await delegate(orchestrator, { title: "Nested", modeId: "orchestrator", modelId: fast })).mode, "agent");

  // An orchestrator must choose: omitting modelId would run the sub-chat on its own (usually most expensive) model.
  const omitted = await gateway.dispatchGatewayTool("delegate_subagent", { prompt: "Part", title: "No model", wait: false }, { auditCall: false, context: orchestrator });
  assert.equal(omitted.isError, true);
  const raw = omitted.content[0].text!;
  const message = (JSON.parse(raw.slice(raw.indexOf("{"))) as { error: string }).error;
  assert.match(message, /explicit modelId for every sub-chat/);
  assert.ok(message.includes(strong) && message.includes(fast), "the rejection lists the choices so the call can be repeated");
  assert.match(message.split("\n").find(line => line.includes(strong)) ?? "", /YOUR OWN MODEL/, "the orchestrator's own model is marked");
  assert.doesNotMatch(message.split("\n").find(line => line.includes(fast)) ?? "", /YOUR OWN MODEL/);
  // Agent mode keeps the old behaviour: no modelId inherits the parent's model.
  const inherited = await delegate(chatFor("agent"), { title: "Inherits" });
  assert.equal(inherited.model, strong);
  // An owner-configured default sub-agent model makes the choice optional again.
  const settings = await import("../server/db/db-store");
  settings.saveGlobalModelSettings({ subagentModelEnabled: true, subagentModelId: fast }, owner);
  const configured = await delegate(chatFor("orchestrator"), { title: "Uses default" });
  assert.equal(configured.model, fast);

  // Read-only parents can never hand out Agent workers.
  assert.equal((await delegate(chatFor("plan"), { title: "Escalate", modeId: "agent" })).mode, "plan");
});

test("the model catalog lists a model once even when several connections offer it, and marks the caller's own model", async () => {
  const [auth, providers, access, catalog] = await Promise.all([
    import("../server/auth/auth"), import("../server/providers/provider-connections"),
    import("../server/providers/model-access"), import("../server/providers/subchat-models"),
  ]);
  const owner = auth.createUser("catalog-owner", "synthetic-password").id;
  access.ensureAllModelAccess(owner);
  const ids: string[] = [];
  for (const slug of ["one", "two"]) {
    const connection = providers.upsertProviderConnection(owner, { providerKey: "ollama", slug, label: `Account ${slug}`, authType: "local", baseUrl: "http://127.0.0.1:1" })!;
    providers.saveProviderModels(connection.id, [{ id: "small", displayName: "Small" }, { id: "large", displayName: "Large" }]);
    ids.push(connection.id);
  }
  const entries = catalog.listSubchatModelCatalog(owner);
  assert.equal(entries.length, 2, "two connections of the same models are two choices, not four");
  assert.ok(entries.every(entry => entry.connectionLabel === "Account one"));
  // The caller's own model is recognised even when it comes from the other connection.
  const text = catalog.formatSubchatModelCatalog(entries, `ollama:${ids[1]}:large`);
  const marked = text.split("\n").filter(line => line.includes("YOUR OWN MODEL"));
  assert.equal(marked.length, 1);
  assert.match(marked[0], /Large/);
  assert.match(text, /limited quota/);
  assert.doesNotMatch(catalog.formatSubchatModelCatalog(entries), /YOUR OWN MODEL/);
});

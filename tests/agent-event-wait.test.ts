import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import { setTimeout as delay } from "node:timers/promises";

const root = mkdtempSync(path.join(os.tmpdir(), "metis-event-wait-"));
const token = "synthetic-event-wait-token";
Object.assign(process.env, {
  NODE_ENV: "test", CHAT_DATA_DIR: root, CHAT_DB_PATH: path.join(root, "chat.sqlite"),
  AI_CHAT_ROOT: root, AGENT_CWD: root, AI_CHAT_MCP_STATE_DIR: path.join(root, "mcp-state"),
  AI_CHAT_INTERNAL_ORIGIN: "http://127.0.0.1:1",
  AI_CHAT_AGENT_STATE_URL: "http://127.0.0.1:1/api/internal/mcp-agent-state",
  MCP_BEARER_TOKEN: token,
});
for (const key of ["AI_CHAT_TEST_BYPASS_LEASE", "AI_CHAT_JOB_ID", "AI_CHAT_WORKER_ID", "AI_CHAT_JOB_LEASE_TOKEN"]) {
  delete process.env[key];
}
after(() => rmSync(root, { recursive: true, force: true }));

const fixture = (async () => {
  const [jobs, store, auth, route, browser, gateway, sqlite] = await Promise.all([
    import("../server/db/db-jobs"), import("../server/db/db-store"), import("../server/auth/auth"),
    import("../app/api/internal/mcp-agent-state/route"), import("../server/workspaces/server-browser"),
    import("../packages/mcp-gateway/src/dispatch/gateway-core.mjs"), import("../server/db/sqlite"),
  ]);
  const owner = auth.createUser("event-wait-owner", "unused-fixture-password");
  const outsider = auth.createUser("event-wait-outsider", "unused-fixture-password");
  const chat = store.createChat("Event wait", undefined, owner.id);
  const unrelatedChat = store.createChat("Unrelated", undefined, owner.id);
  const parent = jobs.enqueueJob({ chatId: chat.id, userId: owner.id, message: "Fixture parent" });
  const claimed = jobs.claimNextJob({ workerId: "fixture-worker" })!;
  assert.equal(claimed.id, parent.id);
  const context = {
    userId: owner.id, chatId: chat.id, jobId: parent.id, source: "agent",
    workerId: claimed.leaseOwner!, leaseToken: claimed.leaseToken!,
    runtimeMode: "full-access",
  };
  const request = (body: Record<string, unknown>, options: { signal?: AbortSignal; headers?: Record<string, string> } = {}) =>
    route.POST(new Request("http://127.0.0.1:1/api/internal/mcp-agent-state", {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        "x-ai-chat-user-id": owner.id, "x-ai-chat-id": chat.id, "x-ai-chat-job-id": parent.id,
        "x-ai-chat-worker-id": context.workerId, "x-ai-chat-lease-token": context.leaseToken,
        ...options.headers,
      },
      body: JSON.stringify({ action: "wait_for", ...body }),
      signal: options.signal,
    }));
  const child = () => jobs.enqueueJob({
    userId: owner.id, chatId: store.createChat("Child", undefined, owner.id).id,
    parentJobId: parent.id, parentChatId: chat.id, message: "Fixture child",
  });
  return { jobs, route, browser, gateway, owner, outsider, chat, unrelatedChat, context, request, child, sqlite };
})();

test("wait_for MCP routes to the leased API and observes a real durable child transition", async t => {
  const f = await fixture;
  const child = f.child();
  const paths: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string | URL | Request, options?: RequestInit) => {
    const req = new Request(url, options);
    paths.push(new URL(req.url).pathname);
    if (new URL(req.url).pathname === "/api/internal/mcp-agent-state") {
      assert.equal(req.headers.get("x-ai-chat-lease-token"), f.context.leaseToken);
      return f.route.POST(req);
    }
    return Response.json({ waitingForUser: false });
  });
  const target = { event: "subagent.terminal", targetId: child.id, timeoutMs: 2000 };
  const waiting = f.gateway.dispatchGatewayTool("wait_for", target, { auditCall: false, context: f.context });
  await delay(40);
  f.jobs.updateJob(child.id, { status: "error", error: "fixture private detail" });
  const result = await waiting;
  assert.ok(!result.isError, JSON.stringify(result));
  assert.ok(paths.includes("/api/internal/mcp-agent-state"));
  assert.deepEqual(JSON.parse(result.content[0].text!), {
    outcome: "matched", event: target.event, targetId: child.id, status: "error",
  });
  assert.equal((await (await f.request(target)).json()).status, "error");
});

test("wait_for rejects bad inputs and denies foreign owner, chat, lease, and job targets", async () => {
  const f = await fixture;
  const target = { event: "subagent.terminal", targetId: randomUUID(), timeoutMs: 25 };
  assert.equal((await f.request({ ...target, event: "process.exit" })).status, 400);
  assert.equal((await f.request({ ...target, timeoutMs: 30_001 })).status, 400);
  assert.equal((await f.request({ ...target, timeoutMs: 1.5 })).status, 400);
  assert.equal((await f.request({ ...target, command: "unused" })).status, 400);
  assert.equal((await f.request(target, { headers: { "x-ai-chat-user-id": f.outsider.id } })).status, 403);
  assert.equal((await f.request(target, { headers: { "x-ai-chat-id": f.unrelatedChat.id } })).status, 403);
  assert.equal((await f.request(target, { headers: { "x-ai-chat-lease-token": "invalid" } })).status, 401);
  const foreignJob = f.jobs.enqueueJob({
    userId: f.owner.id, chatId: f.unrelatedChat.id, message: "Other run",
  });
  for (const id of [target.targetId, foreignJob.id, f.context.jobId]) {
    const response = await f.request({ ...target, targetId: id });
    assert.equal(response.status, 404);
    assert.equal((await response.json()).outcome, "not_found");
  }
});

test("browser download wait scopes the existing emitter and releases listeners on match and timeout", async () => {
  const { browser, request, owner, chat } = await fixture;
  const baseline = browser.browserEvents.listenerCount("browser-event");
  const target = { event: "browser.download.completed", targetId: "browser-fixture", timeoutMs: 2000 };
  const event = {
    type: "action", action: "download", ownerId: owner.id, chatId: chat.id,
    tabId: target.targetId, source: "agent", url: "https://synthetic.invalid/private",
    title: "Private title", ts: Date.now(),
  };
  const publish = (changes = {}) => browser.browserEvents.emit("browser-event", { ...event, ...changes });
  publish(); // not retained
  const waiting = request(target);
  for (let i = 0; i < 200 && browser.browserEvents.listenerCount("browser-event") === baseline; i++) await delay(5);
  assert.equal(browser.browserEvents.listenerCount("browser-event"), baseline + 1);
  for (const changes of [{ ownerId: "foreign" }, { chatId: "foreign" }, { tabId: "foreign" }, { action: "click" }]) {
    publish(changes);
    assert.equal(browser.browserEvents.listenerCount("browser-event"), baseline + 1);
  }
  publish();
  assert.deepEqual(await (await waiting).json(), {
    outcome: "matched", event: target.event, targetId: target.targetId,
  });
  assert.equal(browser.browserEvents.listenerCount("browser-event"), baseline);
  const timedOut = await request({ ...target, timeoutMs: 25 });
  assert.equal((await timedOut.json()).outcome, "timed_out");
  assert.equal(browser.browserEvents.listenerCount("browser-event"), baseline);
});

test("MCP abort cancels the observation, not the target, and removes listeners", async t => {
  const f = await fixture;
  const baseline = f.browser.browserEvents.listenerCount("browser-event");
  t.mock.method(globalThis, "fetch", async (url: string | URL | Request, options?: RequestInit) => {
    const req = new Request(url, options);
    if (new URL(req.url).pathname !== "/api/internal/mcp-agent-state") return Response.json({ waitingForUser: false });
    return f.route.POST(req);
  });
  const controller = new AbortController();
  const waiting = f.gateway.dispatchGatewayTool("wait_for", {
    event: "browser.download.completed", targetId: "browser-fixture", timeoutMs: 5000,
  }, { context: f.context, auditCall: false, signal: controller.signal });
  for (let i = 0; i < 200 && f.browser.browserEvents.listenerCount("browser-event") === baseline; i++) await delay(5);
  assert.equal(f.browser.browserEvents.listenerCount("browser-event"), baseline + 1);
  controller.abort();
  const result = await waiting;
  assert.equal(JSON.parse(result.content[0].text!).outcome, "cancelled");
  assert.equal(f.browser.browserEvents.listenerCount("browser-event"), baseline);
  assert.equal(f.jobs.getJob(f.context.jobId)?.status, "running");
});

test("event observation does not bypass source tool authority", async () => {
  const f = await fixture;
  for (const [event, source] of [
    ["browser.download.completed", "browser_download"], ["subagent.terminal", "subagent_status"],
  ]) {
    const result = await f.gateway.dispatchGatewayTool("wait_for", { event, targetId: "fixture" }, {
      auditCall: false, context: {
        ...f.context,
        modePolicy: JSON.stringify({ allowedCategories: ["read", "browser"], toolOverrides: { [source]: false } }),
      },
    });
    assert.ok(result.isError);
    assert.match(result.content[0].text, new RegExp(source + ".*not allowed"));
  }
});

test("timer wait and browser DOM wait keep the old dispatch and result contracts", async t => {
  const f = await fixture;
  const browserRequests: Array<Record<string, unknown>> = [];
  t.mock.method(globalThis, "fetch", async (url: string | URL | Request, options?: RequestInit) => {
    const req = new Request(url, options);
    const pathname = new URL(req.url).pathname;
    if (pathname === "/api/internal/mcp-agent-state") return f.route.POST(req);
    if (pathname.includes("browser")) {
      browserRequests.push(await req.json());
      return Response.json({ matched: true });
    }
    return Response.json({ waitingForUser: false });
  });
  const options = { auditCall: false, context: f.context };
  const timer = await f.gateway.dispatchGatewayTool("wait", { durationMs: 1000 }, options);
  const result = JSON.parse(timer.content[0].text!);
  assert.equal(result.waitedMs, 1000);
  assert.ok(Number.isFinite(Date.parse(result.waitingUntil)));
  const dom = await f.gateway.dispatchGatewayTool("browser_wait_for", { selector: "#ready", timeout_ms: 1250 }, options);
  assert.ok(!dom.isError, JSON.stringify(dom));
  assert.equal(browserRequests[0]?.action, "wait_for");
  assert.equal(browserRequests[0]?.selector, "#ready");
  assert.equal(browserRequests[0]?.timeoutMs, 1250);
});

test("losing the active lease cancels an in-flight wait without changing the child", async () => {
  const f = await fixture;
  const child = f.child();
  const waiting = f.request({ event: "subagent.terminal", targetId: child.id, timeoutMs: 3000 });
  await delay(35);
  f.sqlite.getDatabase().prepare("DELETE FROM job_leases WHERE job_id = ?").run(f.context.jobId);
  const response = await waiting;
  assert.equal(response.status, 200);
  assert.equal((await response.json()).outcome, "cancelled");
  assert.equal(f.jobs.getJob(child.id)?.status, "queued");
});

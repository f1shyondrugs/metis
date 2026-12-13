import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import { DatabaseSync } from "node:sqlite";

const root = mkdtempSync(path.join(os.tmpdir(), "metis-oauth-lifecycle-"));
Object.assign(process.env, {
  CHAT_DATA_DIR: root, CHAT_DB_PATH: path.join(root, "chat.sqlite"),
  AI_CHAT_ROOT: root, AGENT_CWD: root, AI_CHAT_SECRETS_KEY: "cd".repeat(32),
});
after(() => rmSync(root, { recursive: true, force: true }));

async function fixture() {
  const [connections, flows, errors, { getDatabase }] = await Promise.all([
    import("../server/providers/provider-connections"),
    import("../server/providers/oauth-flows"),
    import("../server/providers/oauth-errors"),
    import("../server/db/sqlite"),
  ]);
  const db = getDatabase();
  const stamp = new Date().toISOString();
  function user() {
    const id = randomUUID();
    db.prepare("INSERT INTO users(id,username,password_hash,created_at) VALUES(?,?,?,?)").run(id, id, "unused", stamp);
    const token = randomUUID();
    db.prepare("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)")
      .run(createHash("sha256").update(token).digest("hex"), id, "2099-01-01T00:00:00.000Z");
    return { id, token };
  }
  function flow(owner: string, providerKey = "claude-code") {
    const connection = connections.upsertProviderConnection(owner, {
      providerKey, slug: `${providerKey}-oauth`, label: "OAuth", authType: "oauth",
    })!;
    return flows.createOAuthFlow({ ownerId: owner, connectionId: connection.id, providerKey });
  }
  return { ...flows, ...errors, db, user, flow };
}

test("raw library errors become actionable sentences without leaking details", async () => {
  const { classifyOAuthFailure } = await fixture();
  const busy = classifyOAuthFailure(new Error("listen EADDRINUSE: address already in use 127.0.0.1:53692"), "claude-code");
  assert.equal(busy.cause, "port-in-use");
  assert.match(busy.message, /callback port \(53692\)/);
  assert.doesNotMatch(busy.message, /EADDRINUSE|127\.0\.0\.1/);
  assert.equal(classifyOAuthFailure(new Error("OpenAI Codex OAuth requires localhost:1455 to be available."), "codex").cause, "port-in-use");
  assert.match(classifyOAuthFailure(new Error("OAuth code input timed out."), "claude-code").message, /within 5 minutes/);
  assert.equal(classifyOAuthFailure(new Error("OAuth flow was cancelled."), "claude-code").cause, "cancelled");
  assert.equal(classifyOAuthFailure(new Error("OAuth state mismatch"), "claude-code").cause, "state-mismatch");
  assert.equal(classifyOAuthFailure(new Error("Missing authorization code"), "claude-code").cause, "missing-code");
  const exchange = classifyOAuthFailure(
    new Error("Token exchange request failed. url=https://x.example/token; redirect_uri=http://localhost:53692/callback; status=400; body={\"error\":\"invalid_grant\"}"),
    "claude-code",
  );
  assert.equal(exchange.cause, "exchange-failed");
  assert.equal(exchange.httpStatus, 400);
  assert.doesNotMatch(exchange.message, /https?:|invalid_grant|localhost/);
  assert.equal(classifyOAuthFailure(new Error("database is locked"), "claude-code").cause, "database-busy");
  assert.equal(classifyOAuthFailure(new Error("x".repeat(900)), "claude-code").message.length, 300);
});

test("cancelling frees the flow once and a late progress callback cannot revive it", async () => {
  const f = await fixture();
  const owner = f.user();
  const stranger = f.user();
  const flow = f.flow(owner.id);
  f.updateOAuthFlow(flow.id, owner.id, { status: "awaiting_code", instructions: "Paste the address." });
  assert.equal(f.cancelOAuthFlow(flow.id, stranger.id), null, "another account cannot cancel it");
  assert.equal(f.getOAuthFlow(flow.id, owner.id)?.status, "awaiting_code");
  assert.equal(f.cancelOAuthFlow(flow.id, owner.id)?.status, "cancelled");
  assert.equal(f.cancelOAuthFlow(flow.id, owner.id), null, "an ended flow is not cancelled twice");
  f.updateOAuthFlow(flow.id, owner.id, { status: "awaiting_code" });
  f.submitOAuthManualCode(flow.id, owner.id, "pasted");
  assert.equal(f.getOAuthFlow(flow.id, owner.id)?.status, "cancelled", "terminal states are sticky");
  await assert.rejects(f.waitForOAuthManualCode(flow.id, owner.id), /cancelled/);
});

test("a fixed callback port serves one person at a time and a retry replaces only the own attempt", async () => {
  const f = await fixture();
  const first = f.user();
  const second = f.user();
  const flow = f.flow(first.id);
  f.registerActiveOAuthLogin(flow.id, first.id, "claude-code");

  const refused = f.reserveOAuthLogin("claude-code", second.id);
  assert.equal(refused.ok, false);
  if (!refused.ok) {
    assert.match(refused.message, /Someone else is signing in/);
    assert.ok(refused.retryAfterSeconds > 0 && refused.retryAfterSeconds <= 300);
  }
  assert.equal(f.getOAuthFlow(flow.id, first.id)?.status, "starting", "a refused request must not touch the other person's sign-in");

  const retry = f.reserveOAuthLogin("claude-code", first.id);
  assert.deepEqual(retry, { ok: true, cancelledOwn: 1, waitMs: 700 });
  assert.equal(f.getOAuthFlow(flow.id, first.id)?.status, "cancelled");

  f.releaseActiveOAuthLogin(flow.id);
  assert.equal(f.reserveOAuthLogin("claude-code", second.id).ok, true, "free again after the login ended");

  // Providers without a fixed port never block each other (Codex uses the device flow).
  f.registerActiveOAuthLogin("codex-1", first.id, "codex");
  assert.equal(f.reserveOAuthLogin("codex", second.id).ok, true);
  f.releaseActiveOAuthLogin("codex-1");

  // A leaked registry entry cannot lock everyone out forever.
  f.registerActiveOAuthLogin("stale", first.id, "claude-code");
  assert.equal(f.reserveOAuthLogin("claude-code", second.id, Date.now() + 10 * 60_000).ok, true);
  f.releaseActiveOAuthLogin("stale");
});

test("the real outcome is stored even while the database is briefly locked", async () => {
  const f = await fixture();
  const owner = f.user();
  const flow = f.flow(owner.id);
  f.db.exec("PRAGMA busy_timeout = 0");
  const blocker = new DatabaseSync(path.join(root, "chat.sqlite"));
  blocker.exec("BEGIN IMMEDIATE");
  try {
    assert.throws(() => f.updateOAuthFlow(flow.id, owner.id, { status: "awaiting_code" }), /database is locked/);
    setTimeout(() => blocker.exec("ROLLBACK"), 150);
    const stored = await f.persistOAuthFlowResult(flow.id, owner.id, { status: "error", error: "The sign-in was not finished within 5 minutes." }, 20, 25);
    assert.equal(stored, true);
  } finally {
    try { blocker.exec("ROLLBACK"); } catch { /* released above */ }
    blocker.close();
    f.db.exec("PRAGMA busy_timeout = 10000");
  }
  const saved = f.getOAuthFlow(flow.id, owner.id);
  assert.equal(saved?.status, "error");
  assert.match(saved?.error ?? "", /within 5 minutes/, "a lock must never replace the real reason");
});

test("cancel and input routes only act on the caller's own flows and stay logged without secrets", async () => {
  const f = await fixture();
  const owner = f.user();
  const stranger = f.user();
  const cancelRoute = await import("../app/api/providers/oauth/cancel/route");
  const inputRoute = await import("../app/api/providers/oauth/input/route");
  const call = (handler: (request: Request) => Promise<Response>, token: string, body: unknown, url: string) =>
    handler(new Request(url, {
      method: "POST", headers: { cookie: "ai_chat_auth=" + token, "content-type": "application/json" }, body: JSON.stringify(body),
    }));

  const flow = f.flow(owner.id);
  f.updateOAuthFlow(flow.id, owner.id, { status: "awaiting_code" });

  assert.equal((await call(cancelRoute.POST, stranger.token, { flowId: flow.id }, "http://fixture/api/providers/oauth/cancel")).status, 404);
  assert.equal((await call(cancelRoute.POST, owner.token, {}, "http://fixture/api/providers/oauth/cancel")).status, 400);

  const submitted = await call(inputRoute.POST, owner.token, { flowId: flow.id, code: "http://localhost:53692/callback?code=SECRET-CODE&state=abc" }, "http://fixture/api/providers/oauth/input");
  assert.equal(submitted.status, 200);
  const logged = JSON.stringify(f.db.prepare("SELECT message, context FROM error_logs WHERE message LIKE 'OAuth%'").all());
  assert.match(logged, /OAuth code submitted/);
  assert.doesNotMatch(logged, /SECRET-CODE|state=abc/);

  const cancelled = await call(cancelRoute.POST, owner.token, { flowId: flow.id }, "http://fixture/api/providers/oauth/cancel");
  assert.equal(cancelled.status, 200);
  assert.equal((await cancelled.json()).flow.status, "cancelled");
  const again = await call(cancelRoute.POST, owner.token, { flowId: flow.id }, "http://fixture/api/providers/oauth/cancel");
  assert.equal(again.status, 200, "closing a dialog after the flow ended is harmless");

  const late = await call(inputRoute.POST, owner.token, { flowId: flow.id, code: "late" }, "http://fixture/api/providers/oauth/input");
  assert.equal(late.status, 409);
  assert.match((await late.json()).error, /has ended/);
  assert.match(JSON.stringify(f.db.prepare("SELECT message FROM error_logs").all()), /OAuth sign-in cancelled/);
});

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";

test("local Claude CLI picker uses authenticated, profile-scoped snapshots", async (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "metis-cli-picker-"));
  Object.assign(process.env, {
    AI_CHAT_ROOT: dir, AI_CHAT_INSTALL_DIR: dir, CHAT_DATA_DIR: dir, AGENT_CWD: dir,
    CHAT_DB_PATH: path.join(dir, "test.sqlite"), AI_CHAT_SECRETS_KEY: "ab".repeat(32),
    CHAT_PASSWORD: "", METIS_AI_BOOTSTRAP_PASSWORD: "", CHAT_LEGACY_HEADER_AUTH: "false",
  });
  const require = createRequire(import.meta.url);
  // Replace only the two CLI I/O calls before loading routes. Auth, cache,
  // refresh scheduling, SQL, permission filtering and model projection stay real.
  const row = (id: string) => ({ id, displayName: "Fixture " + id });
  const profiles = new Map<string, { owner: string; ids: string[]; error?: boolean }>();
  const calls: string[] = [];
  function profile(owner: string, id: string) {
    const p = profiles.get(id);
    assert.ok(p && owner === p.owner, "CLI invoked outside fixture profile");
    if (p.error) throw new Error("fixture subscription expired");
    return p;
  }
  function replace(module: string, patch: Record<string, unknown>) {
    const original = require(module);
    const entry = require.cache[require.resolve(module)]!;
    entry.exports = { ...original, ...patch };
    t.after(() => { entry.exports = original; });
  }
  replace("../server/providers/claude-code/cli-login", {
    testClaudeCliSubscription: async (owner: string, id: string) => { profile(owner, id); },
  });
  replace("../server/providers/claude-code/model-discovery", {
    discoverClaudeCliModels: async (owner: string, id: string) => {
      calls.push(id);
      return profile(owner, id).ids.map(row);
    },
  });
  const [auth, connections, access, picker, refresh, sqlite] = await Promise.all([
    import("../server/auth/auth"), import("../server/providers/provider-connections"),
    import("../server/providers/model-access"), import("../app/api/models/route"),
    import("../app/api/providers/[id]/discover/route"), import("../server/db/sqlite"),
  ]);
  const db = sqlite.getDatabase();
  t.after(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });
  const user = (name: string) => {
    const owner = auth.createUser(name, "fixture-password").id;
    access.ensureAllModelAccess(owner);
    return { owner, cookie: "ai_chat_auth=" + auth.authenticateUser(name, "fixture-password")!.token };
  };
  const add = (owner: string, slug: string, ids: string[]) => {
    const id = connections.upsertProviderConnection(owner, {
      providerKey: "claude-code", authType: "local", enabled: true, slug, label: slug,
    })!.id;
    connections.markProviderConnection(id, owner, { ok: true });
    profiles.set(id, { owner, ids });
    return id;
  };
  const key = (id: string, model: string) => `claude-code:${id}:${model}`;
  const request = (cookie?: string) => new Request("https://fixture.test/api/models", {
    headers: cookie ? { cookie } : {},
  });
  const keys = async (cookie: string) => {
    const res = await picker.GET(request(cookie));
    assert.equal(res.status, 200);
    const body = await res.json();
    return body.models.map((m: { id: string }) => m.id).sort();
  };
  const post = (cookie: string, id: string) => refresh.POST(new Request(
    "https://fixture.test/api/providers/" + id + "/discover", { method: "POST", headers: { cookie } },
  ), { params: Promise.resolve({ id }) });

  await t.test("cold discovery, fresh snapshot reuse, second profile and owner isolation", async () => {
    const a = user("cli-picker-a"), b = user("cli-picker-b");
    const cold = add(a.owner, "cold", ["new"]), warm = add(a.owner, "warm", ["not-cached"]);
    const foreign = add(b.owner, "foreign", ["private"]);
    connections.saveProviderModels(warm, [row("cached")], "claude-cli");
    assert.equal((await picker.GET(request())).status, 401);
    assert.equal((await post(a.cookie, foreign)).status, 404);
    assert.deepEqual(calls, []);
    const expected = [key(cold, "new"), key(warm, "cached")].sort();
    assert.deepEqual(await keys(a.cookie), expected);
    assert.deepEqual(await keys(a.cookie), expected);
    assert.deepEqual(calls, [cold]);
    assert.equal(access.isModelAllowed(a.owner, key(warm, "cached")), true);
    assert.equal(access.isModelAllowed(a.owner, key(cold, "cached")), false);
    assert.deepEqual(await keys(b.cookie), [key(foreign, "private")]);
    assert.equal(access.isModelAllowed(a.owner, key(foreign, "private")), false);
    assert.deepEqual(calls, [cold, foreign]);
  });

  await t.test("checking sign-in immediately replaces a previous subscription's model list", async () => {
    const { owner, cookie } = user("cli-picker-recheck");
    const id = add(owner, "changed", ["now-available"]);
    connections.saveProviderModels(id, [row("formerly-available")], "claude-cli");
    const route = await import("../app/api/providers/[id]/test/route");
    assert.equal((await route.POST(request(cookie), { params: Promise.resolve({id}) })).status, 200);
    assert.deepEqual(await keys(cookie), [key(id, "now-available")]);
    assert.equal(access.isModelAllowed(owner, key(id, "formerly-available")), false);
  });

  await t.test("legacy rows are not membership; explicit empty refresh revokes old model", async () => {
    const { owner, cookie } = user("cli-picker-legacy");
    const id = add(owner, "legacy", ["replacement"]);
    connections.saveProviderModels(id, [row("old")]);
    assert.equal(access.isModelAllowed(owner, key(id, "old")), false);
    assert.deepEqual(await keys(cookie), [key(id, "replacement")]);
    profiles.get(id)!.ids = [];
    assert.equal((await post(cookie, id)).status, 200);
    assert.deepEqual(await keys(cookie), []);
    assert.equal(access.isModelAllowed(owner, key(id, "replacement")), false);
  });

  await t.test("a discovered model without permission is not selectable", async () => {
    const { owner, cookie } = user("cli-picker-restricted");
    const id = add(owner, "restricted", []);
    connections.saveProviderModels(id, [row("granted"), row("denied")], "claude-cli");
    db.prepare("DELETE FROM user_model_permissions WHERE user_id = ?").run(owner);
    db.prepare("INSERT INTO user_model_permissions (user_id, model_id, created_at) VALUES (?, ?, ?)")
      .run(owner, key(id, "granted"), new Date().toISOString());
    assert.deepEqual(await keys(cookie), [key(id, "granted")]);
    assert.equal(access.isModelAllowed(owner, key(id, "granted")), true);
    assert.equal(access.isModelAllowed(owner, key(id, "unknown")), false);
    assert.equal(access.isModelAllowed(owner, key(id, "denied")), false);
  });

  await t.test("auth error refuses even a marked row and a wildcard grant", async () => {
    const { owner, cookie } = user("cli-picker-expired");
    const id = add(owner, "expired", ["known"]);
    connections.saveProviderModels(id, [row("known")], "claude-cli");
    profiles.get(id)!.error = true;
    const failure = await post(cookie, id);
    assert.equal(failure.status, 400);
    // Keep an otherwise valid row to isolate the auth gate from cache eviction.
    connections.saveProviderModels(id, [row("known")], "claude-cli");
    assert.deepEqual(await keys(cookie), []);
    assert.equal(access.isModelAllowed(owner, key(id, "known")), false);
  });
});

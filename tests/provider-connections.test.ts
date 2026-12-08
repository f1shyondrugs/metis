import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";

const root = mkdtempSync(path.join(os.tmpdir(), "metis-provider-connections-"));
Object.assign(process.env, {
  CHAT_DATA_DIR: root, CHAT_DB_PATH: path.join(root, "chat.sqlite"),
  AI_CHAT_ROOT: root, AGENT_CWD: root, AI_CHAT_SECRETS_KEY: "00".repeat(32),
  CHAT_PASSWORD: "", METIS_AI_BOOTSTRAP_PASSWORD: "", CHAT_LEGACY_HEADER_AUTH: "false",
});
after(() => rmSync(root, { recursive: true, force: true }));

async function fixture() {
  const connections = await import("../server/providers/provider-connections");
  const { getDatabase } = await import("../server/db/sqlite");
  const ownerId = randomUUID();
  getDatabase().prepare("INSERT INTO users (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)")
    .run(ownerId, ownerId, "unused", new Date().toISOString());
  const token = randomUUID();
  getDatabase().prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)")
    .run(createHash("sha256").update(token).digest("hex"), ownerId, new Date(Date.now() + 60_000).toISOString());
  return { ...connections, ownerId, token };
}
function request(token: string, body: unknown, method = "POST") {
  return new Request("http://localhost/api/providers", {
    method, headers: { cookie: "ai_chat_auth=" + token, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}
const input = { providerKey: "codex", slug: "codex-main", label: "Personal", authType: "api_key" as const };

test("providers with multi-account authentication create independent accounts for repeated slugs", async () => {
  const f = await fixture();
  const { listProviderDefinitions } = await import("../server/providers/registry");
  for (const provider of listProviderDefinitions()) {
    for (const authType of provider.authTypes) {
      if (provider.key === "claude-code" && authType === "local") continue;
      const data = { ...input, providerKey: provider.key, slug: provider.key + "-account", authType };
      const first = f.upsertProviderConnection(f.ownerId, { ...data, secret: "fixture-first" })!;
      const second = f.upsertProviderConnection(f.ownerId, { ...data, label: "Work", secret: "fixture-second" })!;
      assert.notEqual(first.id, second.id, provider.key + "/" + authType);
      assert.notEqual(first.slug, second.slug);
      assert.equal(f.getProviderConnection(first.id, f.ownerId)?.label, "Personal");
      assert.equal(f.getProviderConnectionSecret(first.id, f.ownerId)?.secret, "fixture-first");
      assert.equal(f.getProviderConnectionSecret(second.id, f.ownerId)?.secret, "fixture-second");
    }
  }
});

test("official Claude CLI permits multiple connections per owner without overwriting existing OAuth", async () => {
  const account = await fixture();
  const other = await fixture();
  const data = { providerKey: "claude-code", slug: "claude-cli", label: "Official CLI", authType: "local" as const };
  const existing = account.upsertProviderConnection(account.ownerId, { ...data, authType: "oauth", secret: "fixture-oauth" })!;
  const local = account.upsertProviderConnection(account.ownerId, data)!;
  assert.notEqual(local.id, existing.id);
  assert.notEqual(local.slug, existing.slug);
  assert.equal(local.hasSecret, false);
  assert.equal(account.findActiveConnection(account.ownerId, "claude-code")?.id, existing.id);
  const second = account.upsertProviderConnection(account.ownerId, { ...data, label: "Work" })!;
  assert.notEqual(second.id, local.id);
  assert.notEqual(second.slug, local.slug);
  assert.equal(second.hasSecret, false);
  assert.equal(account.updateProviderConnection(second.id, account.ownerId, { label: "Work renamed" })?.id, second.id);
  assert.notEqual(other.upsertProviderConnection(other.ownerId, data)?.id, local.id);
  assert.throws(() => other.upsertProviderConnection(other.ownerId, { ...data, id: local.id }), /not found/);
  assert.throws(() => account.upsertProviderConnection(account.ownerId, { ...data, id: existing.id }), /separate connection/);
  assert.throws(() => account.upsertProviderConnection(account.ownerId, { ...data, id: local.id, authType: "oauth" }), /separate connection/);
  assert.throws(() => account.updateProviderConnection(local.id, account.ownerId, { secret: "fixture-key" }), /not accepted/);
  assert.throws(() => account.updateProviderConnection(local.id, account.ownerId, { config: { binaryPath: "/tmp/fixture" } }), /not accepted/);
  assert.equal(account.getProviderConnectionSecret(existing.id, account.ownerId)?.secret, "fixture-oauth");
});

test("a draft CLI account can be retried in settings but exposes no chat models until verified", async () => {
  const f = await fixture();
  const c = f.upsertProviderConnection(f.ownerId, { providerKey: "claude-code", authType: "local", label: "Pending", slug: "pending-cli" })!;
  const { providerModelsForConnection } = await import("../server/providers/discovery");
  f.saveProviderModels(c.id, [{ id: "fixture-model", displayName: "Fixture model" }], "claude-cli");
  const models = () => providerModelsForConnection(f.getProviderConnection(c.id, f.ownerId)!).map(m => m.id);
  assert.ok(f.listChatProviderConnections(f.ownerId).some(item => item.id === c.id));
  assert.deepEqual(models(), []);
  assert.equal(f.findActiveConnection(f.ownerId, "claude-code"), null);
  f.markProviderConnection(c.id, f.ownerId, { ok: true });
  assert.equal(f.findActiveConnection(f.ownerId, "claude-code")?.id, c.id);
  assert.ok(models().includes("fixture-model"));
  f.updateProviderConnection(c.id, f.ownerId, { label: "Renamed" });
  assert.ok(models().includes("fixture-model"));
  f.markProviderConnection(c.id, f.ownerId, { ok: false, error: "Signed out" });
  assert.deepEqual(models(), []);
  assert.equal(f.findActiveConnection(f.ownerId, "claude-code"), null);
});

test("browser sign-in hand-off is owner-bound and optional; it never exposes secrets", async () => {
  const account = await fixture();
  const other = await fixture();
  const { GET, POST } = await import("../app/api/providers/[id]/claude-cli-sign-in/route");
  const { claudeCliSignInUrl } = await import("../server/providers/claude-code/cli-sign-in");
  const input = { providerKey: "claude-code", slug: "cli-work", label: "Work", authType: "local" as const };
  const cli = account.upsertProviderConnection(account.ownerId, input)!;
  const personal = account.upsertProviderConnection(account.ownerId, { ...input, label: "Personal" })!;
  const oauth = account.upsertProviderConnection(account.ownerId, { ...input, authType: "oauth", secret: "fixture-oauth" })!;
  const invoke = (id: string, token?: string) => GET(new Request("http://localhost/api/providers", {
    headers: token ? { cookie: "ai_chat_auth=" + token } : {},
  }), { params: Promise.resolve({ id }) });
  const previous = process.env.METIS_CLAUDE_CLI_SIGN_IN_URL;
  const isolation = process.env.METIS_NATIVE_ISOLATION;
  process.env.METIS_NATIVE_ISOLATION = "0";
  try {
    // Exercise explicit legacy enrollment, independent of any installed socket on this host.
    process.env.METIS_CLAUDE_CLI_SIGN_IN_URL = "https://legacy.fixture.invalid";
    const unavailable = { available: false, reason: "Claude CLI enrollment requires Linux with native isolation enabled." };
    assert.deepEqual(await (await invoke(cli.id, account.token)).json(), unavailable);
    const providers = await import("../app/api/providers/route");
    assert.deepEqual((await (await providers.GET(request(account.token, undefined, "GET"))).json()).claudeCliEnrollment, unavailable);
    const before = account.listProviderConnections(account.ownerId);
    assert.equal((await providers.POST(request(account.token, { ...input, slug: "rejected" }))).status, 503);
    assert.deepEqual(account.listProviderConnections(account.ownerId), before);
    assert.equal((await invoke(cli.id, other.token)).status, 404);
    assert.equal((await invoke(cli.id)).status, 401);
    assert.equal((await invoke(oauth.id, account.token)).status, 404);
    const launch = (token: string, origin: string) => POST(new Request("http://localhost/api/providers", {
      method: "POST", headers: { cookie: "ai_chat_auth=" + token, origin },
    }), { params: Promise.resolve({ id: cli.id }) });
    assert.equal((await launch(account.token, "https://foreign.invalid")).status, 403);
    assert.equal((await launch(other.token, "http://localhost")).status, 404);
    assert.equal((await launch(account.token, "http://localhost")).status, 503);
    for (const invalid of ["http://enroll.invalid/login", "javascript:alert(1)", "https://u:p@enroll.invalid/login", "https://enroll.invalid/?token=test", "https://enroll.invalid/#data"]) {
      assert.equal(claudeCliSignInUrl(cli.id, invalid), null);
    }
    process.env.METIS_CLAUDE_CLI_SIGN_IN_URL = "https://setup.fixture.invalid/enroll";
    for (const expected of [cli, personal]) {
      const response = await invoke(expected.id, account.token);
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("cache-control"), "private, no-store");
      assert.deepEqual(await response.json(), unavailable);
      assert.equal(claudeCliSignInUrl(expected.id), "https://setup.fixture.invalid/enroll?connection=" + expected.id);
    }
  } finally {
    if (isolation === undefined) delete process.env.METIS_NATIVE_ISOLATION;
    else process.env.METIS_NATIVE_ISOLATION = isolation;
    if (previous === undefined) delete process.env.METIS_CLAUDE_CLI_SIGN_IN_URL;
    else process.env.METIS_CLAUDE_CLI_SIGN_IN_URL = previous;
  }
});

test("starting another pending OAuth account leaves an existing account visible and intact", async () => {
  const f = await fixture();
  for (const providerKey of ["codex", "claude-code", "antigravity"]) {
    const data = { ...input, providerKey, slug: providerKey + "-oauth", authType: "oauth" as const };
    const existing = f.upsertProviderConnection(f.ownerId, { ...data, secret: "fixture-oauth" })!;
    const pending = f.upsertProviderConnection(f.ownerId, { ...data, config: { pendingOAuthFlow: true } })!;
    assert.notEqual(existing.id, pending.id);
    assert.ok(f.listProviderConnections(f.ownerId).some(c => c.id === existing.id));
    assert.ok(!f.listProviderConnections(f.ownerId).some(c => c.id === pending.id));
    f.updateProviderConnection(pending.id, f.ownerId, { secret: "fixture-new-oauth", config: {} });
    assert.equal(f.getProviderConnectionSecret(existing.id, f.ownerId)?.secret, "fixture-oauth");
    assert.equal(f.getProviderConnectionSecret(pending.id, f.ownerId)?.secret, "fixture-new-oauth");
  }
});

test("an explicit foreign or unknown id cannot create or overwrite an account", async () => {
  const first = await fixture();
  const other = await fixture();
  const saved = first.upsertProviderConnection(first.ownerId, { ...input, secret: "fixture-owned" })!;
  assert.throws(() => other.upsertProviderConnection(other.ownerId, { ...input, id: saved.id, label: "Overwrite" }), /not found/i);
  assert.equal(first.getProviderConnection(saved.id, first.ownerId)?.label, "Personal");
  assert.equal(first.getProviderConnectionSecret(saved.id, first.ownerId)?.secret, "fixture-owned");
  assert.throws(() => first.upsertProviderConnection(first.ownerId, { ...input, id: randomUUID() }), /not found/i);
});

test("renaming and explicit updates retain the account id, credential and discovered models", async () => {
  const f = await fixture();
  const first = f.upsertProviderConnection(f.ownerId, { ...input, secret: "fixture-personal" })!;
  const second = f.upsertProviderConnection(f.ownerId, { ...input, slug: "codex-work", label: "Work", secret: "fixture-work" })!;
  f.saveProviderModels(first.id, [{ id: "fixture-model", displayName: "Fixture" }]);
  const renamed = f.updateProviderConnection(first.id, f.ownerId, { label: second.label })!;
  assert.equal(renamed.id, first.id);
  assert.equal(renamed.slug, first.slug);
  const updated = f.upsertProviderConnection(f.ownerId, { ...input, id: first.id, label: "Renamed" })!;
  assert.equal(updated.id, first.id);
  assert.equal(updated.createdAt, first.createdAt);
  assert.equal(f.getProviderConnectionSecret(first.id, f.ownerId)?.secret, "fixture-personal");
  assert.equal(f.getProviderConnectionSecret(second.id, f.ownerId)?.secret, "fixture-work");
  assert.equal(f.listProviderModels(first.id)[0]?.id, "fixture-model");
});

test("slug collisions remain bounded and scoped to the owner", async () => {
  const f = await fixture();
  const other = await fixture();
  const slug = "a".repeat(64);
  const first = f.upsertProviderConnection(f.ownerId, { ...input, slug })!;
  const second = f.upsertProviderConnection(f.ownerId, { ...input, slug })!;
  const third = f.upsertProviderConnection(f.ownerId, { ...input, slug })!;
  assert.equal(first.slug, slug);
  assert.equal(second.slug, "a".repeat(62) + "-2");
  assert.equal(third.slug, "a".repeat(62) + "-3");
  assert.equal(f.upsertProviderConnection(other.ownerId, { ...input, slug })?.slug, slug);
});

test("provider API creates separate accounts and rejects foreign-id updates", async () => {
  const f = await fixture();
  const other = await fixture();
  const collection = await import("../app/api/providers/route");
  const item = await import("../app/api/providers/[id]/route");
  const firstResponse = await collection.POST(request(f.token, { ...input, secret: "fixture-api" }));
  assert.equal(firstResponse.status, 201);
  const first = (await firstResponse.json()).connection;
  const secondResponse = await collection.POST(request(f.token, input));
  assert.equal(secondResponse.status, 201);
  const second = (await secondResponse.json()).connection;
  assert.notEqual(first.id, second.id);
  const rename = await item.PATCH(request(f.token, { label: "Renamed" }, "PATCH"), { params: Promise.resolve({ id: first.id }) });
  assert.equal(rename.status, 200);
  assert.equal((await rename.json()).connection.id, first.id);
  assert.equal((await collection.POST(request(other.token, { ...input, id: first.id }))).status, 400);
  assert.equal((await item.PATCH(request(other.token, { label: "Foreign" }, "PATCH"), { params: Promise.resolve({ id: first.id }) })).status, 404);
  assert.equal(f.getProviderConnection(first.id, f.ownerId)?.label, "Renamed");
  assert.equal(f.getProviderConnectionSecret(first.id, f.ownerId)?.secret, "fixture-api");
  assert.equal((await collection.POST(request("", input))).status, 401);
});

test("voice credential saves explicitly update their account without replacing a chat account", async () => {
  const f = await fixture();
  const voice = await import("../app/api/voice/credentials/route");
  const chat = f.upsertProviderConnection(f.ownerId, { ...input, providerKey: "openai", slug: "voice-openai", secret: "fixture-chat", config: { purpose: "chat" } })!;
  const first = await voice.POST(request(f.token, { provider: "openai", apiKey: "fixture-voice-1" }));
  assert.equal(first.status, 200);
  const id = (await first.json()).connectionId;
  const second = await voice.POST(request(f.token, { provider: "openai", apiKey: "fixture-voice-2" }));
  assert.equal(second.status, 200);
  assert.equal((await second.json()).connectionId, id);
  assert.notEqual(id, chat.id);
  assert.equal(f.getProviderConnectionSecret(id, f.ownerId)?.secret, "fixture-voice-2");
  assert.equal(f.getProviderConnectionSecret(chat.id, f.ownerId)?.secret, "fixture-chat");
});

test("connection model keys resolve the selected account after renaming", async () => {
  const f = await fixture();
  const { modelKey, parseModelKey } = await import("../shared/model-picker/types");
  const accounts = [0, 1].map(index => f.upsertProviderConnection(f.ownerId, { ...input, slug: "routing-" + index, secret: "fixture-" + index })!);
  for (const [index, account] of accounts.entries()) {
    const key = modelKey("codex", "fixture-model", account.id);
    f.updateProviderConnection(account.id, f.ownerId, { label: "Same name" });
    const parsed = parseModelKey(key);
    assert.equal(parsed.connectionId, account.id);
    assert.equal(f.getProviderConnectionSecret(parsed.connectionId!, f.ownerId)?.secret, "fixture-" + index);
    assert.equal(f.getProviderConnection(parsed.connectionId!, "foreign-owner"), null);
  }
});

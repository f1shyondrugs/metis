import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, chmodSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import test, { after } from "node:test";

const root = mkdtempSync(path.join(os.tmpdir(), "metis-managed-runtime-"));
const fakeBin = path.join(root, "bin");
const attempts = path.join(root, "installs");
const fixture = path.join(root, "versions.json");
const releases: Record<string, string> = {
  "@openai/codex": "1.2.3",
  "@openai/codex-sdk": "0.156.2",
};
mkdirSync(fakeBin);
writeFileSync(fixture, JSON.stringify(releases));
writeFileSync(attempts, "");
const npm = path.join(fakeBin, "npm");
writeFileSync(npm, `#!${process.execPath}
const fs=require("node:fs"), path=require("node:path");
const args=process.argv.slice(2);
const active=JSON.parse(fs.readFileSync(${JSON.stringify(fixture)},"utf8"));
if (process.env.FIXTURE_SECRET || args[args.indexOf("--userconfig")+1] === args[args.indexOf("--globalconfig")+1]) process.exit(91);
const command=args.includes("install") ? "install" : "view";
const spec=args[command==="install"?args.length-1:args.indexOf("view")+1];
const offset=spec.lastIndexOf("@"), pkg=spec.slice(0,offset);
if(command==="view"){console.log(JSON.stringify(active[pkg]));process.exit();}
if(!args.includes("--ignore-scripts"))process.exit(92);
const version=spec.slice(offset+1), target=args[args.indexOf("--prefix")+1];
fs.appendFileSync(${JSON.stringify(attempts)},pkg+"@"+version+"\\n");
const dir=path.join(target,"node_modules",pkg);
fs.mkdirSync(dir,{recursive:true});
if(pkg==="@openai/codex-sdk"){
 fs.writeFileSync(path.join(dir,"package.json"),JSON.stringify({name:pkg,version,type:"module",exports:{import:"./index.mjs"}}));
 fs.writeFileSync(path.join(dir,"index.mjs"),version.endsWith(".9") ? "export const Broken=true;" : "export const Codex={version:"+JSON.stringify(version)+"};");
}else{
 fs.writeFileSync(path.join(dir,"package.json"),JSON.stringify({name:pkg,version}));
 const bin=path.join(target,"node_modules",".bin");fs.mkdirSync(bin);
 fs.writeFileSync(path.join(bin,"codex"),"#!/bin/sh\\nprintf '%s\\\\n' "+JSON.stringify(version)+"\\n");
 fs.chmodSync(path.join(bin,"codex"),0o755);
}
setTimeout(()=>{},700);
`);
chmodSync(npm, 0o755);
const bundledRoot = path.join(root, "app");
const bundledSdk = path.join(bundledRoot, "node_modules", "@openai", "codex-sdk");
mkdirSync(bundledSdk, { recursive: true });
writeFileSync(path.join(bundledSdk, "package.json"), JSON.stringify({ version: "0.156.1" }));
const beforePath = process.env.PATH;
Object.assign(process.env, {
  AI_CHAT_ROOT: bundledRoot,
  CHAT_DATA_DIR: path.join(root, "data"),
  CHAT_DB_PATH: path.join(root, "data", "chat.sqlite"),
  PATH: fakeBin, // Model a fresh host, even if the developer's host already has Codex.
  FIXTURE_SECRET: "must-not-reach-child",
});
after(() => {
  process.env.PATH = beforePath;
  delete process.env.FIXTURE_SECRET;
  rmSync(root, { recursive: true, force: true });
});

test("configured providers install on demand, waiters see the install, and unused runtimes stay absent", { skip: process.platform === "win32" }, async () => {
  const { getDatabase } = await import("../server/db/sqlite");
  const { upsertProviderConnection } = await import("../server/providers/provider-connections");
  const { runtimeAutoUpdate, managedRuntimeStatus, prepareProviderRuntimes, refreshConfiguredProviderRuntimes } =
    await import("../server/providers/runtime-updates");
  const { activeManagedRuntime } = await import("../server/providers/managed-cli");
  assert.equal(runtimeAutoUpdate("codex"), true);
  assert.equal(activeManagedRuntime("codex"), null);
  const { setRuntimeAutoUpdate } = await import("../server/providers/runtime-updates");
  await setRuntimeAutoUpdate("codex-sdk", false);
  const ownerId = "fixture-owner";
  getDatabase().prepare("INSERT INTO users (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)")
    .run(ownerId, ownerId, "unused", new Date().toISOString());
  upsertProviderConnection(ownerId, { providerKey: "codex", authType: "api_key", slug: "fixture-codex", label: "Fixture Codex" });
  upsertProviderConnection(ownerId, { providerKey: "cursor", authType: "api_key", slug: "disabled-cursor", label: "Disabled", enabled: false });
  upsertProviderConnection(ownerId, { providerKey: "claude-code", authType: "oauth", slug: "pending-claude", label: "Pending", config: { pendingOAuthFlow: true } });
  const queuedInstall = refreshConfiguredProviderRuntimes();
  for (let tries = 0; tries < 40 && !managedRuntimeStatus("codex").phase; tries++) await sleep(20);
  assert.equal(managedRuntimeStatus("codex").phase, "installing_runtime");
  const observed: string[] = [];
  await Promise.all([queuedInstall, prepareProviderRuntimes("codex", { onPhase: (phase, name) => observed.push(phase + ":" + name) })]);
  assert.deepEqual(observed, ["installing_runtime:Codex CLI"]);
  assert.equal(activeManagedRuntime("codex")?.version, "1.2.3");
  assert.equal(activeManagedRuntime("opencode"), null);
  assert.equal(activeManagedRuntime("cursor-sdk"), null);
  assert.equal(activeManagedRuntime("claude"), null);
  assert.equal(readFileSync(attempts, "utf8").trim(), "@openai/codex@1.2.3");
});

test("SDK releases are checked before activation, ABI breaks are refused and manual update keeps opt-out", { skip: process.platform === "win32" }, async () => {
  const { installProviderRuntime, runtimeAutoUpdate, setRuntimeAutoUpdate, prepareProviderRuntimes } =
    await import("../server/providers/runtime-updates");
  const { activeManagedRuntime, loadManagedProviderSdk, runtimeCompatibility } = await import("../server/providers/managed-cli");
  assert.equal(runtimeCompatibility("codex-sdk", "0.156.1", "0.157.0"), false);
  assert.equal(runtimeCompatibility("codex-sdk", "0.156.1", "0.156.2"), true);
  await installProviderRuntime("codex-sdk");
  const old = activeManagedRuntime("codex-sdk");
  assert.equal(old?.version, "0.156.2");
  const sdk = await loadManagedProviderSdk("codex-sdk", async () => ({ Codex: { version: "bundled" } }));
  assert.equal(sdk.Codex.version, "0.156.2");

  await setRuntimeAutoUpdate("codex-sdk", false);
  await assert.rejects(installProviderRuntime("codex-sdk", "0.157.0"), /compatible/);
  releases["@openai/codex-sdk"] = "0.156.9";
  writeFileSync(fixture, JSON.stringify(releases));
  await assert.rejects(installProviderRuntime("codex-sdk"), /Required SDK export/);
  assert.deepEqual(activeManagedRuntime("codex-sdk"), old);
  assert.equal(runtimeAutoUpdate("codex-sdk"), false);

  releases["@openai/codex-sdk"] = "0.156.3";
  writeFileSync(fixture, JSON.stringify(releases));
  await installProviderRuntime("codex-sdk");
  assert.equal(runtimeAutoUpdate("codex-sdk"), false);
  const next = activeManagedRuntime("codex-sdk");
  assert.equal(next?.version, "0.156.3");
  assert.notEqual(next?.root, old?.root);
  assert.match(readFileSync(old!.artifact, "utf8"), /0\.156\.2/);

  await setRuntimeAutoUpdate("codex", false);
  const before = readFileSync(attempts, "utf8");
  await prepareProviderRuntimes("codex");
  assert.equal(readFileSync(attempts, "utf8"), before);
});

test("global update switches require host administration and a trusted origin", async () => {
  const { getDatabase } = await import("../server/db/sqlite");
  const { PATCH } = await import("../app/api/providers/cli-versions/route");
  const { runtimeAutoUpdate } = await import("../server/providers/runtime-updates");
  function identity(admin: boolean) {
    const id = randomUUID(), token = randomUUID();
    const db = getDatabase();
    db.prepare("INSERT INTO users (id, username, password_hash, is_admin, created_at) VALUES (?, ?, ?, ?, ?)")
      .run(id, id, "unused", admin ? 1 : 0, new Date().toISOString());
    db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)")
      .run(createHash("sha256").update(token).digest("hex"), id, new Date(Date.now() + 60_000).toISOString());
    return token;
  }
  const admin = identity(true), member = identity(false);
  const edit = (token: string, origin: string, autoUpdate: boolean) => PATCH(new Request("http://localhost/api/providers/cli-versions", {
    method: "PATCH", headers: { cookie: "ai_chat_auth=" + token, origin, "Content-Type": "application/json" },
    body: JSON.stringify({ provider: "cursor-sdk", autoUpdate }),
  }));
  assert.equal(runtimeAutoUpdate("cursor-sdk"), true);
  assert.equal((await edit(member, "http://localhost", false)).status, 403);
  assert.equal((await edit(admin, "https://foreign.invalid", false)).status, 403);
  assert.equal(runtimeAutoUpdate("cursor-sdk"), true);
  assert.equal((await edit(admin, "http://localhost", false)).status, 200);
  assert.equal(runtimeAutoUpdate("cursor-sdk"), false);
  assert.equal((await edit(admin, "http://localhost", true)).status, 200);
  assert.equal(runtimeAutoUpdate("cursor-sdk"), true);
});

test("paused CLI providers keep saved connections but cannot be listed, selected or installed", async () => {
  const { getDatabase } = await import("../server/db/sqlite");
  const { GET: getProviders } = await import("../app/api/providers/route");
  const { GET: getModels } = await import("../app/api/models/route");
  const { GET: getVersions, PATCH: updateVersionPolicy } = await import("../app/api/providers/cli-versions/route");
  const { getProviderConnection, upsertProviderConnection } = await import("../server/providers/provider-connections");
  const { ensureAllModelAccess, isModelAllowed } = await import("../server/providers/model-access");
  const { modelKey } = await import("../shared/model-picker/types");
  const { installProviderRuntime, providerRuntimeIds, refreshConfiguredProviderRuntimes } =
    await import("../server/providers/runtime-updates");
  const id = randomUUID(), token = randomUUID(), now = new Date();
  const db = getDatabase();
  db.prepare("INSERT INTO users (id, username, password_hash, is_admin, created_at) VALUES (?, ?, ?, 1, ?)")
    .run(id, id, "unused", now.toISOString());
  db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)")
    .run(createHash("sha256").update(token).digest("hex"), id, new Date(now.getTime() + 60_000).toISOString());
  ensureAllModelAccess(id);
  const legacy = db.prepare(`INSERT INTO provider_connections
    (id, owner_id, provider_key, slug, label, auth_type, config, enabled, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, 'local', '{}', 1, ?, ?)`);
  for (const [providerKey, runtime] of [["grok-build", "grok"], ["opencode", "opencode"]] as const) {
    const savedId = randomUUID();
    legacy.run(savedId, id, providerKey, providerKey, providerKey, now.toISOString(), now.toISOString());
    assert.equal(getProviderConnection(savedId, id)?.enabled, true);
    assert.equal(isModelAllowed(id, modelKey(providerKey, providerKey, savedId)), false);
    assert.equal(isModelAllowed(id, modelKey(providerKey, providerKey)), false);
    assert.deepEqual(providerRuntimeIds(providerKey), []);
    assert.throws(() => installProviderRuntime(runtime), /temporarily unavailable/);
    assert.throws(() => upsertProviderConnection(id, {
      providerKey, authType: "local", slug: "new-provider", label: "New provider",
    }), /temporarily unavailable/);
    const blocked = await updateVersionPolicy(new Request("http://localhost/api/providers/cli-versions", {
      method: "PATCH", headers: { cookie: "ai_chat_auth=" + token, origin: "http://localhost", "Content-Type": "application/json" },
      body: JSON.stringify({ provider: runtime, autoUpdate: true }),
    }));
    assert.equal(blocked.status, 400);
  }
  const headers = { cookie: "ai_chat_auth=" + token };
  const providers = await (await getProviders(new Request("http://localhost/api/providers", { headers }))).json();
  assert.ok(providers.providers.some((provider: { key: string }) => provider.key === "xai"));
  assert.ok(!providers.providers.some((provider: { key: string }) => ["grok-build", "opencode"].includes(provider.key)));
  assert.deepEqual(providers.connections, []);
  const models = await (await getModels(new Request("http://localhost/api/models", { headers }))).json();
  assert.deepEqual(models.models, []);
  const versions = await (await getVersions(new Request("http://localhost/api/providers/cli-versions", { headers }))).json();
  assert.ok(!versions.versions.some((item: { id: string }) => ["grok", "opencode"].includes(item.id)));
  assert.ok(!Object.hasOwn(versions.latestVersions, "opencode") && !Object.hasOwn(versions.latestVersions, "grok"));
  const before = readFileSync(attempts, "utf8");
  await refreshConfiguredProviderRuntimes();
  assert.equal(readFileSync(attempts, "utf8"), before);
});

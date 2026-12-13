import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";

const root = mkdtempSync(path.join(os.tmpdir(), "metis-advanced-options-"));
Object.assign(process.env, {
  AI_CHAT_ROOT: root, CHAT_DATA_DIR: root, CHAT_DB_PATH: path.join(root, "fixture.sqlite"),
  AGENT_CWD: root, CHAT_PASSWORD: "", CHAT_LEGACY_HEADER_AUTH: "false",
  METIS_BROWSER_MAX_TABS: "2", AI_CHAT_PROVIDER_IDLE_MS: "120000",
  AI_CHAT_PROVIDER_TOOL_IDLE_MS: "300000", AI_CHAT_WORKER_POLL_MS: "500",
});
delete process.env.AI_CHAT_PROVIDER_BUFFERED_IDLE_MS;
const modules = Promise.all([
  import("../server/auth/auth"), import("../server/db/sqlite"), import("../app/api/admin/system/server-variables/route"),
  import("../server/settings/server-advanced-options"), import("../server/workspaces/browser-capacity"),
  import("../server/settings/feature-flags"), import("../server/providers/stream-guard"),
]);
after(async () => { (await modules)[1].getDatabase().close(); rmSync(root, { recursive: true, force: true }); });

test("advanced options are host-only, allowlisted, atomic and revisioned", async () => {
  const [auth, db, route, settings, browser, flags, streams] = await modules;
  const password = "synthetic-advanced-options-password";
  const host = auth.createUser("advanced-options-admin", password);
  const member = auth.createUser("advanced-options-member", password);
  db.getDatabase().prepare("UPDATE users SET is_admin=CASE WHEN id=? THEN 1 ELSE 0 END WHERE id IN (?,?)")
    .run(host.id, host.id, member.id);
  const cookie = (username: string) => "ai_chat_auth=" + auth.authenticateUser(username,password)!.token;
  const admin = cookie(host.username);
  const ordinary = cookie(member.username);
  const origin = "http://localhost";
  function req(method: string, who?: string, payload?: unknown, from: string | null = origin) {
    return new Request(origin + "/api/admin/system/server-variables", {
      method, ...(payload === undefined ? {} : {body: JSON.stringify(payload)}),
      headers: {"content-type": "application/json", ...(who?{cookie:who}:{}), ...(from?{origin:from}:{})},
    });
  }
  assert.equal((await route.GET(req("GET"))).status, 401);
  assert.equal((await route.GET(req("GET",ordinary))).status, 403);
  const defaults = await route.GET(req("GET",admin));
  assert.equal(defaults.headers.get("cache-control"), "private, no-store");
  const baseline = await defaults.json();
  assert.equal(baseline.revision, 0);
  assert.deepEqual(baseline.settings.browserTabs, {effective:2, source:"environment"});
  assert.deepEqual(baseline.settings.providerBufferedSeconds, {effective:120, source:"environment"});
  assert.deepEqual(baseline.settings.workerMemoryFreeFloorMb, {effective:1024, source:"default"});

  const patch = {
    revision:0, overrides: {
      browserTabs:1, pdfConcurrent:2, workerPollMs:750, workerMemoryMb:512, workerMemoryFreeFloorMb:2048, workerMaxJobSeconds:0,
      workerCrashRetries:0, providerIdleSeconds:240, providerBufferedSeconds:360, notes:false, browser:false,
    },
  };
  assert.equal((await route.PUT(req("PUT",ordinary,patch))).status, 403);
  assert.equal((await route.PUT(req("PUT",admin,patch,null))).status, 403);
  assert.equal((await route.PUT(req("PUT",admin,patch,"https://other.invalid"))).status, 403);
  for (const overrides of [
    {browserTabs:0}, {browserContexts:33}, {workerMaxJobSeconds:15}, {workerMemoryMb:63}, {workerMemoryFreeFloorMb:127},
    {workerCrashRetries:2.5}, {notes:"false"}, {NODE_OPTIONS:"test"}, {MCP_BEARER_TOKEN:"test"},
  ]) {
    assert.equal((await route.PUT(req("PUT",admin,{revision:0,overrides}))).status, 400);
  }
  assert.equal(settings.getAdvancedOptions().revision, 0);

  const ram = 1024 ** 3;
  const budget = new browser.BrowserBudget(async () => ({totalBytes:8*ram,availableBytes:6*ram,constraints:[]}));
  const tab1 = await budget.reserve("tab");
  const tab2 = await budget.reserve("tab");
  const saved = await route.PUT(req("PUT",admin,patch));
  assert.equal(saved.status, 200);
  assert.deepEqual((await saved.json()).settings.browserTabs, {effective:1,source:"override"});
  await assert.rejects(budget.reserve("tab"), {code:"browser_capacity"});
  tab1.release();
  await assert.rejects(budget.reserve("tab"), {code:"browser_capacity"}, "an existing reservation is not evicted");
  tab2.release();
  const next = await budget.reserve("tab");
  next.release();
  assert.equal(settings.workerAdvancedOptions().workerPollMs.effective, 750);
  assert.equal(settings.workerAdvancedOptions().workerMemoryMb.effective, 512);
  assert.equal(settings.workerAdvancedOptions().workerMemoryFreeFloorMb.effective, 2048);
  assert.equal(settings.workerAdvancedOptions().workerMemoryFreeFloorMb.source, "override");
  assert.equal(settings.workerAdvancedOptions().workerCrashRetries.effective, 0);
  assert.equal(settings.workerAdvancedOptions().workerMaxJobSeconds.effective, 0);
  assert.deepEqual(streams.providerIdleTimeouts("buffered", settings.providerAdvancedEnvironment()), {
    providerIdleMs:360_000, providerToolIdleMs:360_000,
  });
  assert.equal(flags.featureFlags().notes, false);
  assert.equal(flags.featureFlags({featureFlags:{browser:true}} as Parameters<typeof flags.featureFlags>[0]).browser, true);
  assert.equal((await route.PUT(req("PUT",admin,patch))).status, 409);

  const reset = await route.PUT(req("PUT",admin,{revision:1,overrides:{}}));
  assert.equal(reset.status, 200);
  assert.deepEqual((await reset.json()).settings.browserTabs, {effective:2,source:"environment"});
  assert.equal(settings.getAdvancedOptions().revision, 2);
  assert.equal(process.env.METIS_BROWSER_MAX_TABS, "2", "stored overrides do not write process.env");

  // Every change and every rejected save is traceable in the central log (names and values only, no secrets).
  const { queryErrorLogs } = await import("../server/runtime/error-logs");
  const logs = queryErrorLogs({ source: "api", limit: 50 }).filter((row) => row.context?.route === "admin/system/server-variables");
  const changed = logs.filter((row) => row.level === "info");
  assert.equal(changed.length, 2, "one entry for the save and one for the reset");
  const saveLog = changed.find((row) => row.context?.revision === 1)!;
  assert.equal(saveLog.userId, host.id);
  assert.match(saveLog.message, /workerMemoryFreeFloorMb automatic -> 2048/);
  assert.deepEqual((saveLog.context!.changes as Array<{ name: string; from: unknown; to: unknown }>).find((c) => c.name === "workerMemoryFreeFloorMb"),
    { name: "workerMemoryFreeFloorMb", from: null, to: 2048 });
  const resetLog = changed.find((row) => row.context?.revision === 2)!;
  assert.match(resetLog.message, /workerMemoryFreeFloorMb 2048 -> automatic/);
  const conflict = logs.filter((row) => row.level === "warn");
  assert.equal(conflict.length, 1);
  assert.match(conflict[0].message, /revision 0 is outdated \(current 1\)/);
});

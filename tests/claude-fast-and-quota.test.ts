import test, { after } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { claudeFastPromptGate, waitForClaudeFastReady } from "../server/providers/claude-code/fast-mode";

// The quota test writes to the SQLite database. Point every data location at a fresh temp root
// BEFORE any database-backed module is evaluated, so the test is hermetic and can never touch a real install.
const root = mkdtempSync(path.join(os.tmpdir(), "metis-claude-fast."));
Object.assign(process.env, {
  AI_CHAT_ROOT: root, AI_CHAT_INSTALL_DIR: root, CHAT_DATA_DIR: root,
  CHAT_DB_PATH: path.join(root, "chat.sqlite"), AGENT_CWD: root,
  AI_CHAT_SECRETS_KEY: "ab".repeat(32), CHAT_PASSWORD: "",
  METIS_AI_BOOTSTRAP_PASSWORD: "", CHAT_LEGACY_HEADER_AUTH: "false",
});
const databaseModules = Promise.all([
  import("../server/providers/claude-code/quota-window-events"),
  import("../server/db/sqlite"),
  import("../server/providers/provider-connections"),
]);
after(() => { try { rmSync(root, { recursive: true, force: true }); } catch { /* temp dir cleanup is best effort */ } });

test("Fast prompt stays unread until the real CLI confirms Fast Mode", async () => {
  const gate = claudeFastPromptGate("synthetic message");
  let sent = false;
  const prompt = gate.messages.next().then(result => { sent = !result.done; return result; });
  await Promise.resolve();
  assert.equal(sent, false);
  await waitForClaudeFastReady(Promise.resolve({ fast_mode_state: "on" }), new AbortController().signal);
  gate.release();
  assert.deepEqual((await prompt).value.message, { role: "user", content: "synthetic message" });
});

test("unsupported, cooldown and explicitly blocked Fast never release the prompt", async () => {
  for (const reply of [{}, { fast_mode_state: "off" }, { fast_mode_state: "cooldown" },
    { fast_mode_state: "on", fast_mode_disabled_reason: "extra_usage_disabled" }]) {
    const gate = claudeFastPromptGate("must not send");
    const prompt = gate.messages.next();
    try { await assert.rejects(waitForClaudeFastReady(Promise.resolve(reply), new AbortController().signal), /No prompt was sent/); }
    finally { gate.close(); }
    assert.equal((await prompt).done, true);
  }
  const controller = new AbortController();
  const waiting = waitForClaudeFastReady(new Promise(() => {}), controller.signal);
  controller.abort();
  await assert.rejects(waiting, /abort/i);
});

test("Claude stream records only genuine, unexpired reset windows for the exact CLI account", async () => {
  const [{ claudeQuotaWindowFromEvent, recentClaudeQuotaWindows, recordClaudeQuotaWindow }, { getDatabase },
    { updateProviderConnection, upsertProviderConnection }] = await databaseModules;
  assert(process.env.CHAT_DATA_DIR?.includes("metis-claude-fast."), "Run only with the isolated test data root");
  const owner = randomUUID();
  const other = randomUUID();
  const now = new Date();
  for (const id of [owner, other]) getDatabase().prepare("INSERT INTO users (id,username,password_hash,created_at) VALUES (?,?,?,?)")
      .run(id,id,"unused",now.toISOString());
  const local = upsertProviderConnection(owner, { providerKey:"claude-code", authType:"local", label:"Fixture", slug:"official" })!;
  const oauth = upsertProviderConnection(owner, { providerKey:"claude-code", authType:"oauth", label:"OAuth fixture", slug:"oauth" })!;
  const when = Math.ceil(now.getTime() / 1000) + 3600;
  const info = {status:"allowed", rateLimitType:"five_hour", resetsAt:when, utilization:0.23};
  const expected = { label: "5h", resetsAt: new Date(when * 1000).toISOString(), usedPercent:null };
  assert.deepEqual(claudeQuotaWindowFromEvent(info, now.getTime()), expected);
  assert.equal(claudeQuotaWindowFromEvent({...info, resetsAt:when-7200}, now.getTime()), null);
  assert.equal(claudeQuotaWindowFromEvent({...info, rateLimitType:"overage"}, now.getTime()), null);
  recordClaudeQuotaWindow(other,local.id,info);
  assert.deepEqual(recentClaudeQuotaWindows(owner,local.id), []);
  recordClaudeQuotaWindow(owner,local.id,info);
  recordClaudeQuotaWindow(owner,oauth.id,info);
  assert.deepEqual(recentClaudeQuotaWindows(owner,local.id), [expected]);
  assert.deepEqual(recentClaudeQuotaWindows(other,local.id), []);
  // Since 2faf0ed5 OAuth connections record rate-limit reset events like the official CLI account.
  assert.deepEqual(recentClaudeQuotaWindows(owner,oauth.id), [expected]);
  assert.deepEqual(recentClaudeQuotaWindows(other,oauth.id), []);
  assert.deepEqual(recentClaudeQuotaWindows(owner,local.id,when*1000), []);
  updateProviderConnection(local.id, owner, { enabled:false });
  assert.deepEqual(recentClaudeQuotaWindows(owner,local.id), []);
});

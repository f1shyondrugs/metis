import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { claudeFastPromptGate, waitForClaudeFastReady } from "../server/providers/claude-code/fast-mode";
import { claudeQuotaWindowFromEvent, recentClaudeQuotaWindows, recordClaudeQuotaWindow } from "../server/providers/claude-code/quota-window-events";
import { getDatabase } from "../server/db/sqlite";
import { updateProviderConnection, upsertProviderConnection } from "../server/providers/provider-connections";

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

test("Claude stream records only genuine, unexpired reset windows for the exact CLI account", () => {
  assert(process.env.CHAT_DATA_DIR?.includes("metis-claude-fast."), "Run only with the isolated release test data root");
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
  assert.deepEqual(recentClaudeQuotaWindows(owner,oauth.id), []);
  assert.deepEqual(recentClaudeQuotaWindows(owner,local.id,when*1000), []);
  updateProviderConnection(local.id, owner, { enabled:false });
  assert.deepEqual(recentClaudeQuotaWindows(owner,local.id), []);
});

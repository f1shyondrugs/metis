import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";

const root = mkdtempSync(path.join(os.tmpdir(), "metis-claude-cli-test-"));
Object.assign(process.env, {
  AI_CHAT_ROOT: process.cwd(),
  CHAT_DATA_DIR: path.join(root, "data"),
  AGENT_CWD: path.join(root, "workspace"),
});
after(() => rmSync(root, { force: true, recursive: true }));

test("CLI auth status accepts only the expected active first-party subscription", async () => {
  const { claudeCliSubscriptionStatus } = await import("../server/providers/claude-code/cli-login");
  const profile = path.join(root, "profile");
  const now = Date.parse("2026-12-03T08:00:00Z");
  const active = { loggedIn: true, authMethod: "claude.ai", apiProvider: "firstParty", configDirectory: profile };
  const check = (status: object) => claudeCliSubscriptionStatus(JSON.stringify(status), profile, now);
  assert.equal(check(active), true);
  assert.equal(check({ ...active, loginExpiresAt: "2026-12-04T08:00:00Z" }), true);
  assert.equal(check({ ...active, loginExpiresAt: now - 1 }), false);
  assert.equal(check({ ...active, loginExpiresAt: "not-an-expiry" }), false);
  assert.equal(check({ ...active, loggedIn: false }), false);
  assert.equal(check({ ...active, apiProvider: "bedrock" }), false);
  assert.equal(check({ ...active, configDirectory: "/wrong-profile" }), false);
  assert.equal(check({ ...active, configDirectory: undefined }), false);
  for (const authMethod of ["api_key", "oauth_token", "none", "api_key_helper", "third_party"]) {
    assert.equal(check({ ...active, authMethod }), false);
  }
  assert.equal(claudeCliSubscriptionStatus("not JSON", profile, now), false);
});

test("CLI profiles are connection- and owner-scoped with no inherited provider keys", { skip: process.platform !== "linux" }, async () => {
  const { claudeCliProfile } = await import("../server/providers/claude-code/cli-login");
  const { nativeSandboxLaunch, withNativeRuntime } = await import("../server/providers/native-sandbox");
  const workspace = path.join(root, "workspace");
  mkdirSync(workspace);
  const primaryId = "00000000-0000-4000-8000-000000000001";
  const secondaryId = "00000000-0000-4000-8000-000000000002";
  process.env.METIS_NATIVE_ISOLATION = "0";
  process.env.METIS_CLAUDE_CODE_CLI = "/usr/bin/true"; // trusted executable, never run in this test
  assert.throws(() => withNativeRuntime("alice", workspace, () => claudeCliProfile("alice", primaryId)), /isolated runtime/);

  process.env.METIS_NATIVE_ISOLATION = "1";
  Object.assign(process.env, {
    CLAUDE_CONFIG_DIR: "/shared/.claude",
    ANTHROPIC_API_KEY: "fixture-api-key",
    ANTHROPIC_AUTH_TOKEN: "fixture-auth-token",
    CLAUDE_CODE_OAUTH_TOKEN: "fixture-oauth-token",
  });
  const a = withNativeRuntime("alice", workspace, () => {
    const runtime = claudeCliProfile("alice", primaryId);
    assert.throws(() => claudeCliProfile("bob", primaryId), /this Metis account/);
    const launch = nativeSandboxLaunch(runtime.executable, [], runtime.env, [runtime.profile]);
    const policy = JSON.parse(launch.args[3]);
    assert.ok(policy.rw.includes(runtime.profile));
    assert.equal(launch.env.CLAUDE_CONFIG_DIR, runtime.profile);
    assert.equal(launch.env.ANTHROPIC_API_KEY, undefined);
    assert.equal(launch.env.ANTHROPIC_AUTH_TOKEN, undefined);
    assert.equal(launch.env.CLAUDE_CODE_OAUTH_TOKEN, undefined);
    return runtime;
  });
  const b = withNativeRuntime("bob", workspace, () => {
    const runtime = claudeCliProfile("bob", primaryId);
    assert.throws(() => nativeSandboxLaunch(runtime.executable, [], runtime.env, [a.profile]), /another account/);
    return runtime;
  });
  assert.notEqual(a.profile, b.profile);
  const second = withNativeRuntime("alice", workspace, () => {
    const runtime = claudeCliProfile("alice", secondaryId);
    const launch = nativeSandboxLaunch(runtime.executable, [], runtime.env, [runtime.profile]);
    const policy = JSON.parse(launch.args[3]);
    assert.ok(policy.rw.includes(runtime.profile));
    assert.ok(!policy.rw.includes(a.profile));
    assert.ok(!policy.rw.includes(path.dirname(a.profile)));
    assert.throws(() => claudeCliProfile("alice", "../foreign"), /valid connection ID/);
    return runtime;
  });
  assert.notEqual(a.profile, second.profile);
  assert.throws(() => withNativeRuntime("alice", a.profile, () => claudeCliProfile("alice", secondaryId)), /overlap/);
  assert.throws(() => withNativeRuntime("alice", "/", () => claudeCliProfile("alice", secondaryId)), /overlap/);

  const invalid = path.join(root, "data", "native-runtime", "invalid");
  mkdirSync(invalid);
  symlinkSync(a.profile, path.join(invalid, "claude-cli"));
  assert.throws(() => withNativeRuntime("invalid", workspace, () => claudeCliProfile("invalid", primaryId)));
});

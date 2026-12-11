import assert from "node:assert/strict";
import cp from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";

const root = mkdtempSync(path.join(os.tmpdir(), "claude-login-causes-"));
Object.assign(process.env, { CHAT_DATA_DIR: root, AI_CHAT_ROOT: process.cwd(), MCP_BEARER_TOKEN: "fixture-only", AI_CHAT_SERVICE_NAME: "fixture" });
for (const key of ["METIS_CLAUDE_CLI_SIGN_IN_URL", "METIS_CLAUDE_CLI_ENROLL_SOCKET", "METIS_CLAUDE_CODE_CLI"]) delete process.env[key];
after(() => rmSync(root, { force: true, recursive: true }));

const connection = "00000000-0000-4000-8000-000000000001";
const NOW = Date.UTC(2026, 11, 1);
const good = { loggedIn: true, authMethod: "claude.ai", apiProvider: "firstParty", configDirectory: "/profile" };
const signInCauses = ["logged-out", "expired", "wrong-method", "wrong-profile"];

test("classifier names the concrete cause for every status shape", async () => {
  const { classifyClaudeCliStatus } = await import("../server/providers/claude-code/cli-login");
  const verdict = (value: unknown, code: number | null = 0) =>
    classifyClaudeCliStatus(typeof value === "string" ? value : JSON.stringify(value), "/profile", NOW, code);
  assert.deepEqual(verdict(good), { ok: true });
  assert.deepEqual(verdict({ ...good, loginExpiresAt: NOW / 1000 + 60 }), { ok: true });
  assert.deepEqual(verdict({ ...good, loginExpiresAt: NOW - 1 }), { ok: false, cause: "expired" });
  assert.deepEqual(verdict({ ...good, loginExpiresAt: new Date(NOW - 5_000).toISOString() }), { ok: false, cause: "expired" });
  assert.deepEqual(verdict({ ...good, loginExpiresAt: "not-a-date" }), { ok: false, cause: "expired" });
  assert.deepEqual(verdict({ ...good, loggedIn: false }), { ok: false, cause: "logged-out" });
  // A logged-out CLI often exits non-zero: the login state is still the real reason.
  assert.deepEqual(verdict({ ...good, loggedIn: false }, 1), { ok: false, cause: "logged-out" });
  assert.deepEqual(verdict({ ...good, authMethod: "api-key" }), { ok: false, cause: "wrong-method" });
  assert.deepEqual(verdict({ ...good, apiProvider: "bedrock" }), { ok: false, cause: "wrong-method" });
  assert.deepEqual(verdict({ ...good, configDirectory: "/elsewhere" }), { ok: false, cause: "wrong-profile" });
  assert.deepEqual(verdict({ loggedIn: true, authMethod: "claude.ai", apiProvider: "firstParty" }), { ok: false, cause: "wrong-profile" });
  assert.deepEqual(verdict(""), { ok: false, cause: "invalid-output" });
  assert.deepEqual(verdict("Usage: claude [options]"), { ok: false, cause: "invalid-output" });
  assert.deepEqual(verdict("[]"), { ok: false, cause: "invalid-output" });
  assert.deepEqual(verdict({ loggedIn: "yes" }), { ok: false, cause: "invalid-output" });
  assert.deepEqual(verdict("error: unknown command 'auth'", 1), { ok: false, cause: "cli-failed" });
  assert.deepEqual(verdict(good, 3), { ok: false, cause: "cli-failed" });
});

test("only sign-in causes tell the user to sign in again; operator causes say it will not help", async () => {
  const { claudeCliLoginFailureMessages, ClaudeCliLoginError } = await import("../server/providers/claude-code/cli-login");
  const causes = Object.keys(claudeCliLoginFailureMessages) as (keyof typeof claudeCliLoginFailureMessages)[];
  assert.equal(causes.length, 9);
  for (const cause of causes) {
    const message = claudeCliLoginFailureMessages[cause];
    assert.match(message, /No API billing fallback was attempted\./, cause);
    assert.doesNotMatch(message, /[\\/][a-z]|secret|token|sk-/i, `${cause} must not leak paths or secrets`);
    assert.ok(message.length < 400, cause);
    if (signInCauses.includes(cause)) {
      assert.match(message, /^No active Claude\.ai subscription login was verified/, cause);
      assert.match(message, /Settings → Providers/, cause);
    } else {
      assert.match(message, /signing in again will not help/, cause);
      assert.doesNotMatch(message, /^No active/, cause);
    }
    const error = new ClaudeCliLoginError(cause, 7);
    assert.equal(error.loginCause, cause);
    assert.equal(error.exitCode, 7);
    assert.equal(error.message, message);
  }
});

type Scenario = { name: string; script: string; expect: string; mockSpawn?: "missing"; shortTimeout?: boolean };

const scenarios: Scenario[] = [
  { name: "logged out", expect: "logged-out", script: `console.log(JSON.stringify({loggedIn:false}))` },
  { name: "logged out with non-zero exit", expect: "logged-out", script: `console.log(JSON.stringify({loggedIn:false}));process.exit(1)` },
  { name: "CLI crash with stderr", expect: "cli-failed", script: `console.error("boom");process.exit(1)` },
  { name: "empty output", expect: "invalid-output", script: `process.exit(0)` },
  { name: "non-JSON output", expect: "invalid-output", script: `console.log("Usage: claude auth")` },
  { name: "oversized output", expect: "output-too-large", script: `process.stdout.write("x".repeat(20000));setTimeout(()=>{},3000)` },
  { name: "runtime missing", expect: "spawn-failed", script: "", mockSpawn: "missing" },
  { name: "no answer in time", expect: "timeout", script: `setTimeout(()=>{},5000)`, shortTimeout: true },
];

for (const scenario of scenarios) {
  test(`assertClaudeCliSubscription reports ${scenario.expect}: ${scenario.name}`, async (t) => {
    const real = cp.spawn;
    const { assertClaudeCliSubscription, selectedClaudeCliProfile } = await import("../server/providers/claude-code/cli-login");
    const spawnMock = t.mock.method(cp, "spawn", (_command: string, _args: string[], options: cp.SpawnOptions) =>
      scenario.mockSpawn === "missing"
        ? real("/nonexistent/metis-claude-fixture-bridge", [], options)
        : real(process.execPath, ["-e", `require("fs").readFileSync(3,"utf8");${scenario.script}`], options));
    if (scenario.shortTimeout) {
      const realTimeout = AbortSignal.timeout.bind(AbortSignal);
      t.mock.method(AbortSignal, "timeout", () => realTimeout(200));
    }
    syncBuiltinESMExports();
    try {
      const runtime = selectedClaudeCliProfile("owner", connection);
      assert.equal(runtime.prepared, true);
      await assert.rejects(assertClaudeCliSubscription(runtime), (error: unknown) => {
        assert.equal((error as Error).name, "ClaudeCliLoginError");
        assert.equal((error as { loginCause?: string }).loginCause, scenario.expect);
        return true;
      });
      assert.ok(spawnMock.mock.callCount() >= 1);
    } finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
  });
}

test("a caller abort stays an abort and is not reported as a login failure", async (t) => {
  const real = cp.spawn;
  const { assertClaudeCliSubscription, selectedClaudeCliProfile, ClaudeCliLoginError } = await import("../server/providers/claude-code/cli-login");
  t.mock.method(cp, "spawn", (_command: string, _args: string[], options: cp.SpawnOptions) =>
    real(process.execPath, ["-e", `require("fs").readFileSync(3,"utf8");setTimeout(()=>{},5000)`], options));
  syncBuiltinESMExports();
  try {
    const ac = new AbortController();
    const pending = assertClaudeCliSubscription(selectedClaudeCliProfile("owner", connection), ac.signal);
    setTimeout(() => ac.abort(new Error("caller stopped")), 100);
    await assert.rejects(pending, (error: unknown) => !(error instanceof ClaudeCliLoginError) && /caller stopped/.test((error as Error).message));
  } finally { t.mock.restoreAll(); syncBuiltinESMExports(); }
});

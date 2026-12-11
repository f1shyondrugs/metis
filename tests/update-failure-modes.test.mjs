import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { assertSystemdAvailable, fetchUpdateResource, explainClaudeProvisionFailure } from "../scripts/package-update-core.mjs";
import { nativeLinuxRequirements } from "../scripts/native-update-requirements.mjs";

function root(content) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "metis-req-"));
  if (content !== undefined) fs.writeFileSync(path.join(dir, "server-requirements.json"), typeof content === "string" ? content : JSON.stringify(content));
  return dir;
}
const reject = /Unsupported native server requirements\. No services were stopped\./;

test("valid requirements are returned", () => {
  assert.deepEqual([...nativeLinuxRequirements(root({ schemaVersion: 1, linux: ["bubblewrap", "claude-code"] }))].sort(), ["bubblewrap", "claude-code"]);
});
test("unknown requirement id aborts before activation", () => {
  assert.throws(() => nativeLinuxRequirements(root({ schemaVersion: 1, linux: ["bubblewrap", "mystery"] })), reject);
});
test("extra keys, wrong schema, duplicates and claude without bubblewrap are rejected", () => {
  assert.throws(() => nativeLinuxRequirements(root({ schemaVersion: 1, linux: ["bubblewrap"], extra: 1 })), reject);
  assert.throws(() => nativeLinuxRequirements(root({ schemaVersion: 2, linux: ["bubblewrap"] })), reject);
  assert.throws(() => nativeLinuxRequirements(root({ schemaVersion: 1, linux: "bubblewrap" })), reject);
  assert.throws(() => nativeLinuxRequirements(root({ schemaVersion: 1, linux: ["bubblewrap", "bubblewrap"] })), reject);
  assert.throws(() => nativeLinuxRequirements(root({ schemaVersion: 1, linux: ["claude-code"] })), reject);
});
test("missing file: legacy packages get all supported ids, strict mode throws", () => {
  const dir = root();
  assert.deepEqual([...nativeLinuxRequirements(dir)].sort(), ["bubblewrap", "claude-code"]);
  assert.throws(() => nativeLinuxRequirements(dir, { legacy: false }));
});
test("oversized or non-file requirements are rejected", () => {
  assert.throws(() => nativeLinuxRequirements(root("x".repeat(5000))), /Invalid native server requirements file/);
  const dir = root();
  fs.mkdirSync(path.join(dir, "server-requirements.json"));
  assert.throws(() => nativeLinuxRequirements(dir), /Invalid native server requirements file/);
});

test("systemd check: missing systemd on linux fails with a clear code, other platforms pass", () => {
  assert.throws(() => assertSystemdAvailable({ platform: "linux", exists: () => false }), (e) => e.code === "SYSTEMD_MISSING" && /Nothing was stopped or changed/.test(e.message));
  assert.doesNotThrow(() => assertSystemdAvailable({ platform: "linux", exists: () => true }));
  assert.doesNotThrow(() => assertSystemdAvailable({ platform: "win32", exists: () => false }));
});

const res = (status, headers = {}) => ({ ok: status >= 200 && status < 300, status, headers: new Headers(headers) });
test("fetch diagnosis: success passes through", async () => {
  const r = await fetchUpdateResource("release metadata", "https://x.invalid/", {}, { fetcher: async () => res(200) });
  assert.equal(r.status, 200);
});
test("fetch diagnosis: offline, timeout, rate limit, 404 and 5xx have distinct readable messages", async () => {
  const run = (fetcher) => fetchUpdateResource("release metadata", "https://x.invalid/", {}, { fetcher }).then(() => assert.fail("expected failure"), (e) => e);
  const offline = await run(async () => { throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ENOTFOUND" } }); });
  assert.equal(offline.code, "UPDATE_OFFLINE");
  assert.match(offline.message, /ENOTFOUND/);
  assert.match(offline.message, /internet connection, DNS and proxy/);
  assert.match(offline.message, /running version was not changed/);
  const timeout = await run(async () => { throw Object.assign(new Error("t"), { name: "TimeoutError" }); });
  assert.equal(timeout.code, "UPDATE_OFFLINE");
  assert.match(timeout.message, /timed out/);
  const limited = await run(async () => res(403, { "x-ratelimit-remaining": "0", "retry-after": "120" }));
  assert.equal(limited.code, "UPDATE_RATE_LIMITED");
  assert.match(limited.message, /about 2 minutes/);
  assert.equal((await run(async () => res(429))).code, "UPDATE_RATE_LIMITED");
  const plain403 = await run(async () => res(403));
  assert.equal(plain403.code, "UPDATE_LOOKUP_FAILED");
  assert.equal((await run(async () => res(404))).code, "UPDATE_NOT_FOUND");
  assert.equal((await run(async () => res(503))).code, "UPDATE_LOOKUP_FAILED");
});
test("fetch diagnosis never leaks credentials from error text", async () => {
  const e = await fetchUpdateResource("package checksum", "https://x.invalid/", {}, { fetcher: async () => { throw new Error("proxy token=abc123secret failed"); } }).catch((x) => x);
  assert.doesNotMatch(e.message, /abc123secret/);
});

test("claude provisioning without root becomes an operator instruction, other errors pass through", () => {
  const e = explainClaudeProvisionFailure(new Error("Native Claude needs operator provisioning from a trusted root-owned payload before this update; see docs/CLAUDE-NATIVE-INSTALL.md"));
  assert.equal(e.code, "CLAUDE_PROVISION_REQUIRED");
  assert.match(e.message, /bash metis-install\.sh --prepare-claude/);
  assert.match(e.message, /Nothing was stopped or changed/);
  const other = new Error("boom");
  assert.equal(explainClaudeProvisionFailure(other), other);
});

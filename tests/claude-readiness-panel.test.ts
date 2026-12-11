import test from "node:test";
import assert from "node:assert/strict";
import {
  CLAUDE_STATUS_ADMIN_POINTER, CLAUDE_STATUS_FALLBACK, advisoryChecks, claudeStatusMessage, failedChecks, firstFailedCheck,
  hintCommands, hintParts, loadReadiness, parseReadinessReport, readinessSummary,
  type ReadinessReport,
} from "../features/settings/providers/claude-readiness-model";
import { enrollmentReason, unavailable } from "../features/settings/providers/claude-cli-launch";
import { preparedClaudeFailureReasons } from "../server/providers/claude-code/prepared-runtime";

const report = (checks: unknown[], extra: Record<string, unknown> = {}) =>
  ({ generatedAt: "2026-01-01T00:00:00.000Z", mode: "prepared", ready: false, checks, ...extra });
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const fakeFetch = (respond: (url: string, init?: RequestInit) => Response | Promise<Response>) =>
  (async (input: RequestInfo | URL, init?: RequestInit) => respond(String(input), init)) as typeof fetch;

test("parseReadinessReport accepts a well-formed report and keeps hints only for failed checks", () => {
  const parsed = parseReadinessReport(report([
    { id: "platform", ok: true, detail: "linux", hint: "should be dropped" },
    { id: "bwrap", ok: false, detail: "missing", hint: "Install `apt install bubblewrap`." },
    { id: "clock", ok: false, advisory: true, detail: "skewed" },
  ]));
  assert.ok(parsed);
  assert.equal(parsed.mode, "prepared");
  assert.equal(parsed.checks[0].hint, undefined);
  assert.equal(parsed.checks[1].hint, "Install `apt install bubblewrap`.");
  assert.equal(parsed.checks[2].advisory, true);
});

test("parseReadinessReport rejects malformed wire shapes instead of rendering them", () => {
  assert.equal(parseReadinessReport(null), null);
  assert.equal(parseReadinessReport("text"), null);
  assert.equal(parseReadinessReport(report([], { mode: "other" })), null);
  assert.equal(parseReadinessReport({ mode: "explicit", checks: "no" }), null);
  assert.equal(parseReadinessReport(report([{ id: "Bad Id", ok: true, detail: "x" }])), null);
  assert.equal(parseReadinessReport(report([{ id: "ok-id", ok: "yes", detail: "x" }])), null);
  assert.equal(parseReadinessReport(report([null])), null);
  assert.equal(parseReadinessReport(report(Array.from({ length: 65 }, (_, i) => ({ id: `c${i}`, ok: true, detail: "x" })))), null);
});

test("parseReadinessReport strips control characters and caps text length", () => {
  const parsed = parseReadinessReport(report([{ id: "data-dir", ok: false, detail: `a\u0000b\u001bc${"x".repeat(2000)}`, hint: "h\u0007i" }]));
  assert.ok(parsed);
  assert.equal(parsed.checks[0].detail.length, 600);
  assert.ok(!/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(parsed.checks[0].detail));
  assert.equal(parsed.checks[0].hint, "hi");
});

test("summary distinguishes failed, advisory-only and fully passing reports", () => {
  const mk = (checks: unknown[]) => parseReadinessReport(report(checks)) as ReadinessReport;
  const failed = mk([{ id: "a", ok: false, detail: "x" }, { id: "b", ok: true, detail: "x" }, { id: "c", ok: false, advisory: true, detail: "x" }]);
  assert.equal(readinessSummary(failed), "1 check failed, 1 passed.");
  assert.equal(failedChecks(failed).length, 1);
  assert.equal(advisoryChecks(failed).length, 1);
  assert.equal(firstFailedCheck(failed)?.id, "a");
  const two = mk([{ id: "a", ok: false, detail: "x" }, { id: "b", ok: false, detail: "x" }]);
  assert.equal(readinessSummary(two), "2 checks failed, 0 passed.");
  const advisory = mk([{ id: "a", ok: true, detail: "x" }, { id: "c", ok: false, advisory: true, detail: "x" }]);
  assert.equal(readinessSummary(advisory), "Ready. 1 advisory note, 1 check passed.");
  assert.equal(firstFailedCheck(advisory), null);
  assert.equal(readinessSummary(mk([{ id: "a", ok: true, detail: "x" }, { id: "b", ok: true, detail: "x" }])), "Ready. All 2 checks passed.");
});

test("hintParts splits plain text from copyable commands", () => {
  assert.deepEqual(hintParts("Run `sudo bash metis-install.sh --prepare-claude` then retry."), [
    { kind: "text", value: "Run " },
    { kind: "command", value: "sudo bash metis-install.sh --prepare-claude" },
    { kind: "text", value: " then retry." },
  ]);
  assert.deepEqual(hintParts("no commands here"), [{ kind: "text", value: "no commands here" }]);
  assert.deepEqual(hintParts("`a` and `b`").map(part => part.kind), ["command", "text", "command"]);
  assert.deepEqual(hintParts("unterminated `command"), [{ kind: "text", value: "unterminated `command" }]);
  assert.deepEqual(hintCommands("Run `a` or `b`."), ["a", "b"]);
  assert.deepEqual(hintCommands(undefined), []);
});

test("loadReadiness calls the read-only endpoint without caching and parses the report", async () => {
  let seen: { url: string; init?: RequestInit } | undefined;
  const result = await loadReadiness(fakeFetch((url, init) => {
    seen = { url, init };
    return json(200, report([{ id: "platform", ok: true, detail: "linux" }], { ready: true }));
  }));
  assert.equal(seen?.url, "/api/providers/claude-readiness");
  assert.equal(seen?.init?.cache, "no-store");
  assert.equal(seen?.init?.method, undefined);
  assert.equal(result.kind, "ready");
  if (result.kind === "ready") assert.equal(result.report.ready, true);
});

test("loadReadiness hides the panel for 401/403 and names other failures", async () => {
  assert.deepEqual(await loadReadiness(fakeFetch(() => json(401, { error: "Unauthorized" }))), { kind: "hidden" });
  assert.deepEqual(await loadReadiness(fakeFetch(() => json(403, { error: "Forbidden" }))), { kind: "hidden" });
  assert.deepEqual(await loadReadiness(fakeFetch(() => json(500, { error: "The Claude readiness check could not run." }))),
    { kind: "error", message: "The Claude readiness check could not run." });
  assert.deepEqual(await loadReadiness(fakeFetch(() => new Response("<html>bad gateway</html>", { status: 502 }))),
    { kind: "error", message: "The diagnostic request failed (HTTP 502)." });
  assert.deepEqual(await loadReadiness(fakeFetch(() => new Response("not json", { status: 200 }))),
    { kind: "error", message: "The server returned an unexpected diagnostic response." });
  assert.deepEqual(await loadReadiness(fakeFetch(() => json(200, { mode: "prepared" }))),
    { kind: "error", message: "The server returned an unexpected diagnostic response." });
});

test("loadReadiness reports network errors and treats an abort as idle", async () => {
  assert.deepEqual(await loadReadiness(fakeFetch(() => { throw new TypeError("fetch failed"); })),
    { kind: "error", message: "The diagnostic request could not reach the server." });
  const controller = new AbortController();
  const pending = loadReadiness(fakeFetch(() => { controller.abort(); throw new DOMException("aborted", "AbortError"); }), controller.signal);
  assert.deepEqual(await pending, { kind: "idle" });
});

test("loadReadiness truncates a hostile server error message", async () => {
  const result = await loadReadiness(fakeFetch(() => json(500, { error: `x${"y".repeat(500)}` })));
  assert.equal(result.kind, "error");
  if (result.kind === "error") assert.equal(result.message.length, 200);
});

test("status line points only host administrators to the diagnostics panel", () => {
  assert.equal(claudeStatusMessage(false), CLAUDE_STATUS_FALLBACK);
  assert.equal(claudeStatusMessage(true), CLAUDE_STATUS_FALLBACK + CLAUDE_STATUS_ADMIN_POINTER);
  assert.match(claudeStatusMessage(true), /Diagnostics/);
  assert.doesNotMatch(claudeStatusMessage(false), /Diagnostics/);
});

test("every named prepared-runtime failure reason survives the sign-in UI's diagnostic filter", () => {
  const entries = Object.entries(preparedClaudeFailureReasons);
  assert.ok(entries.length >= 8);
  for (const [cause, reason] of entries) {
    assert.equal(enrollmentReason(reason), reason, `reason for "${cause}" would be replaced by the generic message`);
    assert.notEqual(enrollmentReason(reason), unavailable);
  }
});

test("the sign-in UI filter still hides raw diagnostics (paths, tokens, transport errors)", () => {
  for (const raw of ["connect ENOENT /run/metis-claude-x/control.sock", "token=abc", "a".repeat(40), "<html>", "line\nbreak", ""]) {
    assert.equal(enrollmentReason(raw), unavailable, raw);
  }
});

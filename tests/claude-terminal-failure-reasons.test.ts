import assert from "node:assert/strict";
import test from "node:test";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { launchClaudeCli } from "../features/settings/providers/claude-cli-launch";
import { ClaudeTerminalSessions } from "../server/providers/claude-code/terminal-sessions";
import { claudeTerminalPage } from "../server/providers/claude-code/terminal-page";
import {
  claudeTerminalMessages, openClaudeTerminal, terminalFailureMessage, terminalReasonHeader,
} from "../server/providers/claude-code/terminal-failures";

const origin = "https://app.example";
const signal = () => new AbortController().signal;
const ticket = "a".repeat(64);

// Fixture: GET reports the prepared runtime, POST fails with the given response.
function failing(status: number, body?: unknown) {
  return async (_: RequestInfo | URL, init?: RequestInit) => init?.method === "GET"
    ? Response.json({ prepared: true })
    : body === undefined ? new Response(null, { status }) : Response.json(body, { status });
}
const message = async (request: typeof fetch) => {
  const result = await launchClaudeCli(async () => "saved", signal(), () => null, origin, request);
  assert.equal(result.kind, "error");
  return result.kind === "error" ? result.message : "";
};

test("sign-in start failures name the cause instead of one generic message", async () => {
  assert.match(await message(failing(401)), /session has expired/i);
  assert.match(await message(failing(404)), /no longer exists/i);
  assert.match(await message(failing(502)), /HTTP 502/);
  assert.match(await message(failing(502)), /reverse proxy/i);
  assert.match(await message(failing(500)), /HTTP 500/);
  assert.match(await message(failing(403, { error: "Private sign-in requires HTTPS or localhost." })), /HTTPS or localhost/);
  assert.match(await message(failing(403, { error: "Invalid request origin." })), /request origin/i);
  assert.match(await message(failing(403)), /HTTPS/);
  assert.match(await message(failing(503, { error: "Claude runtime is not reachable." })), /Claude runtime is not reachable\./);
});

test("unsafe server text never reaches the user and offline errors are reported", async () => {
  for (const status of [403, 503]) {
    const text = await message(failing(status, { error: "/private/path token=" + "b".repeat(40) }));
    assert.doesNotMatch(text, /private\/path|bbbb/);
    assert.ok(text.length > 20);
  }
  const offline = await message(async (_, init) => {
    if (init?.method === "GET") return Response.json({ prepared: true });
    throw new TypeError("fetch failed: ECONNREFUSED 10.0.0.1");
  });
  assert.match(offline, /Could not reach the Metis server/);
  assert.doesNotMatch(offline, /ECONNREFUSED|10\.0\.0\.1/);
  const firstRequest = await message(async () => { throw new TypeError("Failed to fetch"); });
  assert.match(firstRequest, /Could not reach the Metis server/);
});

test("insecure app origin has its own actionable message", async () => {
  const result = await launchClaudeCli(async () => "saved", signal(), () => null, "http://metis.fixture.invalid", failing(500));
  assert.equal(result.kind, "error");
  if (result.kind === "error") assert.match(result.message, /HTTPS or localhost/);
});

function fakeChild() {
  return Object.assign(new EventEmitter(), {
    stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), kill: () => true,
  });
}

test("a failed runtime start is distinguishable from an expired or unknown ticket", () => {
  const pool = new ClaudeTerminalSessions(5000, 5000, 4);
  const key = pool.issue("alice", "one")!;
  const spawnFails = () => { throw new Error("Prepared Claude runtime not selected"); };
  const abort = new AbortController();

  const runtime = openClaudeTerminal(pool, "alice", "one", key, spawnFails, abort.signal);
  assert.deepEqual(runtime, { ok: false, status: 503, reason: "runtime" });

  // The failed attempt consumed the ticket: the retry cannot succeed and says so.
  const second = openClaudeTerminal(pool, "alice", "one", key, () => fakeChild() as never, abort.signal);
  assert.deepEqual(second, { ok: false, status: 410, reason: "ticket" });

  assert.deepEqual(openClaudeTerminal(pool, "alice", "one", "f".repeat(64), spawnFails, abort.signal),
    { ok: false, status: 410, reason: "ticket" });
  assert.deepEqual(openClaudeTerminal(pool, "mallory", "one", key, spawnFails, abort.signal),
    { ok: false, status: 410, reason: "ticket" });

  const fresh = pool.issue("alice", "one")!;
  const opened = openClaudeTerminal(pool, "alice", "one", fresh, () => fakeChild() as never, abort.signal);
  assert.equal(opened.ok, true);
  if (opened.ok) assert.match(opened.opened.key, /^[a-f0-9]{64}$/);
});

test("every status the terminal route returns has a fixed, safe, actionable message", () => {
  for (const status of [400, 401, 403, 404, 410, 503]) {
    const text = terminalFailureMessage(status);
    assert.ok(text.length > 20 && text.length < 260, String(status));
    assert.doesNotMatch(text, /[<>`$\\]|\{status\}/);
  }
  assert.match(terminalFailureMessage(410, "ticket"), /45 seconds/);
  assert.match(terminalFailureMessage(503, "runtime"), /Diagnostics/);
  assert.match(terminalFailureMessage(502), /HTTP 502/);
  assert.match(terminalFailureMessage(504), /reverse proxy/i);
  assert.match(terminalFailureMessage(418), /HTTP 418/);
  assert.match(terminalFailureMessage(410), /new sign-in/i);
  assert.match(claudeTerminalMessages.network, /Could not reach/);
  assert.match(claudeTerminalMessages.empty, /Diagnostics/);
  assert.equal(terminalReasonHeader, "X-Metis-Terminal-Reason");
});

test("the terminal page ships the messages and uses status, reason and stream length", async () => {
  const html = await (await claudeTerminalPage(false)).text();
  for (const text of [claudeTerminalMessages.network, claudeTerminalMessages.empty, terminalFailureMessage(401), terminalFailureMessage(410, "ticket")]) {
    assert.ok(html.includes(JSON.stringify(text).slice(1, -1)), text);
  }
  assert.ok(html.includes(terminalReasonHeader));
  assert.match(html, /res\.status/);
  assert.doesNotMatch(html, /\$\{terminalFailureMessages|undefined/);
});

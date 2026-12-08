import assert from "node:assert/strict";
import test from "node:test";
import { addProviderChoices, chooseAddProvider, createLocalClaude, enrollmentReason, launchClaudeCli, unavailable } from "../features/settings/sections/claude-cli-launch";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ClaudeCliSignIn } from "../features/settings/sections/claude-cli-sign-in";

import { useProviderConnections } from "../features/settings/sections/use-provider-connections";
import { toast } from "sonner";

test("a rejected check is reported once, unlocks, and can be retried", async t => {
  let api!: ReturnType<typeof useProviderConnections>;
  function Probe() {
    api = useProviderConnections({ onSettingsTabChange() {}, setSettingsPane() {}, onRefreshUsage: async () => {} });
    return null;
  }
  renderToStaticMarkup(createElement(Probe));
  const pending = Promise.withResolvers<Response>();
  const fetchMock = t.mock.method(globalThis, "fetch", () => pending.promise);
  const errors = t.mock.method(toast, "error", () => "error");
  const success = t.mock.method(toast, "success", () => "success");
  const connection = { ...draft, id: "saved", enabled: true, hasSecret: false };
  const first = api.testProviderConnection(connection);
  await api.testProviderConnection(connection);
  assert.equal(fetchMock.mock.callCount(), 1);
  pending.reject(new Error("internal detail"));
  await first;
  assert.equal(errors.mock.callCount(), 1);
  assert.equal(success.mock.callCount(), 0);
  await api.testProviderConnection(connection);
  assert.equal(fetchMock.mock.callCount(), 2);
});

test("host preflight explains a blocked portal for both new and saved connections", () => {
  const props = { connectionId: "", enrollment: { available: false, reason: "Portal offline." },
    create: async () => { throw new Error("must not save on render"); }, onCreated: () => assert.fail(), clearInitial() {} };
  const draftHtml = renderToStaticMarkup(createElement(ClaudeCliSignIn, props));
  assert.match(draftHtml, /Portal offline\./);
  assert.match(draftHtml, /<button[^>]* disabled=""/);
  const existing = renderToStaticMarkup(createElement(ClaudeCliSignIn, { ...props, connectionId: "saved" }));
  assert.match(existing, /Open Claude Code sign-in/);
  assert.match(existing, /Portal offline\./);
  assert.match(existing, /Refresh providers/);
  assert.match(existing, /<button[^>]* disabled=""/);
  const manual = renderToStaticMarkup(createElement(ClaudeCliSignIn, { ...props, connectionId: "saved", enrollment: { available: true }, initial: { kind: "manual", url } }));
  assert.match(manual, /bg-primary/);
  assert.match(existing, /bg-primary/);
  assert.match(manual, /rel="noopener noreferrer"/);
  assert.doesNotMatch(manual, /<button/);
  const opened = renderToStaticMarkup(createElement(ClaudeCliSignIn, { ...props, initial: { kind: "opened" } }));
  assert.match(opened, /role="status">Private sign-in tab opened.*Check sign-in/);
});

const origin = "https://app.example";
const url = "https://terminal.example/#one-time";
const draft = { id: "", providerKey: "claude-code", authType: "local", slug: " work ", label: " Work ", secret: "unused" };
const signal = () => new AbortController().signal;
function popup(events: string[]) {
  return {
    opener: {}, closed: false,
    close() { this.closed = true; },
    document: { createElement: () => ({}), head: { append() {} } },
    location: { replace(destination: string) { events.push(destination); } },
  };
}

test("only explicit CLI picker choices launch synchronously, including a re-selection", () => {
  const providers = [
    { key: "claude-code", name: "Claude Code", authTypes: ["oauth", "local"] },
    { key: "other", name: "Other", authTypes: ["local"] },
  ];
  const choices = addProviderChoices(providers);
  let draft = { key: "claude-code", method: "local" };
  const launched: typeof draft[] = [];
  const choose = (value: string) => chooseAddProvider(choices, value,
    (key, method) => { draft = { key, method: method ?? "default" }; },
    () => launched.push({ ...draft }));
  assert.deepEqual(launched, []);
  choose("claude-code");
  assert.deepEqual(launched, [{ key: "claude-code", method: "local" }]);
  choose("claude-code:oauth");
  assert.deepEqual(draft, { key: "claude-code", method: "oauth" });
  choose("other");
  assert.equal(launched.length, 1);
  choose("claude-code");
  assert.deepEqual(launched[1], { key: "claude-code", method: "local" });
  const oauthOnly = addProviderChoices([{ ...providers[0], authTypes: ["oauth"] }]);
  chooseAddProvider(oauthOnly, "claude-code", () => {}, () => assert.fail("OAuth must never launch CLI"));
});

test("one gesture reserves a private tab, saves only CLI fields and starts the saved ID", async () => {
  const events: string[] = [];
  const tab = popup(events);
  const s = signal();
  const request: typeof fetch = async (input, init) => {
    events.push(init!.method + " " + input);
    if (input === "/api/providers") {
      assert.deepEqual(JSON.parse(init!.body as string), { providerKey: "claude-code", authType: "local", label: "Work", slug: "work" });
      return Response.json({ connection: { ...draft, id: "saved/1" } });
    }
    return Response.json(init!.method === "GET" ? { managed: true } : { url });
  };
  const flow = launchClaudeCli(async () => (await createLocalClaude(draft, true, s, assert.fail, request)).id, s,
    () => { events.push("reserve"); return tab as unknown as Window; }, origin, request);
  assert.deepEqual(events, ["reserve", "POST /api/providers"]);
  assert.deepEqual(await flow, { kind: "opened" });
  assert.equal(tab.opener, null);
  assert.equal(tab.closed, false);
  assert.deepEqual(events.slice(2), ["GET /api/providers/saved%2F1/claude-cli-sign-in", "POST /api/providers/saved%2F1/claude-cli-sign-in", url]);
});

test("busy and unavailable portal responses offer distinct actions without leaking diagnostics", async () => {
  for (const [status, message] of [[409, /wait a minute/], [503, /Refresh providers/]] as const) {
    const result = await launchClaudeCli(async () => "saved", signal(), () => null, origin, async (_, init) =>
      init?.method === "GET" ? Response.json({ managed: true }) : Response.json({ error: "/private/path" }, { status }));
    assert.equal(result.kind, "error");
    if (result.kind === "error") {
      assert.match(result.message, message);
      assert.doesNotMatch(result.message, /private\/path/);
    }
  }
});

test("blocked popup returns the original URL; direct mode never requests a ticket", async () => {
  for (const managed of [true, false]) {
    const methods: string[] = [];
    const result = await launchClaudeCli(async () => "existing", signal(), () => null, origin, async (_, init) => {
      methods.push(init!.method!);
      return Response.json(managed && init!.method === "GET" ? { managed: true } : { url });
    });
    assert.deepEqual(result, { kind: "manual", url });
    assert.deepEqual(methods, managed ? ["GET", "POST"] : ["GET"]);
  }
});

test("unavailable creation never sends a request; changed availability is reported", async () => {
  let calls = 0, reason;
  const reject = async () => { calls++; return Response.json({ available: false, reason: "Portal offline." }, { status: 503 }); };
  await assert.rejects(createLocalClaude(draft, false, signal(), assert.fail, reject));
  assert.equal(calls, 0);
  await assert.rejects(createLocalClaude(draft, true, signal(), value => { reason = value; }, reject));
  assert.equal(reason, "Portal offline.");
  assert.equal(calls, 1);
});

test("cancellation immediately closes the placeholder and drops a late ticket", async () => {
  const events: string[] = [];
  const tab = popup(events), controller = new AbortController();
  const waiting = Promise.withResolvers<void>(), ticket = Promise.withResolvers<Response>();
  const flow = launchClaudeCli(async () => "old", controller.signal, () => tab as unknown as Window, origin,
    async (_, init) => {
      if (init?.method === "GET") return Response.json({ managed: true });
      waiting.resolve();
      return ticket.promise;
    });
  await waiting.promise;
  controller.abort();
  assert.equal(tab.closed, true);
  ticket.resolve(Response.json({ url }));
  assert.equal((await flow).kind, "error");
  assert.deepEqual(events, []);
});

test("unavailable and unsafe destinations never navigate or mint tickets", async () => {
  for (const mode of [{ available: false, reason: "Portal offline." }, { url: origin }, { url: "javascript:alert(1)" }]) {
    const events: string[] = [], tab = popup(events);
    const result = await launchClaudeCli(async () => "existing", signal(), () => tab as unknown as Window, origin,
      async (_, init) => { events.push(init!.method!); return Response.json(mode); });
    assert.equal(result.kind, "error");
    if ("reason" in mode) assert.deepEqual(result, { kind: "error", message: mode.reason });
    assert.deepEqual(events, ["GET"]);
    assert.equal(tab.closed, true);
  }
  assert.equal(enrollmentReason("Missing /private/service/path"), unavailable);
});

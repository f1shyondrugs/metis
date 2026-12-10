import assert from "node:assert/strict";
import test, { after } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";

const data = mkdtempSync(path.join(tmpdir(), "metis-usage-display-"));
process.env.CHAT_DATA_DIR = data;
process.env.CHAT_DB_PATH = path.join(data, "chat.sqlite");
process.env.AI_CHAT_ROOT = data;
process.env.AGENT_CWD = data;
Object.assign(globalThis, { React });
after(async () => {
  const { getDatabase } = await import("../server/db/sqlite");
  getDatabase().close();
  rmSync(data, { recursive: true, force: true });
});

async function account(name: string) {
  const auth = await import("../server/auth/auth");
  const user = auth.createUser(name, "synthetic-password-123");
  const session = auth.authenticateUser(name, "synthetic-password-123")!;
  return { ...user, token: session.token };
}
const request = (token?: string, body?: unknown, method = body === undefined ? "GET" : "PUT") =>
  new Request("http://localhost/api/usage-display-preferences", {
    method,
    headers: {
      ...(token ? { cookie: "ai_chat_auth=" + token } : {}),
      ...(body === undefined ? {} : { "content-type": "application/json", origin: "http://localhost", host: "localhost" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

test("the footer limit choice is stored per account and provider, and can return to automatic", async () => {
  const route = await import("../app/api/usage-display-preferences/route");
  const first = await account("usage-pref-first");
  const second = await account("usage-pref-second");
  assert.equal((await route.GET(request())).status, 401);
  assert.equal((await route.PUT(request(undefined, { providerKey: "claude-code", windowLabel: "weekly" }))).status, 401);

  assert.deepEqual((await (await route.GET(request(first.token))).json()).preferences, {});
  assert.equal((await route.PUT(request(first.token, { providerKey: "claude-code", windowLabel: "weekly" }))).status, 200);
  assert.equal((await route.PUT(request(first.token, { providerKey: "codex", windowLabel: "5h" }))).status, 200);
  assert.deepEqual((await (await route.GET(request(first.token))).json()).preferences, { "claude-code": "weekly", codex: "5h" });
  // Another account never sees or changes it.
  assert.deepEqual((await (await route.GET(request(second.token))).json()).preferences, {});

  // Choosing again replaces the value instead of adding a row.
  await route.PUT(request(first.token, { providerKey: "claude-code", windowLabel: "5h" }));
  const { getDatabase } = await import("../server/db/sqlite");
  const rows = getDatabase().prepare("SELECT COUNT(*) AS n FROM usage_display_preferences WHERE owner_id=? AND provider_key='claude-code'").get(first.id) as { n: number };
  assert.equal(rows.n, 1);

  assert.equal((await route.PUT(request(first.token, { providerKey: "claude-code", windowLabel: null }))).status, 200);
  assert.deepEqual((await (await route.GET(request(first.token))).json()).preferences, { codex: "5h" });
});

test("invalid choices and cross-site writes are rejected without saving anything", async () => {
  const route = await import("../app/api/usage-display-preferences/route");
  const user = await account("usage-pref-invalid");
  for (const body of [
    { providerKey: "../x", windowLabel: "5h" }, { providerKey: "", windowLabel: "5h" },
    { providerKey: "codex", windowLabel: "" }, { providerKey: "codex", windowLabel: "x".repeat(61) },
    { providerKey: "codex", windowLabel: 7 }, { providerKey: "codex", windowLabel: "bad\nlabel" }, {},
  ]) assert.equal((await route.PUT(request(user.token, body))).status, 400, JSON.stringify(body));
  const cross = new Request("http://localhost/api/usage-display-preferences", {
    method: "PUT",
    headers: { cookie: "ai_chat_auth=" + user.token, "content-type": "application/json", origin: "https://evil.example", host: "localhost" },
    body: JSON.stringify({ providerKey: "codex", windowLabel: "5h" }),
  });
  assert.equal((await route.PUT(cross)).status, 403);
  assert.deepEqual((await (await route.GET(request(user.token))).json()).preferences, {});
});

test("a saved window wins while it reports data; otherwise the most constrained window is shown", async () => {
  const { selectDisplayedUsageWindow, selectPrimaryUsageWindow } = await import("../shared/domain/account/usage-display");
  const windows = [
    { label: "5h", usedPercent: 80, resetsAt: null },
    { label: "weekly", usedPercent: 20, resetsAt: null },
    { label: "weekly sonnet", usedPercent: null, resetsAt: "2027-01-01T00:00:00Z" },
  ];
  assert.equal(selectDisplayedUsageWindow(windows)?.label, "5h");
  assert.equal(selectDisplayedUsageWindow(windows, "auto")?.label, "5h");
  assert.equal(selectDisplayedUsageWindow(windows, "weekly")?.label, "weekly");
  // A choice the provider no longer reports (or that has no percentage) falls back instead of blanking the gauge.
  assert.equal(selectDisplayedUsageWindow(windows, "monthly")?.label, "5h");
  assert.equal(selectDisplayedUsageWindow(windows, "weekly sonnet")?.label, "5h");
  assert.equal(selectDisplayedUsageWindow([], "weekly"), null);
  // Low-quota alerts never follow the display choice.
  assert.equal(selectPrimaryUsageWindow(windows)?.label, "5h");
});

test("OptionSwitcher is a generic radio group that grows with its options", async () => {
  const { OptionSwitcher } = await import("../shared/ui/option-switcher");
  const render = (count: number, value: string | null) => renderToStaticMarkup(
    React.createElement(OptionSwitcher, {
      label: "Demo", caption: "Show", value, onChange: () => {},
      options: Array.from({ length: count }, (_, i) => ({ value: `o${i}`, label: `Option ${i}` })),
    }),
  );
  for (const count of [2, 3, 6]) {
    const html = render(count, "o1");
    assert.equal((html.match(/role="radio"/g) || []).length, count);
    assert.equal((html.match(/aria-checked="true"/g) || []).length, 1);
    assert.equal((html.match(/tabindex="0"/g) || []).length, 1, "exactly one tab stop");
  }
  assert.match(render(3, "o1"), /role="radiogroup"/);
  // Nothing chosen: the first option takes the tab stop and none is checked.
  const none = render(3, null);
  assert.equal((none.match(/aria-checked="true"/g) || []).length, 0);
  assert.match(none, /tabindex="0"[^>]*>Option 0/);
});

test("the footer switcher lists Auto plus each reporting window and hides when there is nothing to choose", async () => {
  const { UsageWindowSwitcher } = await import("../features/chat/composer/quota-gauges");
  const base = { key: "claude-code", name: "Claude Code", status: "live" as const };
  const html = renderToStaticMarkup(React.createElement(UsageWindowSwitcher, {
    provider: { ...base, windows: [{ label: "5h", usedPercent: 4, resetsAt: null }, { label: "weekly", usedPercent: 12, resetsAt: null }] },
  }));
  assert.match(html, /Show in footer/);
  for (const label of ["Auto", "5h", "weekly"]) assert.match(html, new RegExp(`>${label}</button>`));
  assert.equal((html.match(/role="radio"/g) || []).length, 3);
  const single = renderToStaticMarkup(React.createElement(UsageWindowSwitcher, {
    provider: { ...base, windows: [{ label: "5h", usedPercent: 4, resetsAt: null }] },
  }));
  assert.equal(single, "");
  const failed = renderToStaticMarkup(React.createElement(UsageWindowSwitcher, {
    provider: { ...base, status: "error" as const, windows: [{ label: "5h", usedPercent: 4, resetsAt: null }, { label: "weekly", usedPercent: 12, resetsAt: null }] },
  }));
  assert.equal(failed, "");
});

test("keyboard navigation moves among enabled options, wraps and supports Home/End", async () => {
  const { nextSwitcherValue } = await import("../shared/ui/option-switcher");
  const options = [{ value: "a" }, { value: "b", disabled: true }, { value: "c" }, { value: "d" }];
  assert.equal(nextSwitcherValue(options, "a", "ArrowRight"), "c");
  assert.equal(nextSwitcherValue(options, "d", "ArrowRight"), "a");
  assert.equal(nextSwitcherValue(options, "a", "ArrowLeft"), "d");
  assert.equal(nextSwitcherValue(options, "c", "ArrowUp"), "a");
  assert.equal(nextSwitcherValue(options, "c", "Home"), "a");
  assert.equal(nextSwitcherValue(options, "a", "End"), "d");
  assert.equal(nextSwitcherValue(options, null, "ArrowRight"), "a");
  assert.equal(nextSwitcherValue(options, null, "ArrowLeft"), "d");
  assert.equal(nextSwitcherValue(options, "a", "Enter"), null);
  assert.equal(nextSwitcherValue([{ value: "x", disabled: true }], "x", "ArrowRight"), null);
});

test("the client store applies a choice at once, keeps the server answer and rolls back when saving fails", async () => {
  const store = await import("../features/account/usage-display-preferences");
  store.resetUsageDisplayPreferencesForTests();
  const realFetch = globalThis.fetch;
  const seen: { method?: string; body?: unknown }[] = [];
  let server: Record<string, string> = { codex: "5h" };
  let release: (() => void) | null = null;
  let failing = false;
  globalThis.fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
    seen.push({ method: init?.method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    if (init?.method === "PUT") {
      await new Promise<void>((resolve) => { release = resolve; });
      if (failing) return new Response("{}", { status: 500 });
      const body = JSON.parse(String(init.body));
      if (body.windowLabel === null) delete server[body.providerKey]; else server[body.providerKey] = body.windowLabel;
    }
    return Response.json({ preferences: server });
  }) as typeof fetch;
  try {
    const states: Record<string, string>[] = [];
    const unsubscribe = store.subscribeUsageDisplayPreferences((value) => states.push(value));
    await store.loadUsageDisplayPreferences();
    assert.deepEqual(store.currentUsageDisplayPreferences(), { codex: "5h" });

    // Optimistic: visible before the server answered.
    const saving = store.saveUsageDisplayPreference("claude-code", "weekly");
    assert.deepEqual(store.currentUsageDisplayPreferences(), { codex: "5h", "claude-code": "weekly" });
    (release as (() => void) | null)?.();
    await saving;
    assert.deepEqual(store.currentUsageDisplayPreferences(), { codex: "5h", "claude-code": "weekly" });
    assert.deepEqual(seen.at(-1), { method: "PUT", body: { providerKey: "claude-code", windowLabel: "weekly" } });

    // Failure: the previous choice returns and the caller learns about it.
    failing = true;
    const failed = store.saveUsageDisplayPreference("claude-code", "5h");
    assert.equal(store.currentUsageDisplayPreferences()?.["claude-code"], "5h");
    (release as (() => void) | null)?.();
    await assert.rejects(failed, /could not be saved/);
    assert.equal(store.currentUsageDisplayPreferences()?.["claude-code"], "weekly");

    // Back to automatic removes the entry.
    failing = false;
    const auto = store.saveUsageDisplayPreference("claude-code", null);
    assert.equal("claude-code" in (store.currentUsageDisplayPreferences() || {}), false);
    (release as (() => void) | null)?.();
    await auto;
    assert.deepEqual(store.currentUsageDisplayPreferences(), { codex: "5h" });
    assert.ok(states.length >= 5);
    unsubscribe();
  } finally {
    globalThis.fetch = realFetch;
    store.resetUsageDisplayPreferencesForTests();
  }
});

test("a read that finishes after a newer choice never overwrites it", async () => {
  const store = await import("../features/account/usage-display-preferences");
  store.resetUsageDisplayPreferencesForTests();
  const realFetch = globalThis.fetch;
  let releaseGet: (() => void) | null = null;
  globalThis.fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === "PUT") return Response.json({ preferences: { codex: "weekly" } });
    await new Promise<void>((resolve) => { releaseGet = resolve; });
    return Response.json({ preferences: { codex: "5h" } }); // stale answer
  }) as typeof fetch;
  try {
    const reading = store.loadUsageDisplayPreferences();
    await store.saveUsageDisplayPreference("codex", "weekly");
    (releaseGet as (() => void) | null)?.();
    await reading;
    assert.deepEqual(store.currentUsageDisplayPreferences(), { codex: "weekly" });
  } finally {
    globalThis.fetch = realFetch;
    store.resetUsageDisplayPreferencesForTests();
  }
});

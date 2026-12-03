import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import ts from "typescript";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const readSource = (file: string) => readFileSync(path.join(root, file), "utf8");
const browserSource = readSource("server/workspaces/server-browser.ts");
const browserTree = ts.createSourceFile("server-browser.ts", browserSource, ts.ScriptTarget.Latest, true);

function declaration(tree: ts.SourceFile, name: string) {
  const match = tree.statements.find(node =>
    ts.isFunctionDeclaration(node) && node.name?.text === name ||
    ts.isVariableStatement(node) && node.declarationList.declarations.some(decl =>
      ts.isIdentifier(decl.name) && decl.name.text === name));
  assert.ok(match, `Missing ${name} in ${tree.fileName}`);
  return match.getText(tree).replace(/^export /, "");
}

function evaluate<T>(code: string, context: Record<string, unknown>): T {
  const js = ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  return vm.runInNewContext(js, context) as T;
}

test("browser metadata reads optional favicons without locator polling, with a bounded fallback", async () => {
  const url = "https://fixture.example.invalid/page/index.html";
  const queries: string[] = [];
  const deadlines: number[] = [];
  let href: string | null = "../icons/current.svg";
  let stall = false;
  let locatorCalls = 0;
  let expire: (() => void) | undefined;
  const page = {
    url: () => url,
    title: async () => "Fixture",
    evaluate: (fn: () => string | null) => stall ? new Promise<never>(() => {}) : Promise.resolve(fn()),
    locator() { locatorCalls++; throw Error("Favicon lookup must not poll for a missing element"); },
  };
  const pageInfo = evaluate<(state: { tabs: Map<string, typeof page> }, tab: string) => Promise<{ url: string; title: string; favicon?: string }>>(
    [declaration(browserTree, "withTimeout"), declaration(browserTree, "pageInfo"), "pageInfo;"].join("\n"),
    {
      URL,
      document: {
        querySelector(selector: string) {
          queries.push(selector);
          return href === null ? null : { getAttribute: () => href };
        },
      },
      browserTextRedactor: async () => (value: string) => value,
      setTimeout(callback: () => void, delay: number) {
        deadlines.push(delay);
        expire = callback;
        return callback;
      },
      clearTimeout(callback: () => void) { if (expire === callback) expire = undefined; },
    },
  );
  const state = { tabs: new Map([["fixture-tab", page]]) };
  const first = await pageInfo(state, "fixture-tab");
  assert.equal(first.url, url);
  assert.equal(first.title, "Fixture");
  assert.equal(first.favicon, "https://fixture.example.invalid/icons/current.svg");
  href = null;
  assert.equal((await pageInfo(state, "fixture-tab")).favicon, "https://fixture.example.invalid/favicon.ico");
  assert.deepEqual(queries, ['link[rel~="icon"]', 'link[rel~="icon"]']);
  assert.deepEqual(deadlines, [5_000, 5_000, 5_000, 5_000]);
  stall = true;
  const pending = pageInfo(state, "fixture-tab");
  assert.ok(expire, "a stalled DOM evaluation must have a deadline");
  assert.equal(deadlines.at(-1), 5_000);
  expire();
  assert.equal((await pending).favicon, "https://fixture.example.invalid/favicon.ico");
  assert.equal(locatorCalls, 0);
  assert.equal(expire, undefined, "completed metadata lookups clear their timers");
  assert.match(browserSource, /goBack\(\{ waitUntil: "domcontentloaded", timeout: 15_000 \}\)/);
  assert.match(browserSource, /goForward\(\{ waitUntil: "domcontentloaded", timeout: 15_000 \}\)/);
});

test("browser engine fetch aborts instead of waiting forever", () => {
  const source = readSource("server/workspaces/shared-browser-client.ts");
  assert.match(source, /AbortSignal\.timeout\(90_000\)/);
});

test("idle browser sessions and ephemeral caches have bounded cleanup", () => {
  const capacityTree = ts.createSourceFile("browser-capacity.ts", readSource("server/workspaces/browser-capacity.ts"), ts.ScriptTarget.Latest, true);
  const idleConfig = [
    declaration(capacityTree, "browserLimit"),
    ...["SESSION_IDLE_MS", "PRESSURE_IDLE_MS", "browserIdleSweepMs"].map(name => declaration(browserTree, name)),
    "[SESSION_IDLE_MS, PRESSURE_IDLE_MS, browserIdleSweepMs];",
  ].join("\n");
  for (const [override, expected] of [
    [undefined, [900_000, 60_000, 60_000]],
    ["1000", [1_000, 1_000, 1_000]],
    ["120000", [120_000, 60_000, 60_000]],
    ["3600000", [3_600_000, 60_000, 60_000]],
    ["999", [900_000, 60_000, 60_000]],
    ["3600001", [900_000, 60_000, 60_000]],
    ["invalid", [900_000, 60_000, 60_000]],
  ] as const) {
    const env = override === undefined ? {} : { METIS_BROWSER_IDLE_MS: override };
    assert.deepEqual(Array.from(evaluate<number[]>(idleConfig, { process: { env } })), expected, override);
  }
  const cleanup = declaration(browserTree, "cleanupBrowserSessions");
  assert.match(cleanup, /pruneEphemeralCaches\(\)/);
  assert.match(cleanup, /Date.now\(\) - \(pressure \? PRESSURE_IDLE_MS : SESSION_IDLE_MS\)/);
  assert.match(cleanup, /state\.lastUsed <= cutoff && !state\.downloads\.size && !actionLocks\.has\(key\)/);
  assert.match(browserSource, /MAX_EPHEMERAL_CACHE_ENTRIES = 2_000/);
  assert.match(declaration(browserTree, "pruneEphemeralCaches"), /while \(cache.size > MAX_EPHEMERAL_CACHE_ENTRIES\)/);
  const serverSource = readSource("server.mjs");
  const sweep = serverSource.match(/const browserCleanupTimer = setInterval\(\(\) => \{([\s\S]*?)\}, browserIdleSweepMs\);/);
  assert.ok(sweep, "the periodic cleanup must use the configured sweep cadence");
  assert.match(sweep[1], /cleanupBrowserSessions\(\)/);
  assert.match(serverSource, /browserCleanupTimer\.unref\?\.\(\)/);
  assert.match(serverSource, /MAX_BROWSER_CONTEXT_SIGNATURES = 2_000/);
});

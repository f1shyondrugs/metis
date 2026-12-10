import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";

const root = mkdtempSync(path.join(os.tmpdir(), "metis-source-path-"));
process.env.CHAT_DATA_DIR = path.join(root, "data");
process.env.CHAT_DB_PATH = path.join(root, "data", "chat.sqlite");
const worker = "server/chats/chat-search-worker.mjs";
const modules = import("../server/runtime/server-source-path");
after(() => rmSync(root, { recursive: true, force: true }));

function tree(name: string, withWorker: boolean): string {
  const dir = path.join(root, name);
  mkdirSync(path.join(dir, "server/chats"), { recursive: true });
  if (withWorker) writeFileSync(path.join(dir, worker), "export {};\n");
  return dir;
}

test("an explicit source pin always wins, even when it lacks the worker", async () => {
  const { resolveServerSourcePath } = await modules;
  const pinned = tree("pinned", false);
  const install = tree("install", true);
  assert.equal(resolveServerSourcePath(worker, { AI_CHAT_SERVER_SOURCE_DIR: pinned, AI_CHAT_INSTALL_DIR: install }, root), path.join(pinned, worker));
});

test("an install root that holds the worker is used when nothing is pinned", async () => {
  const { resolveServerSourcePath } = await modules;
  const install = tree("install-ok", true);
  assert.equal(resolveServerSourcePath(worker, { AI_CHAT_INSTALL_DIR: install }, tree("cwd-a", true)), path.join(install, worker));
});

test("a stale or foreign install root without the worker falls back to the working directory and is logged", async () => {
  const { resolveServerSourcePath } = await modules;
  const { getDatabase } = await import("../server/db/sqlite");
  const stale = tree("stale-install", false);
  const cwd = tree("cwd-b", true);
  assert.equal(resolveServerSourcePath(worker, { AI_CHAT_INSTALL_DIR: stale }, cwd), path.join(cwd, worker));
  assert.equal(resolveServerSourcePath(worker, { AI_CHAT_INSTALL_DIR: stale }, cwd), path.join(cwd, worker));
  const rows = getDatabase().prepare("SELECT level, source, message, context FROM error_logs WHERE message LIKE 'Worker entrypoint%'").all() as { level: string; source: string; message: string; context: string }[];
  assert.equal(rows.length, 1, "the decision is logged once per install root and entrypoint");
  assert.equal(rows[0].level, "warn");
  assert.equal(JSON.parse(rows[0].context).cause, "stale-install-dir-without-AI_CHAT_SERVER_SOURCE_DIR");
});

test("without any configuration the working directory is used", async () => {
  const { resolveServerSourcePath } = await modules;
  assert.equal(resolveServerSourcePath(worker, {}, "/some/checkout"), path.join("/some/checkout", worker));
});

test("the off-thread workers resolve their entrypoints through the shared helper", async () => {
  const { readFileSync } = await import("node:fs");
  for (const file of ["server/chats/chat-search.ts", "server/chats/chat-page-loader.ts", "server/workspaces/reference-search-server.ts"]) {
    const source = readFileSync(path.resolve(import.meta.dirname, "..", file), "utf8");
    assert.match(source, /resolveServerSourcePath\(/, file);
    assert.doesNotMatch(source, /AI_CHAT_INSTALL_DIR/, `${file} must not resolve the install root itself`);
  }
});

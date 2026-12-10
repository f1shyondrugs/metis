import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { offlineRuntimeVersion, useOfflineManagedRuntimes } from "./helpers/offline-managed-runtimes";

function withEnv(env: Record<string, string | undefined>, run: () => void) {
  const saved = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try { run(); } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

test("offline managed runtimes write fake packages and disable auto-update", () => {
  const root = mkdtempSync(path.join(tmpdir(), "metis-offline-rt-root-"));
  const data = mkdtempSync(path.join(tmpdir(), "metis-offline-rt-data-"));
  try {
    withEnv({ AI_CHAT_ROOT: root, CHAT_DATA_DIR: data }, () => {
      useOfflineManagedRuntimes(["codex", "cursor-sdk"]);
      const pkg = JSON.parse(readFileSync(path.join(root, "node_modules/@openai/codex/package.json"), "utf8"));
      assert.equal(pkg.version, offlineRuntimeVersion);
      const auto = JSON.parse(readFileSync(path.join(data, "agent-runtimes/cursor-sdk/auto-update.json"), "utf8"));
      assert.equal(auto.enabled, false);
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(data, { recursive: true, force: true });
  }
});

test("offline managed runtimes keep an existing package and reject bad input", () => {
  const root = mkdtempSync(path.join(tmpdir(), "metis-offline-rt-root-"));
  const data = mkdtempSync(path.join(tmpdir(), "metis-offline-rt-data-"));
  try {
    const dir = path.join(root, "node_modules/@openai/codex");
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "package.json"), JSON.stringify({ name: "@openai/codex", version: "9.9.9" }));
    withEnv({ AI_CHAT_ROOT: root, CHAT_DATA_DIR: data }, () => {
      useOfflineManagedRuntimes(["codex"]);
      assert.equal(JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8")).version, "9.9.9");
      assert.throws(() => useOfflineManagedRuntimes(["no-such-runtime"]));
    });
    withEnv({ AI_CHAT_ROOT: root, CHAT_DATA_DIR: undefined }, () => {
      assert.throws(() => useOfflineManagedRuntimes(["codex"]), /CHAT_DATA_DIR/);
    });
    assert.equal(existsSync(path.join(data, "agent-runtimes/no-such-runtime")), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(data, { recursive: true, force: true });
  }
});

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { expandGroups, parseCounts, redReport } from "../scripts/run-tests.mjs";

const runner = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "scripts", "run-tests.mjs");

function runFixture(scripts, roots) {
  const dir = mkdtempSync(path.join(tmpdir(), "metis-runner-test-"));
  try {
    const pkg = path.join(dir, "package.json");
    writeFileSync(pkg, JSON.stringify({ name: "fixture", scripts }));
    const logs = path.join(dir, "logs");
    const result = spawnSync(
      process.execPath,
      [runner, "--package", pkg, "--roots", roots, "--log-dir", logs],
      { encoding: "utf8", cwd: dir },
    );
    return { status: result.status, output: `${result.stdout}\n${result.stderr}` };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("expandGroups flattens && chains and nested pnpm run references without duplicates", () => {
  const leaves = expandGroups(
    {
      all: "pnpm run a && pnpm run b && pnpm run a",
      a: "echo a1 && echo a2",
      b: "echo b",
    },
    ["all"],
  );
  assert.equal(leaves.length, 3);
});

test("expandGroups rejects script cycles", () => {
  assert.throws(() => expandGroups({ x: "pnpm run y", y: "pnpm run x" }, ["x"]));
});

test("parseCounts reads node:test summary lines", () => {
  const counts = parseCounts("# tests 5\n# pass 3\n# fail 2\n# skipped 0\n");
  assert.equal(counts.pass, 3);
  assert.equal(counts.fail, 2);
});

test("runner runs every group after a red one and exits non-zero", () => {
  const { status, output } = runFixture(
    {
      red: 'node -e "process.exit(3)"',
      green: 'node -e "process.exit(0)"',
    },
    "red,green",
  );
  assert.notEqual(status, 0);
  assert.match(output, /FAIL/);
  assert.match(output, /ok/);
  assert.match(output, /red/);
  assert.match(output, /green/);
});

test("runner exits zero when every group is green", () => {
  const { status } = runFixture({ one: 'node -e "0"', two: 'node -e "0"' }, "one,two");
  assert.equal(status, 0);
});

test("a red group prints the failed assertion and a bounded, redacted log excerpt", () => {
  const noise = Array.from({ length: 100 }, (_, index) => `noise ${index}`).join("\n");
  const report = redReport(`${noise}\nnot ok 1 - breaks\n  ---\n  duration_ms: 1\n  error: 'boom token=abc123secret'\n  ...\n`);
  const text = report.join("\n");
  assert.match(text, /\* breaks\n\s+error: 'boom token=\[redacted\]/);
  assert.doesNotMatch(text, /abc123secret|noise 40\n/);
  assert.ok(report.filter((line) => line.startsWith("       | ")).length <= 60);
});

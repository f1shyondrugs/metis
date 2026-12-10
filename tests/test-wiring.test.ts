import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const root = path.resolve(import.meta.dirname, "..");
const REASONS = ["red", "live", "env", "needs-browser", "manual", "dead-candidate"];

function readManifestEntries(): Record<string, { reason: string; note: string }> {
  const raw = fs.readFileSync(path.join(root, "tests/unwired-manifest.json"), "utf8");
  return JSON.parse(raw).entries ?? {};
}

function analysis(): {
  total: number;
  wired: number;
  unwired: string[];
  unaccounted: string[];
  manifest: string[];
  problems: string[];
} {
  try {
    return JSON.parse(
      execFileSync(process.execPath, ["scripts/list-unwired-tests.mjs", "--all", "--json"], {
        cwd: root,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      }),
    );
  } catch (error) {
    // The script exits non-zero when it finds problems; its JSON is still on stdout.
    return JSON.parse(String((error as { stdout: Buffer | string }).stdout));
  }
}

test("every test file is wired in a script or listed in the unwired manifest", () => {
  const { unaccounted } = analysis();
  assert.deepEqual(
    unaccounted,
    [],
    `Wire these tests in package.json or add them to tests/unwired-manifest.json:\n${unaccounted.join("\n")}`,
  );
});

test("manifest entries point at existing, still unwired test files", () => {
  for (const file of Object.keys(readManifestEntries())) {
    assert.ok(fs.existsSync(path.join(root, file)), `${file} is in the manifest but does not exist`);
  }
  const { problems } = analysis();
  assert.deepEqual(problems, [], problems.join("\n"));
});

test("manifest entries carry a known reason and a one-line note", () => {
  for (const [file, entry] of Object.entries(readManifestEntries())) {
    assert.ok(REASONS.includes(entry.reason), `${file}: unknown reason ${entry.reason}`);
    assert.ok(entry.note.trim().length > 0, `${file}: note is empty`);
    assert.ok(!entry.note.includes("\n"), `${file}: note must be one line`);
  }
});

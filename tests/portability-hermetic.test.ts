import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const repoRoot = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const productRoots = ["app", "lib", "server", "shared", "features", "services", "packages"];
const skipDirs = new Set(["node_modules", ".next", "dist", "build", "__pycache__"]);
const codeExtensions = new Set([".ts", ".tsx", ".mjs", ".cjs", ".js"]);

function* walk(dir: string): Generator<string> {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return;
  }
  for (const name of entries) {
    if (skipDirs.has(name)) continue;
    const full = path.join(dir, name);
    const stat = statSync(full);
    if (stat.isDirectory()) yield* walk(full);
    else if (codeExtensions.has(path.extname(name))) yield full;
  }
}

// Product code must use os.tmpdir() for scratch space: a hardcoded "/tmp" fallback
// breaks on Windows and ignores TEMP/TMP there.
const forbiddenTmpFallback = /process\.env\.TMPDIR\s*\|\|\s*["'`]\/tmp["'`]/;

test("product code does not fall back to a hardcoded /tmp directory", () => {
  const offenders: string[] = [];
  for (const root of productRoots) {
    for (const file of walk(path.join(repoRoot, root))) {
      const lines = readFileSync(file, "utf8").split("\n");
      lines.forEach((line, index) => {
        if (forbiddenTmpFallback.test(line)) {
          offenders.push(`${path.relative(repoRoot, file)}:${index + 1}`);
        }
      });
    }
  }
  assert.deepEqual(offenders, [], "use os.tmpdir() instead of process.env.TMPDIR || \"/tmp\"");
});

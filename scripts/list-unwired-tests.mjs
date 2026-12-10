#!/usr/bin/env node
// Lists test files under tests/ that no runner reaches.
//
// A test file is "wired" when its path appears in a package.json script, in a
// .github/workflows/*.yml file or in another file under scripts/. A file that
// is not wired must be listed in tests/unwired-manifest.json with a reason.
//
// Usage:
//   node scripts/list-unwired-tests.mjs           list unwired files not in the manifest, exit 1 if any
//   node scripts/list-unwired-tests.mjs --all     list every unwired file, including manifest entries
//   node scripts/list-unwired-tests.mjs --json    machine-readable result (exit code unchanged)
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SELF = "scripts/list-unwired-tests.mjs";
const MANIFEST = "tests/unwired-manifest.json";
export const MANIFEST_REASONS = ["red", "live", "env", "needs-browser", "manual", "dead-candidate"];

// tests/**/*.test.{ts,tsx,mjs,cjs}, *.test.py and pytest-style test_*.py.
// Helpers, fixtures, harnesses, *.browser.* and *.preview.mjs never match.
const TEST_FILE = /(?:\.test\.(?:ts|tsx|mjs|cjs|py)|\/test_[^/]+\.py)$/;
const SKIPPED_DIRECTORIES = new Set(["fixtures", "helpers", "node_modules"]);

function walk(directory, found = []) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      if (!SKIPPED_DIRECTORIES.has(entry.name)) walk(full, found);
    } else if (entry.isFile()) {
      found.push(full);
    }
  }
  return found;
}

function relative(file) {
  return path.relative(root, file).split(path.sep).join("/");
}

export function listTestFiles() {
  return walk(path.join(root, "tests"))
    .map(relative)
    .filter((file) => TEST_FILE.test(file))
    .sort();
}

function referenceSources() {
  const sources = [];
  const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
  sources.push(...Object.values(pkg.scripts ?? {}));
  const workflows = path.join(root, ".github/workflows");
  if (existsSync(workflows)) {
    for (const name of readdirSync(workflows)) {
      if (/\.ya?ml$/.test(name)) sources.push(readFileSync(path.join(workflows, name), "utf8"));
    }
  }
  const scriptsDirectory = path.join(root, "scripts");
  if (existsSync(scriptsDirectory)) {
    for (const file of walk(scriptsDirectory)) {
      if (relative(file) === SELF) continue;
      try {
        sources.push(readFileSync(file, "utf8"));
      } catch {
        // unreadable or binary scripts cannot wire a test
      }
    }
  }
  return sources;
}

export function wiredPaths() {
  const wired = new Set();
  for (const text of referenceSources()) {
    // Globs (path triggers such as tests/native-install*.mjs) do not run a file.
    for (const match of text.matchAll(/tests\/[A-Za-z0-9_@.\/-]+/g)) wired.add(match[0].replace(/[.\/]+$/, ""));
  }
  return wired;
}

export function readManifest() {
  const file = path.join(root, MANIFEST);
  if (!existsSync(file)) return {};
  const parsed = JSON.parse(readFileSync(file, "utf8"));
  return parsed.entries ?? {};
}

export function analyze() {
  const tests = listTestFiles();
  const wired = wiredPaths();
  const manifest = readManifest();
  const unwired = tests.filter((file) => !wired.has(file));
  const problems = [];
  for (const [file, entry] of Object.entries(manifest)) {
    if (!existsSync(path.join(root, file))) problems.push(`${file}: manifest entry without an existing file`);
    else if (wired.has(file)) problems.push(`${file}: wired in a script, remove it from the manifest`);
    else if (!MANIFEST_REASONS.includes(entry?.reason)) problems.push(`${file}: reason must be one of ${MANIFEST_REASONS.join(", ")}`);
    else if (typeof entry?.note !== "string" || entry.note.trim() === "") problems.push(`${file}: note is required`);
  }
  const unaccounted = unwired.filter((file) => !(file in manifest));
  return { total: tests.length, wired: tests.length - unwired.length, unwired, unaccounted, manifest: Object.keys(manifest).sort(), problems };
}

function main() {
  const args = new Set(process.argv.slice(2));
  const result = analyze();
  if (args.has("--json")) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    const listed = args.has("--all") ? result.unwired : result.unaccounted;
    for (const file of listed) console.log(file);
    for (const problem of result.problems) console.error(`manifest: ${problem}`);
    console.error(
      `tests=${result.total} wired=${result.wired} unwired=${result.unwired.length} in-manifest=${result.unwired.length - result.unaccounted.length} unaccounted=${result.unaccounted.length}`,
    );
  }
  process.exit(result.unaccounted.length > 0 || result.problems.length > 0 ? 1 : 0);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();

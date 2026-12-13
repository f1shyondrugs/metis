#!/usr/bin/env node
// Metis test runner: runs EVERY test group and reports each one.
//
// Replaces the former `&&`-chained `test` script, which aborted at the first
// red group and therefore hid every failure behind it. The groups are derived
// from the existing package.json scripts (nothing is duplicated here), so the
// individual `test:*` scripts stay usable on their own and the wiring check
// (scripts/list-unwired-tests.mjs) keeps seeing the test paths in package.json.
//
// Usage:
//   node scripts/run-tests.mjs [--list] [--only <substr>] [--verbose]
//                              [--include-extra] [--log-dir <dir>] [--json <file>]
//                              [--package <package.json>] [--roots a,b]
// Exit code: 0 = all groups green, 1 = at least one group red, 2 = usage error.

import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, createWriteStream } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Top-level scripts that make up `pnpm test`, in the order of the former chain.
export const DEFAULT_ROOTS = [
  "test:architecture",
  "test:protected-login",
  "test:note-backlog",
  "test:providers",
  "test:shared",
  "test:unwired-green",
  "test:core",
];

// Test scripts that were never part of the former chain. They run with --include-extra.
export const EXTRA_ROOTS = ["test:security", "test:protected-login-redirect", "test:release"];

const RUN_RE = /^pnpm run (\S+)((?: .+)?)$/;

function splitChain(command) {
  return command
    .split(/\s+&&\s+/)
    .map((part) => part.trim())
    .filter(Boolean);
}

/**
 * Expand package.json script names into leaf commands.
 * `pnpm run X` is replaced by X's own leaves; extra arguments after the script
 * name are appended to X's last leaf, like pnpm does. Identical leaves are
 * kept once (test:mcp-vault is reachable twice, for example).
 */
export function expandGroups(scripts, roots) {
  const leaves = [];
  const seen = new Set();
  const visit = (name, trail, extraArgs) => {
    const command = scripts[name];
    if (typeof command !== "string") throw new Error(`package.json has no script "${name}" (referenced by ${trail.join(" > ") || "runner"})`);
    if (trail.includes(name)) throw new Error(`script cycle: ${[...trail, name].join(" > ")}`);
    const parts = splitChain(command);
    parts.forEach((part, index) => {
      const suffix = index === parts.length - 1 && extraArgs ? ` ${extraArgs}` : "";
      const nested = RUN_RE.exec(part);
      if (nested) {
        visit(nested[1], [...trail, name], `${nested[2].trim()}${suffix}`.trim());
        return;
      }
      const full = `${part}${suffix}`;
      if (seen.has(full)) return;
      seen.add(full);
      leaves.push({ script: name, command: full });
    });
  };
  for (const root of roots) visit(root, [], "");
  return leaves.map((leaf, index) => ({ ...leaf, id: index + 1, label: describeLeaf(leaf, index) }));
}

function describeLeaf(leaf, index) {
  const files = leaf.command.match(/(?:tests|scripts)\/[A-Za-z0-9_@./-]+/g) ?? [];
  const head = files.length ? `${files[0]}${files.length > 1 ? ` +${files.length - 1}` : ""}` : leaf.command.slice(0, 48);
  return `${String(index + 1).padStart(2, "0")} ${leaf.script} :: ${head}`;
}

export function parseCounts(output) {
  const grab = (name) => {
    const matches = [...output.matchAll(new RegExp(`^\\s*(?:#|ℹ)\\s*${name}\\s+(\\d+)\\s*$`, "gm"))];
    return matches.length ? Number(matches[matches.length - 1][1]) : null;
  };
  return { pass: grab("pass"), fail: grab("fail"), skipped: grab("skipped") };
}

function failedNames(output, limit = 8) {
  const names = [];
  for (const match of output.matchAll(/^\s*(?:✖|not ok \d+ -)\s+(.+?)(?:\s+\(\d[\d.]*ms\))?\s*$/gm)) {
    const name = match[1].trim();
    if (!names.includes(name)) names.push(name);
    if (names.length >= limit) break;
  }
  return names;
}

const TAIL_LINES = 60;
const LINE_CHARS = 300;
const DETAIL_LINES = 12;

// CI logs may be public: mask anything that looks like a credential and cap line length.
export function safeLine(line) {
  return line
    .replace(/\x1b\[[0-9;]*m/g, "")
    .replace(/\b(sk-[A-Za-z0-9_-]{8,}|gh[pousr]_[A-Za-z0-9]{8,}|github_pat_[A-Za-z0-9_]{8,}|AKIA[A-Z0-9]{12,}|eyJ[\w-]+\.[\w-]+\.[\w-]+)/g, "[redacted]")
    .replace(/(\bBearer\s+)[^\s"']+/gi, "$1[redacted]")
    .replace(/((?:password|passwd|secret|token|api[_-]?key|authorization|cookie)["']?\s*[:=]\s*["']?)(?!Bearer\b)[^\s"',}]+/gi, "$1[redacted]")
    .replace(/(\b[a-z][a-z0-9+.-]*:\/\/)[^\s/@]+@/gi, "$1[redacted]@")
    .slice(0, LINE_CHARS);
}

// Each failed test with the start of its error (TAP and spec reporter output).
export function failureDetails(output, limit = 8) {
  const lines = output.split(/\r?\n/);
  const details = [];
  const seen = new Set();
  for (let index = 0; index < lines.length && details.length < limit; index++) {
    const match = lines[index].match(/^\s*(?:✖|not ok \d+ -)\s+(.+?)(?:\s+\(\d[\d.]*ms\))?\s*$/);
    if (!match || match[1] === "failing tests:") continue;
    const block = [];
    let parentOnly = false;
    for (let next = index + 1; next < lines.length && block.length < DETAIL_LINES; next++) {
      const line = lines[next];
      if (/^\s*(?:\.\.\.$|✖|✔|ok \d|not ok \d|# )/.test(line)) break;
      if (/^\s*stack:/.test(line)) break;
      if (line.includes("subtestsFailed")) parentOnly = true;
      if (/^\s*(?:$|---$|duration_ms:|type:|location:|failureType:|at )/.test(line)) continue;
      block.push(safeLine(line.trim()));
    }
    const name = safeLine(match[1].trim());
    if (parentOnly || seen.has(name)) continue;
    seen.add(name);
    details.push({ name, message: block });
  }
  return details;
}

export function redReport(output) {
  const report = [];
  for (const { name, message } of failureDetails(output)) {
    report.push(`       * ${name}`, ...message.map((line) => `           ${line}`));
  }
  const tail = output.replace(/\n+$/, "").split(/\r?\n/).slice(-TAIL_LINES);
  report.push(`       --- last ${tail.length} log lines ---`, ...tail.map((line) => `       | ${safeLine(line)}`), "       --- end of log excerpt ---");
  return report;
}

function formatDuration(ms) {
  if (ms < 1000) return `${ms}ms`;
  const seconds = ms / 1000;
  if (seconds < 120) return `${seconds.toFixed(1)}s`;
  return `${Math.floor(seconds / 60)}m${String(Math.round(seconds % 60)).padStart(2, "0")}s`;
}

function parseArgs(argv) {
  const options = { list: false, only: null, verbose: false, includeExtra: false, logDir: null, json: null, packageFile: null, roots: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const value = () => {
      const next = argv[(i += 1)];
      if (next === undefined) throw new Error(`${arg} needs a value`);
      return next;
    };
    if (arg === "--list") options.list = true;
    else if (arg === "--verbose") options.verbose = true;
    else if (arg === "--include-extra") options.includeExtra = true;
    else if (arg === "--only") options.only = value();
    else if (arg === "--log-dir") options.logDir = value();
    else if (arg === "--json") options.json = value();
    else if (arg === "--package") options.packageFile = value();
    else if (arg === "--roots") options.roots = value().split(",").filter(Boolean);
    else if (arg === "--help" || arg === "-h") options.help = true;
    else throw new Error(`unknown argument ${arg}`);
  }
  return options;
}

function runLeaf(leaf, { cwd, env, logFile, verbose }) {
  return new Promise((resolve) => {
    const started = Date.now();
    const log = createWriteStream(logFile);
    let output = "";
    const child = spawn(leaf.command, { cwd, env, shell: true, stdio: ["ignore", "pipe", "pipe"] });
    const onData = (chunk) => {
      const text = chunk.toString("utf8");
      output += text;
      log.write(text);
      if (verbose) process.stdout.write(text);
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    child.on("error", (error) => {
      onData(Buffer.from(`runner could not start the command: ${error.message}\n`));
    });
    child.on("close", (code, signal) => {
      log.end();
      resolve({ code: code ?? (signal ? 128 : 1), signal, output, durationMs: Date.now() - started });
    });
  });
}

export async function main(argv = process.argv.slice(2)) {
  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    console.error(`run-tests: ${error.message}`);
    return 2;
  }
  if (options.help) {
    console.log("Usage: node scripts/run-tests.mjs [--list] [--only <substr>] [--verbose] [--include-extra] [--log-dir <dir>] [--json <file>] [--package <package.json>] [--roots a,b]");
    return 0;
  }
  const packageFile = path.resolve(options.packageFile ?? path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "package.json"));
  const cwd = path.dirname(packageFile);
  const scripts = JSON.parse(readFileSync(packageFile, "utf8")).scripts ?? {};
  const rootsFromPackage = [...(options.roots ?? DEFAULT_ROOTS)];
  if (options.includeExtra) rootsFromPackage.push(...EXTRA_ROOTS.filter((name) => name in scripts));
  // Optional, Docker-based installer matrix: never part of the default groups.
  if (process.env.METIS_RUN_INSTALLER_MATRIX === "1" && "test:installer-matrix" in scripts) {
    rootsFromPackage.push("test:installer-matrix");
  }

  let leaves;
  try {
    leaves = expandGroups(scripts, rootsFromPackage);
  } catch (error) {
    console.error(`run-tests: ${error.message}`);
    return 2;
  }
  if (options.only) leaves = leaves.filter((leaf) => leaf.label.includes(options.only) || leaf.command.includes(options.only));
  if (!leaves.length) {
    console.error("run-tests: no test group matches");
    return 2;
  }
  if (options.list) {
    for (const leaf of leaves) console.log(`${leaf.label}\n     ${leaf.command.length > 160 ? `${leaf.command.slice(0, 157)}...` : leaf.command}`);
    return 0;
  }

  const logDir = options.logDir ? path.resolve(options.logDir) : mkdtempSync(path.join(os.tmpdir(), "metis-tests-"));
  mkdirSync(logDir, { recursive: true });
  const binDir = path.join(cwd, "node_modules", ".bin");
  const env = { ...process.env, PATH: `${binDir}${path.delimiter}${process.env.PATH ?? ""}` };

  console.log(`run-tests: ${leaves.length} groups, logs in ${logDir}`);
  const results = [];
  const startedAll = Date.now();
  for (const leaf of leaves) {
    const logFile = path.join(logDir, `${String(leaf.id).padStart(2, "0")}-${leaf.script.replace(/[^A-Za-z0-9_.-]/g, "_")}.log`);
    if (options.verbose) console.log(`\n=== ${leaf.label}\n$ ${leaf.command}`);
    const run = await runLeaf(leaf, { cwd, env, logFile, verbose: options.verbose });
    const counts = parseCounts(run.output);
    const red = run.code !== 0 || (counts.fail ?? 0) > 0;
    const result = { ...leaf, code: run.code, red, durationMs: run.durationMs, ...counts, failed: red ? failedNames(run.output) : [], logFile };
    results.push(result);
    const detail = [
      counts.pass !== null ? `${counts.pass} pass` : null,
      `${counts.fail ?? (red ? "?" : 0)} fail`,
      counts.skipped ? `${counts.skipped} skipped` : null,
      red ? `exit ${run.code}` : null,
    ].filter(Boolean).join(", ");
    console.log(`${red ? "FAIL" : "ok  "} ${leaf.label}  [${formatDuration(run.durationMs)}; ${detail}]`);
    if (red) {
      for (const name of result.failed) console.log(`       - ${name}`);
      console.log(`       log: ${logFile}`);
      if (!options.verbose) for (const line of redReport(run.output)) console.log(line);
    }
  }

  const redGroups = results.filter((result) => result.red);
  const totalFail = results.reduce((sum, result) => sum + (result.fail ?? 0), 0);
  console.log(`\nrun-tests summary: ${results.length - redGroups.length}/${results.length} groups green, ${redGroups.length} red, ${totalFail} failing tests counted, ${formatDuration(Date.now() - startedAll)} total`);
  for (const result of redGroups) console.log(`  RED ${result.label} (${result.fail ?? "?"} fail, exit ${result.code})`);
  if (options.json) {
    writeFileSync(path.resolve(options.json), `${JSON.stringify({ groups: results.map(({ output, ...rest }) => rest), red: redGroups.length }, null, 2)}\n`);
  }
  return redGroups.length ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().then((code) => process.exit(code));
}

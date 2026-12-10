#!/usr/bin/env node
// Platform smoke: start the production server against an EMPTY temporary data
// directory on a free port and probe GET /api/system/version (unauthenticated JSON, the same probe the
// installers use). /api/status is NOT used: it reports 503 without a running
// worker and probes fixed local gateway ports, so it is not hermetic.
// Requires a finished `pnpm build`. Works on Linux, macOS and Windows.
//
//   node scripts/smoke-server-start.mjs [--timeout <seconds>] [--dev]
//
// Exit codes: 0 = healthy, 1 = server did not become healthy, 2 = usage error.

import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);

function parseArgs(argv) {
  const out = { timeout: 180, dev: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--timeout") out.timeout = Number(argv[++i]);
    else if (arg === "--dev") out.dev = true;
    else if (arg === "--help" || arg === "-h") out.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!Number.isFinite(out.timeout) || out.timeout <= 0) throw new Error("--timeout must be a positive number");
  return out;
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`smoke: ${error.message}`);
    return 2;
  }
  if (args.help) {
    console.log("Usage: node scripts/smoke-server-start.mjs [--timeout <seconds>] [--dev]");
    return 0;
  }

  const dataDir = await mkdtemp(path.join(os.tmpdir(), "metis-smoke-"));
  const port = await freePort();
  const tsxCli = require.resolve("tsx/cli");
  const env = {
    ...process.env,
    NODE_ENV: args.dev ? "development" : "production",
    NEXT_TELEMETRY_DISABLED: "1",
    PORT: String(port),
    AI_CHAT_HOST: "127.0.0.1",
    CHAT_DATA_DIR: dataDir,
  };
  const output = [];
  const child = spawn(process.execPath, [tsxCli, "server.mjs"], { cwd: repoRoot, env, stdio: ["ignore", "pipe", "pipe"] });
  let exited = null;
  child.on("exit", (code, signal) => { exited = { code, signal }; });
  for (const stream of [child.stdout, child.stderr]) {
    stream.on("data", (chunk) => {
      output.push(String(chunk));
      if (output.length > 400) output.shift();
    });
  }

  const deadline = Date.now() + args.timeout * 1000;
  let healthy = false;
  let lastError = "no response yet";
  let earlyExit = null;
  while (Date.now() < deadline && !exited) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/system/version`, { signal: AbortSignal.timeout(5000) });
      if (response.status === 200) {
        const body = await response.json();
        healthy = typeof body === "object" && body !== null;
        if (healthy) break;
        lastError = "version body was not a JSON object";
      } else {
        lastError = `HTTP ${response.status}`;
      }
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    await sleep(1000);
  }

  earlyExit = exited; // an exit seen before we stop the child is a real crash
  if (!exited) child.kill();
  await sleep(500);
  if (process.platform === "win32" && !exited) spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  await rm(dataDir, { recursive: true, force: true }).catch(() => {});

  if (healthy) {
    console.log(`smoke: ok (platform=${process.platform} arch=${process.arch} node=${process.version} port=${port})`);
    return 0;
  }
  console.error(`smoke: FAILED (${earlyExit ? `server exited early ${JSON.stringify(earlyExit)}` : lastError})`);
  console.error(output.join("").split("\n").slice(-40).join("\n"));
  return 1;
}

process.exitCode = await main();

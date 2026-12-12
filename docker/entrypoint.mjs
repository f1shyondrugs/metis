// Container supervisor: creates per-volume secrets, starts the app, waits for it,
// then starts the MCP gateway and the worker. If any process dies, the others are
// stopped and the container exits non-zero so Docker restarts it.
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const root = process.env.AI_CHAT_ROOT || "/opt/metis";
const dataDir = process.env.CHAT_DATA_DIR || "/data";
const port = Number(process.env.PORT || 3100);
const baseUrl = `http://127.0.0.1:${port}`;
const startupTimeoutMs = positive(process.env.METIS_STARTUP_TIMEOUT_SECONDS, 300) * 1000;
const stopGraceMs = 20_000;
const monitorEveryMs = 30_000;

const children = new Map();
let stopping = false;
let exitCode = 0;

function positive(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

// Never pass secret values into this function.
function log(code, message, fields = {}) {
  const extra = Object.entries(fields)
    .map(([key, value]) => ` ${key}=${JSON.stringify(value)}`)
    .join("");
  process.stdout.write(`${new Date().toISOString()} [metis-docker] ${code} ${message}${extra}\n`);
}

class StartupError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function prepareDirectories() {
  try {
    fs.accessSync(dataDir, fs.constants.W_OK | fs.constants.X_OK);
    for (const dir of ["home", "workspace", "mcp-state", "secrets"]) {
      fs.mkdirSync(path.join(dataDir, dir), { recursive: true, mode: 0o700 });
    }
  } catch (error) {
    throw new StartupError(
      "DATA_DIR_NOT_WRITABLE",
      `${dataDir} is not writable for uid ${process.getuid()} (${error.code || error.message}); mount a volume owned by that uid`,
    );
  }
  fs.mkdirSync("/tmp/next-cache", { recursive: true, mode: 0o700 });
}

const isSecretsKey = (value) => /^[0-9a-f]{64}$/i.test(value) || Buffer.from(value, "base64").length === 32;
const isToken = (value) => value.length >= 32 && !/\s/.test(value);

// An explicit environment value wins. Otherwise the value lives in the data volume
// and is created once; an existing but unusable file is never overwritten.
function secret({ name, file, valid, create, code }) {
  const provided = process.env[name]?.trim();
  if (provided) {
    if (!valid(provided)) throw new StartupError(code, `${name} from the environment has an invalid format`);
    log("SECRET_FROM_ENV", `${name} is taken from the environment`);
    return provided;
  }
  const target = path.join(dataDir, "secrets", file);
  if (!fs.existsSync(target)) {
    create();
    const temporary = `${target}.${process.pid}.tmp`;
    fs.rmSync(temporary, { force: true });
    fs.writeFileSync(temporary, `${crypto.randomBytes(32).toString("hex")}\n`, { flag: "wx", mode: 0o600 });
    fs.linkSync(temporary, target); // fails instead of replacing an existing secret
    fs.rmSync(temporary);
    log("SECRET_CREATED", `${name} created in the data volume`, { file: target });
  }
  const value = fs.readFileSync(target, "utf8").trim();
  if (!valid(value)) throw new StartupError(code, `${target} is damaged; restore it from a backup`);
  return value;
}

function loadSecrets() {
  process.env.AI_CHAT_SECRETS_KEY = secret({
    name: "AI_CHAT_SECRETS_KEY",
    file: "secrets-key",
    valid: isSecretsKey,
    code: "SECRETS_KEY_INVALID",
    create() {
      // A new key could not decrypt what an existing database already stores.
      if (fs.existsSync(path.join(dataDir, "chat.sqlite"))) {
        throw new StartupError(
          "SECRETS_KEY_MISSING",
          "the database exists but its secrets key is gone; restore secrets/secrets-key or set AI_CHAT_SECRETS_KEY",
        );
      }
    },
  });
  process.env.MCP_BEARER_TOKEN = secret({
    name: "MCP_BEARER_TOKEN",
    file: "mcp-token",
    valid: isToken,
    code: "MCP_TOKEN_INVALID",
    create() {},
  });
}

function start(role, resolveService) {
  const service = resolveService(root, role, process.env);
  const child = spawn(service.command, service.args, { cwd: service.cwd, env: service.env, stdio: "inherit" });
  const entry = { child, done: false };
  entry.exited = new Promise((resolve) => {
    const finish = (code, signal, error) => {
      if (entry.done) return;
      entry.done = true;
      if (stopping) log("CHILD_STOPPED", `${role} stopped`, { code, signal });
      else {
        log("CHILD_EXITED", `${role} exited unexpectedly`, { code, signal, ...(error && { error }) });
        void shutdown(1, `${role} exited`);
      }
      resolve();
    };
    child.on("exit", (code, signal) => finish(code, signal));
    child.on("error", (error) => finish(null, null, error.code || error.message));
  });
  children.set(role, entry);
  log("CHILD_STARTED", `${role} started`, { pid: child.pid });
}

async function shutdown(code, reason) {
  if (stopping) return;
  stopping = true;
  exitCode = code;
  log("STOPPING", "stopping all processes", { reason });
  const running = [...children].filter(([, entry]) => !entry.done);
  for (const [, entry] of running) entry.child.kill("SIGTERM");
  const timer = setTimeout(() => {
    for (const [role, entry] of running) {
      if (entry.done) continue;
      log("STOP_TIMEOUT", `${role} ignored SIGTERM, sending SIGKILL`, { graceMs: stopGraceMs });
      entry.child.kill("SIGKILL");
    }
  }, stopGraceMs);
  await Promise.all(running.map(([, entry]) => entry.exited));
  clearTimeout(timer);
  log("STOPPED", "all processes stopped", { exitCode });
  process.exit(exitCode);
}

async function appState() {
  try {
    const response = await fetch(`${baseUrl}/api/system/version`, { signal: AbortSignal.timeout(5000) });
    await response.body?.cancel();
    return response.ok ? "" : `app answered HTTP ${response.status}`;
  } catch (error) {
    return `app not reachable (${error.cause?.code || error.name})`;
  }
}

// /api/status answers 503 while the worker is down, so the body decides.
async function serviceState() {
  try {
    const response = await fetch(`${baseUrl}/api/status`, { signal: AbortSignal.timeout(8000) });
    const body = await response.json();
    const down = ["worker", "mcp"].filter((name) => !body[name]?.ok);
    return down.length ? `not ready: ${down.join(", ")}` : "";
  } catch (error) {
    return `status not readable (${error.cause?.code || error.name})`;
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(what, probe) {
  const started = Date.now();
  let lastLog = started;
  while (!stopping) {
    const reason = await probe();
    const elapsed = Math.round((Date.now() - started) / 1000);
    if (!reason) {
      log("READY", `${what} is ready`, { seconds: elapsed });
      return;
    }
    if (Date.now() - started >= startupTimeoutMs) {
      throw new StartupError("STARTUP_TIMEOUT", `${what} not ready after ${elapsed}s: ${reason}`);
    }
    if (Date.now() - lastLog >= 10_000) {
      lastLog = Date.now();
      log("WAITING", `waiting for ${what} health`, { seconds: elapsed, reason });
    }
    await sleep(1000);
  }
}

async function monitor() {
  let previous = "";
  while (!stopping) {
    await sleep(monitorEveryMs);
    const reason = await serviceState();
    if (stopping || reason === previous) continue;
    previous = reason;
    if (reason) log("HEALTH_DEGRADED", "services are unhealthy", { reason });
    else log("HEALTH_RECOVERED", "services are healthy again");
  }
}

async function main() {
  process.on("SIGTERM", () => void shutdown(0, "SIGTERM"));
  process.on("SIGINT", () => void shutdown(0, "SIGINT"));
  if (process.getuid() === 0) {
    throw new StartupError("ROOT_NOT_SUPPORTED", "run the container as the image user (uid 10001), not as root");
  }
  prepareDirectories();
  loadSecrets();
  const { resolveService } = createRequire(import.meta.url)(path.join(root, "scripts/run-installed-service.cjs"));
  log("STARTING", "starting Metis", { uid: process.getuid(), dataDir, port });
  start("app", resolveService);
  await waitFor("app", appState);
  if (stopping) return;
  start("mcp", resolveService);
  start("worker", resolveService);
  await waitFor("services", serviceState);
  await monitor();
}

main().catch((error) => {
  log(error.code || "SUPERVISOR_FAILED", error.message);
  if (children.size) void shutdown(1, "startup failed");
  else process.exit(1);
});

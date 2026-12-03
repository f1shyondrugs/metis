import { execFile } from "node:child_process";
import { accessSync, constants, existsSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { providerProcessEnv } from "./process-env";
import { getDatabase } from "@/server/db/sqlite";
import {
  activeManagedRuntime, bundledRuntimeVersion, checkedRuntimeArtifact, effectiveManagedRuntime, runtimeCompatibility,
  isManagedRuntimeAvailable, managedCliManifest, managedCliRoot, managedRuntimePackages,
  type ManagedRuntimeId,
} from "./managed-cli";

const exec = promisify(execFile);
const checkInterval = 12 * 60 * 60_000;
const failedCheckRetry = 10 * 60_000;
const lockLifetime = 6 * 60_000;
const stable = /^\d{1,8}\.\d{1,8}\.\d{1,8}$/;
type RuntimePhase = "installing_runtime" | "updating_runtime";
type RuntimeState = { checkedAt?: number; latest?: string; phase?: RuntimePhase; failed?: boolean };

function stateFile(id: ManagedRuntimeId, name: string) { return path.join(managedCliRoot(id), name); }
function readJson<T>(file: string): T | null {
  try { return JSON.parse(readFileSync(file, "utf8")) as T; } catch { return null; }
}

async function publish(file: string, value: unknown) {
  const temp = file + "." + randomBytes(8).toString("hex") + ".tmp";
  try {
    await writeFile(temp, JSON.stringify(value), { flag: "wx", mode: 0o600 });
    await rename(temp, file);
  } finally {
    await rm(temp, { force: true });
  }
}

export function runtimeAutoUpdate(id: ManagedRuntimeId) {
  const value = readJson<{ enabled?: unknown }>(stateFile(id, "auto-update.json"))?.enabled;
  return typeof value === "boolean" ? value : activeManagedRuntime(id)?.tracking !== "pinned";
}

export async function setRuntimeAutoUpdate(id: ManagedRuntimeId, enabled: boolean) {
  if (!isManagedRuntimeAvailable(id)) throw new Error("This runtime is temporarily unavailable.");
  await mkdir(managedCliRoot(id), { recursive: true, mode: 0o700 });
  await publish(stateFile(id, "auto-update.json"), { enabled });
}

function leaseDatabase(id: ManagedRuntimeId, readOnly: boolean) {
  const db = new DatabaseSync(stateFile(id, "install-lease.sqlite"), { readOnly });
  db.exec("PRAGMA busy_timeout = 1500");
  if (!readOnly) db.exec("CREATE TABLE IF NOT EXISTS runtime_lease (slot INTEGER PRIMARY KEY, token TEXT NOT NULL, expires INTEGER NOT NULL)");
  return db;
}

function readLease(id: ManagedRuntimeId) {
  if (!existsSync(stateFile(id, "install-lease.sqlite"))) return undefined;
  const db = leaseDatabase(id, true);
  try { return db.prepare("SELECT token, expires FROM runtime_lease WHERE slot = 1").get() as { token: string; expires: number } | undefined; }
  catch { return undefined; }
  finally { db.close(); }
}

function running(id: ManagedRuntimeId) { return (readLease(id)?.expires ?? 0) > Date.now(); }

export function managedRuntimeStatus(id: ManagedRuntimeId) {
  const state = readJson<RuntimeState>(stateFile(id, "status.json"));
  return {
    autoUpdate: runtimeAutoUpdate(id),
    latest: state?.latest ?? null,
    phase: running(id) ? state?.phase ?? null : null,
    failed: !running(id) && state?.failed === true,
  };
}

async function lockRuntime(id: ManagedRuntimeId) {
  await mkdir(managedCliRoot(id), { recursive: true, mode: 0o700 });
  const token = randomBytes(16).toString("hex");
  const now = Date.now();
  const db = leaseDatabase(id, false);
  try {
    const acquired = db.prepare(`INSERT INTO runtime_lease (slot, token, expires) VALUES (1, ?, ?)
      ON CONFLICT(slot) DO UPDATE SET token = excluded.token, expires = excluded.expires
      WHERE runtime_lease.expires <= ?`).run(token, now + lockLifetime, now);
    if (!acquired.changes) return null;
  } finally { db.close(); }
  return {
    owns: () => readLease(id)?.token === token,
    release() {
      const current = leaseDatabase(id, false);
      try { current.prepare("DELETE FROM runtime_lease WHERE slot = 1 AND token = ?").run(token); }
      finally { current.close(); }
    },
  };
}

function compareStable(a: string, b: string) {
  const x = a.split(".").map(Number), y = b.split(".").map(Number);
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2];
}

function packageSelector(id: ManagedRuntimeId, bundled: string | null) {
  const { packageName } = managedRuntimePackages[id];
  if ("binary" in managedRuntimePackages[id]) return packageName + "@latest";
  if (!bundled || !stable.test(bundled)) return null;
  const [major, minor] = bundled.split(".");
  return packageName + (major === "0" ? `@~0.${minor}.0` : `@^${major}.0.0`);
}

function npmInvocation() {
  return process.platform === "win32"
    ? { executable: process.execPath, prefix: [path.join(path.dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js")] }
    : { executable: "npm", prefix: [] };
}

async function npm(command: string[], home: string, timeout: number, signal?: AbortSignal) {
  const { executable, prefix } = npmInvocation();
  const userConfig = path.join(home, "user.npmrc");
  const globalConfig = path.join(home, "global.npmrc");
  await Promise.all([writeFile(userConfig, "", { mode: 0o600 }), writeFile(globalConfig, "", { mode: 0o600 })]);
  const { stdout } = await exec(executable, [
    ...prefix, "--userconfig", userConfig, "--globalconfig", globalConfig, "--cache", path.join(home, "cache"),
    "--fetch-retries=0", "--loglevel=error", ...command,
  ], { timeout, signal, maxBuffer: 128_000, cwd: home, env: { ...providerProcessEnv(), HOME: home, USERPROFILE: home } });
  return stdout;
}

async function newest(id: ManagedRuntimeId, bundled: string | null, home: string, signal?: AbortSignal) {
  const selector = packageSelector(id, bundled);
  if (!selector) return null;
  const data = JSON.parse(await npm(["view", selector, "version", "--json"], home, 20_000, signal)) as unknown;
  const releases = Array.isArray(data) ? data : [data];
  return releases.filter((item): item is string => typeof item === "string" && stable.test(item) &&
    runtimeCompatibility(id, bundled, item)).sort(compareStable).at(-1) ?? null;
}

async function smoke(id: ManagedRuntimeId, artifact: string, version: string, home: string) {
  const spec = managedRuntimePackages[id];
  const options = { timeout: 12_000, maxBuffer: 48_000, cwd: home, env: { ...providerProcessEnv(), HOME: home, USERPROFILE: home } };
  if ("binary" in spec) {
    const { stdout, stderr } = process.platform === "win32"
      ? await exec("cmd.exe", ["/d", "/s", "/c", `"${artifact}" --version`], options)
      : await exec(artifact, ["--version"], options);
    if (!(stdout + stderr).includes(version)) throw new Error("Runtime binary version check failed.");
  } else {
    await exec(process.execPath, ["--input-type=module", "-e",
      "const mod=await import(process.argv[1]);for(const key of JSON.parse(process.argv[2]))if(!mod[key])throw Error('Required SDK export is missing')",
      pathToFileURL(artifact).href, JSON.stringify(spec.exports)], options);
  }
}

function externalRuntimeAvailable(id: ManagedRuntimeId) {
  if (id !== "grok" && id !== "opencode") return false;
  const name = managedRuntimePackages[id].binary;
  const names = process.platform === "win32" ? [name + ".cmd", name + ".exe", name + ".bat"] : [name];
  return (process.env.PATH || "").split(path.delimiter).some(dir => path.isAbsolute(dir) && names.some(file => {
    try { accessSync(path.join(dir, file), constants.X_OK); return true; } catch { return false; }
  }));
}

async function installRuntime(id: ManagedRuntimeId, options: {
  manual?: boolean; version?: string; onPhase?: (phase: RuntimePhase) => void; signal?: AbortSignal;
} = {}) {
  const bundled = bundledRuntimeVersion(id);
  const already = effectiveManagedRuntime(id);
  const fallback = already?.version ?? bundled;
  const canRun = Boolean(fallback) || externalRuntimeAvailable(id);
  if (!options.manual && !running(id)) {
    const state = readJson<RuntimeState>(stateFile(id, "status.json"));
    if (canRun) {
      if (!runtimeAutoUpdate(id)) return;
      const interval = state?.failed ? failedCheckRetry : checkInterval;
      if (state?.checkedAt && Date.now() - state.checkedAt < interval) return;
    } else if (state?.failed && state.checkedAt && Date.now() - state.checkedAt < 60_000) {
      throw new Error("The last runtime installation failed. Retry in a minute or use Settings → Models → Versions.");
    }
  }
  const lock = await lockRuntime(id);
  if (!lock) {
    if (options.manual) throw new Error("This runtime is already being prepared.");
    const expires = Date.now() + 170_000;
    while (running(id) && Date.now() < expires) {
      options.signal?.throwIfAborted();
      const phase = managedRuntimeStatus(id).phase;
      if (phase) options.onPhase?.(phase);
      await sleep(350, undefined, { signal: options.signal });
    }
    if (!effectiveManagedRuntime(id) && !canRun) throw new Error("The runtime is not installed yet. Retry or install it in Settings → Models → Versions.");
    return;
  }
  const statePath = stateFile(id, "status.json");
  let home: string | undefined;
  let staged: string | undefined;
  let latest: string | undefined;
  try {
    options.signal?.throwIfAborted();
    home = await mkdtemp(stateFile(id, ".npm-"));
    const version = options.version ?? await newest(id, bundled, home, options.signal);
    if (!version || !runtimeCompatibility(id, bundled, version)) throw new Error("No compatible runtime release was found.");
    latest = version;
    const tracking = options.version ? "pinned" : "latest";
    if (already?.version === version) {
      if (options.manual && already.tracking !== tracking) {
        await publish(managedCliManifest(id), { version, release: path.basename(already.root), tracking });
      }
      if (options.version) await setRuntimeAutoUpdate(id, false);
    } else if (options.manual || !fallback || !stable.test(fallback) || compareStable(version, fallback) > 0) {
      const phase = canRun ? "updating_runtime" : "installing_runtime";
      await publish(statePath, { checkedAt: Date.now(), latest, phase });
      options.onPhase?.(phase);
      staged = await mkdtemp(stateFile(id, ".stage-"));
      await npm(["install", "--prefix", staged, "--no-save", "--ignore-scripts", "--no-audit", "--no-fund",
        `${managedRuntimePackages[id].packageName}@${version}`], home, 120_000, options.signal);
      const artifact = checkedRuntimeArtifact(id, staged, version);
      await smoke(id, artifact, version, home);
      options.signal?.throwIfAborted();
      if (!lock.owns()) throw new Error("Runtime installation lost its lock.");
      if (options.manual || !canRun || runtimeAutoUpdate(id)) {
        const release = version + "." + randomBytes(6).toString("hex");
        await rename(staged, stateFile(id, release));
        staged = undefined;
        await publish(managedCliManifest(id), { version, release, tracking });
        if (options.version) await setRuntimeAutoUpdate(id, false);
      }
    }
    await publish(statePath, { checkedAt: Date.now(), latest });
  } catch (error) {
    if (lock.owns()) await publish(statePath, { checkedAt: Date.now(), latest, failed: true });
    if (options.manual || !canRun || options.signal?.aborted) throw error;
  } finally {
    if (staged) await rm(staged, { recursive: true, force: true });
    if (home) await rm(home, { recursive: true, force: true });
    lock.release();
  }
}

export function installProviderRuntime(id: ManagedRuntimeId, version?: string) {
  if (!isManagedRuntimeAvailable(id)) throw new Error("This runtime is temporarily unavailable.");
  return installRuntime(id, { manual: true, version });
}

export function providerRuntimeIds(providerKey: string): readonly ManagedRuntimeId[] {
  return Object.keys(managedRuntimePackages).filter(isManagedRuntimeAvailable)
    .filter(id => managedRuntimePackages[id].providerKey === providerKey);
}

export async function refreshConfiguredProviderRuntimes() {
  const rows = getDatabase().prepare(
    "SELECT DISTINCT provider_key FROM provider_connections WHERE enabled = 1 AND COALESCE(json_extract(config, '$.pendingOAuthFlow'), 0) != 1",
  ).all() as Array<{ provider_key: string }>;
  for (const { provider_key } of rows) {
    await prepareProviderRuntimes(provider_key).catch(() => undefined);
  }
}

export async function prepareProviderRuntimes(providerKey: string, options: {
  signal?: AbortSignal; onPhase?: (phase: RuntimePhase, name: string) => void;
} = {}) {
  for (const id of providerRuntimeIds(providerKey)) {
    let last: RuntimePhase | undefined;
    try {
      await installRuntime(id, { signal: options.signal, onPhase: (phase) => {
        if (last === phase) return;
        last = phase;
        options.onPhase?.(phase, managedRuntimePackages[id].name);
      } });
    } catch (error) {
      if (options.signal?.aborted || (!bundledRuntimeVersion(id) && !effectiveManagedRuntime(id) && !externalRuntimeAvailable(id))) throw error;
      // A management failure must not make an otherwise working runtime unavailable.
    }
  }
}

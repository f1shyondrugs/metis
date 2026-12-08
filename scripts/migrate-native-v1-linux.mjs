// One-time bridge for the native Linux V1 systemd installer.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify, parseArgs, parseEnv } from "node:util";
import { fileURLToPath } from "node:url";
import { activatePackage, snapshotDatabase, waitForPackageHealth } from "./package-update-core.mjs";

const run = promisify(execFile);
const roles = ["app", "worker", "mcp"];
const legacyArgs = {
  app: ["node_modules/tsx/dist/cli.mjs", "server.mjs"],
  worker: ["node_modules/tsx/dist/cli.mjs", "worker.ts"],
  mcp: ["lib/mcp-core/gateway-core.mjs"],
};
const originalName = ".metis-v1-run-service.sh";
const bridgeDirName = ".metis-v1-bridge";
const launcherName = "run-installed-service.cjs";
const migrationBackup = "metis-before-v1-migration.sqlite";
const legacyHealthError = "The original Metis installation is not healthy; migration did not switch it.";
const dispatcher = [
  "#!/usr/bin/env bash",
  "set -euo pipefail",
  '# metis-v1-package-bridge-v1',
  'root="$(cd -- "$(dirname -- "$0")" && pwd -P)"',
  'original="$root/.metis-v1-run-service.sh"',
  'if [[ ! -e "$root/.metis-release.json" ]]; then exec "$original" "$@"; fi',
  'if [[ $# == 2 && "$1" == "$root/node_modules/tsx/dist/cli.mjs" && "$2" == "$root/server.mjs" ]]; then',
  "  role=app",
  'elif [[ $# == 2 && "$1" == "$root/node_modules/tsx/dist/cli.mjs" && "$2" == "$root/worker.ts" ]]; then',
  "  role=worker",
  'elif [[ $# == 1 && "$1" == "$root/lib/mcp-core/gateway-core.mjs" ]]; then',
  "  role=mcp",
  "else",
  '  printf "Unexpected Metis legacy service arguments.\\n" >&2; exit 64',
  "fi",
  'exec "$original" "$root/.metis-v1-bridge/run-installed-service.cjs" "$role"',
  "",
].join("\n");
const dispatcherBytes = Buffer.from(dispatcher);

function owned(file, uid, kind = "file") {
  const stat = fs.lstatSync(file);
  if (stat.uid !== uid || (kind === "directory" ? !stat.isDirectory() : !stat.isFile())) {
    throw Error("Unexpected ownership or symlink at migration path: " + file);
  }
  return stat;
}
function ownedPath(file, uid, kind) {
  if (!path.isAbsolute(file) || path.resolve(file) !== fs.realpathSync(file) || path.resolve(file) === "/") {
    throw Error("Migration requires canonical existing paths: " + file);
  }
  owned(file, uid, kind);
  return file;
}
function ownedFile(file, uid, maxBytes = 256 * 1024) {
  if (owned(file, uid).size > maxBytes) throw Error("Unexpected migration file size: " + file);
  return fs.readFileSync(file);
}
function exists(file) {
  try { fs.lstatSync(file); return true; }
  catch (error) { if (error.code === "ENOENT") return false; throw error; }
}

function durableFile(file, content, mode) {
  const temporary = file + "." + randomUUID() + ".tmp";
  let fd;
  try {
    fd = fs.openSync(temporary, "wx", mode);
    fs.writeFileSync(fd, content);
    fs.fchmodSync(fd, mode);
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;
    fs.renameSync(temporary, file);
    const parent = fs.openSync(path.dirname(file), "r");
    try { fs.fsyncSync(parent); } finally { fs.closeSync(parent); }
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
    fs.rmSync(temporary, { force: true });
  }
}

export function parseLegacyUnit(text) {
  const result = {};
  for (const line of text.split("\n")) {
    const sep = line.indexOf("=");
    if (sep > 0) result[line.slice(0, sep)] = line.slice(sep + 1);
  }
  return result;
}

function unitNames(service) {
  return [service + ".service", service + "-worker.service", service + "-mcp.service"];
}

function legacyUnitMatches(text, root, name, role, username, recovering) {
  const unit = parseLegacyUnit(text);
  // Keep the installed unit and sandbox settings; reject nonstandard launchers,
  // user-side units and drop-ins instead of guessing at their effective config.
  const argv = unit.ExecStart?.match(/argv\[\]=(.*?) ; ignore_errors=no(?: ;| \})/)?.[1];
  const wrapper = path.join(root, "run-service.sh");
  const expected = [wrapper, ...legacyArgs[role].map(p => path.join(root, p))].join(" ");
  if (unit.LoadState !== "loaded" || unit.FragmentPath !== "/etc/systemd/system/" + name ||
      unit.WorkingDirectory !== root || unit.User !== username || unit.DynamicUser !== "no" ||
      unit.DropInPaths || unit.EnvironmentFiles ||
      !unit.ExecStart?.startsWith("{ path=" + wrapper + " ;") || argv !== expected ||
      (!recovering && unit.ActiveState !== "active")) {
    throw Error("Unsupported or changed V1 service layout: " + name + ". Use a manual migration for customized units.");
  }
}

function readLegacyIdentity(installDir, service, uid) {
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(service)) throw Error("Invalid Metis service name");
  const root = ownedPath(path.resolve(installDir), uid, "directory");
  // Whitespace and systemd escape characters make the argv inspection ambiguous.
  if (!/^\/[A-Za-z0-9_./-]+$/.test(root)) throw Error("Unsupported V1 installation path");
  const file = p => path.join(root, p);
  const info = JSON.parse(ownedFile(file(".metis-ai-install.json"), uid, 16 * 1024));
  const env = parseEnv(ownedFile(file(".env"), uid).toString("utf8"));
  if (info.os !== "linux" || info.installMethod !== "native" || info.serviceName !== service ||
      info.installDir !== root || env.AI_CHAT_INSTALL_DIR !== root || env.AI_CHAT_ROOT !== root ||
      env.AI_CHAT_SERVICE_NAME !== service || env.CHAT_DATA_DIR !== info.dataDir ||
      (env.METIS_DOCKER && !["0", "false"].includes(env.METIS_DOCKER))) {
    throw Error("The paths, service name and metadata do not identify a standard native V1 installation.");
  }
  const version = JSON.parse(ownedFile(file("package.json"), uid, 128 * 1024)).version;
  if (!/^1\.0\.(25|26|27|28)$/.test(version)) {
    throw Error("This migration supports the standard Linux installers v1.0.25 through v1.0.28.");
  }
  const data = ownedPath(info.dataDir, uid, "directory");
  const database = ownedPath(env.CHAT_DB_PATH || path.join(data, "chat.sqlite"), uid, "file");
  if (data === root || !database.startsWith(data + path.sep)) {
    throw Error("Database must be an existing file in the registered data directory.");
  }
  const port = Number(env.PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error("Invalid registered web port");
  const pointer = file(".metis-release.json");
  const marker = file(".metis-package-updates-v1");
  const journal = path.join(data, "metis-package-transaction.json");
  let recovering = false;
  if (exists(journal)) {
    const transaction = JSON.parse(ownedFile(journal, uid, 64 * 1024));
    if (transaction.installRoot !== root || transaction.schemaVersion !== 1 || transaction.previousPointer !== null) {
      throw Error("Existing package transaction does not belong to this V1 migration.");
    }
    const phases = ["preparing", "prepared", "stopped", "activated", "complete", "rolled-back", "rollback-failed"];
    if (!phases.includes(transaction.phase)) throw Error("Unknown package transaction phase");
    recovering = ["prepared", "stopped", "activated", "rollback-failed"].includes(transaction.phase);
  }
  if (exists(marker) || (exists(pointer) && !recovering)) {
    throw Error("This installation already uses V2. Update it through Settings > Updates.");
  }
  return { root, data, database, port, pointer, recovering };
}

function prepareBridge(root, uid, shippedLauncher) {
  const wrapper = path.join(root, "run-service.sh");
  const original = path.join(root, originalName);
  const dir = path.join(root, bridgeDirName);
  const launcher = path.join(dir, launcherName);
  const mode = owned(wrapper, uid).mode & 0o777;
  const bytes = ownedFile(wrapper, uid);
  if (!exists(original)) {
    if (bytes.equals(dispatcherBytes)) throw Error("Missing original V1 service launcher.");
    durableFile(original, bytes, mode);
  }
  const originalBytes = ownedFile(original, uid);
  if (!bytes.equals(originalBytes) && !bytes.equals(dispatcherBytes)) throw Error("V1 service launcher was changed externally.");
  if (!exists(dir)) fs.mkdirSync(dir, { mode: 0o700 });
  owned(dir, uid, "directory");
  if (!exists(launcher)) durableFile(launcher, shippedLauncher, 0o600);
  if (!ownedFile(launcher, uid).equals(shippedLauncher)) {
    throw Error("Migration launcher differs from the verified package. Retry using the original target release.");
  }
  if (!bytes.equals(dispatcherBytes)) durableFile(wrapper, dispatcherBytes, mode);
}

function restoreLegacy(root, uid) {
  const wrapper = path.join(root, "run-service.sh");
  if (ownedFile(wrapper, uid).equals(dispatcherBytes)) {
    const original = path.join(root, originalName);
    durableFile(wrapper, ownedFile(original, uid), owned(original, uid).mode & 0o777);
  }
}

async function nativeRuntimePreflight(stage) {
  await run(path.join(stage, ".runtime", "node"), ["-e", "require('node:sqlite'); require('node-pty'); require.resolve('tsx')"], {
    cwd: stage, timeout: 30000, maxBuffer: 64 * 1024,
  });
}

function realController(uid, username) {
  const systemctl = "/usr/bin/systemctl";
  const invoke = async (command, args) => (await run(command, args, { timeout: 60000, maxBuffer: 256 * 1024 })).stdout.trim();
  const control = args => uid === 0 ? invoke(systemctl, args) : invoke("/usr/bin/sudo", ["-n", systemctl, ...args]);
  return {
    uid, username,
    show: unit => invoke(systemctl, ["show", unit, "--all", "-p", "LoadState", "-p", "FragmentPath", "-p", "WorkingDirectory",
      "-p", "User", "-p", "DynamicUser", "-p", "DropInPaths", "-p", "EnvironmentFiles", "-p", "ExecStart", "-p", "ActiveState"]),
    async checkAuthority(units) {
      const currentGroups = fs.readFileSync("/proc/self/cgroup", "utf8").split("\n").flatMap(line => line.split("/"));
      if (units.some(unit => currentGroups.includes(unit))) {
        throw Error("Run the migration from a separate host terminal, not from a Metis service it will stop.");
      }
      if (uid === 0) return;
      try {
        for (const operation of ["stop", "start"]) {
          await invoke("/usr/bin/sudo", ["-n", "-l", systemctl, operation, ...units]);
        }
      } catch {
        throw Error("Service control is not available to the installation owner. Authorize sudo in this terminal and retry; do not change the service user.");
      }
    },
    async assertIdle(service) {
      const state = await invoke(systemctl, ["show", "-p", "ActiveState", "--value", service + "-self-update.service"]);
      if (!["inactive", "failed"].includes(state)) throw Error("Another installer update is running.");
    },
    stop: units => control(["stop", ...units]),
    start: units => control(["start", ...units]),
    health: (port, manifest, attempts) => waitForPackageHealth(port, manifest, { attempts }),
    preflight: nativeRuntimePreflight,
  };
}

export async function migrateNativeV1({ installDir, service, tag, archive, shippedLauncher, record = () => {} }, controller) {
  const { uid, username } = controller;
  const { root, data, database, port, pointer, recovering } = readLegacyIdentity(installDir, service, uid);
  const units = unitNames(service);
  const verifyUnits = async resuming => {
    for (const [i, unit] of units.entries()) legacyUnitMatches(await controller.show(unit), root, unit, roles[i], username, resuming);
    await controller.assertIdle(service);
  };
  await verifyUnits(recovering);
  await controller.checkAuthority(units);
  const wrapper = ownedFile(path.join(root, "run-service.sh"), uid);
  if (wrapper.equals(dispatcherBytes) && !recovering) throw Error("An interrupted V1 migration needs inspection.");
  if (!recovering && !await controller.health(port, null, 2)) throw Error(legacyHealthError);
  const backupPath = path.join(data, migrationBackup);
  const manager = {
    async preflight(stage, manifest) {
      await controller.preflight(stage, manifest);
      await verifyUnits(false);
      for (const p of [backupPath, backupPath + ".new"]) if (exists(p)) owned(p, uid);
      const bytes = [database, database + "-wal"].filter(exists).reduce((n, file) => n + owned(file, uid).size, 0);
      const space = fs.statfsSync(data);
      if (space.bavail * space.bsize < bytes + 256 * 1024 ** 2) throw Error("Insufficient space for the V1 database backup");
    },
    async snapshot() {
      const current = readLegacyIdentity(root, service, uid);
      if (current.data !== data || current.database !== database || current.port !== port) {
        throw Error("The existing database path or web port changed during migration.");
      }
      if (!await snapshotDatabase(database, backupPath)) throw Error("No database backup was made.");
      record("v1-database-backup");
      prepareBridge(root, uid, shippedLauncher);
    },
    stop: () => controller.stop(units),
    async start() {
      if (!exists(pointer)) restoreLegacy(root, uid);
      await controller.start(units);
    },
    health: (_slot, manifest) => controller.health(port, manifest, 60),
  };
  const result = await activatePackage({ installRoot: root, dataDir: data, tag, archive, manager, record });
  // The slot pointer is authoritative. Record the normal V2 capability too so
  // a subsequent installer invocation does not re-download a migration package.
  try { durableFile(path.join(root, ".metis-package-updates-v1"), "1\n", 0o600); }
  catch { record("v2-capability-marker-not-written"); }
  return { ...result, backupPath };
}

function cli() {
  const { values } = parseArgs({ options: {
    "install-dir": { type: "string" }, "service-name": { type: "string" },
    tag: { type: "string" }, archive: { type: "string" },
  } });
  if (process.platform !== "linux") throw Error("V1 migration is supported only on native Linux systemd installs.");
  const uid = process.getuid();
  if (!values["install-dir"] || !values["service-name"] || !values.tag || !values.archive) throw Error("Missing V1 migration arguments.");
  return migrateNativeV1({
    installDir: values["install-dir"], service: values["service-name"], tag: values.tag, archive: values.archive,
    shippedLauncher: fs.readFileSync(new URL("./run-installed-service.cjs", import.meta.url)),
    record: phase => console.log("V1 migration: " + phase),
  }, realController(uid, os.userInfo().username));
}

if (process.argv[1] && fs.existsSync(process.argv[1]) && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = await cli();
    console.log("Metis V1 migration complete: " + result.manifest.tag);
    console.log("Pre-migration database backup: " + result.backupPath);
  } catch (error) {
    console.error(error instanceof AggregateError
      ? "V1 migration failed and rollback could not be verified. Preserve the pre-migration backup and inspect the named services."
      : "V1 migration stopped: " + error.message);
    process.exitCode = 1;
  }
}

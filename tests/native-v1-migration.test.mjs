import assert from "node:assert/strict";
import { once } from "node:events";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import * as tar from "tar";
import { migrateNativeV1 } from "../scripts/migrate-native-v1-linux.mjs";
import { waitForPackageHealth } from "../scripts/package-update-core.mjs";

const tag = "v1.0.30";
const name = "metis-migration-fixture";
const launcher = fs.readFileSync(new URL("../scripts/run-installed-service.cjs", import.meta.url));
const roles = ["app", "worker", "mcp"];
const argsOf = root => [
  ["node_modules/tsx/dist/cli.mjs", "server.mjs"],
  ["node_modules/tsx/dist/cli.mjs", "worker.ts"],
  ["lib/mcp-core/gateway-core.mjs"],
].map(arg => arg.map(file => path.join(root, file)));
const original = '#!/bin/bash\nset -euo pipefail\nROOT="$(cd "$(dirname "$0")" && pwd)"\nset -a\n. "$ROOT/.env"\nset +a\ncd "$ROOT"\nexec "$METIS_NODE_BIN" "$@"\n';
const app = invalid => [
  "import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';",
  "const root=process.env.AI_CHAT_ROOT; const fixture=fs.existsSync(path.join(root,'package-manifest.json'));",
  "const release=fixture ? JSON.parse(fs.readFileSync(path.join(root,'package-manifest.json'),'utf8')) : {tag:'v1.0.28',commit:'legacy'};",
  invalid ? "if (fixture) release.commit='incorrect';" : "",
  "const data=process.env.CHAT_DATA_DIR;",
  "http.createServer((req,res)=>{ if(req.url === '/api/status') return res.end(JSON.stringify({worker:{ok:fs.existsSync(path.join(data,'worker-started'))},mcp:{ok:fs.existsSync(path.join(data,'mcp-started'))}}));",
  "if(req.url === '/api/system/version') return res.end(JSON.stringify({release}));",
  "if(req.url === '/') return res.end('<script src=\"/_next/static/main.js\"></script>');",
  "if(req.url === '/_next/static/main.js') return res.end('window.fixture=1;');",
  "res.writeHead(404).end(); }).listen(Number(process.env.PORT),'127.0.0.1');",
].join("\n");
const recordRole = role => "import fs from 'node:fs';import path from 'node:path';fs.writeFileSync(path.join(process.env.CHAT_DATA_DIR,'" + role + "-started'),process.env.AI_CHAT_ROOT);";

async function availablePort() {
  const netServer = net.createServer();
  netServer.listen(0, "127.0.0.1");
  await once(netServer, "listening");
  const port = netServer.address().port;
  await new Promise(resolve => netServer.close(resolve));
  return port;
}

async function fixture(t, { badCandidate = false } = {}) {
  const temp = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "metis-v1-test-"));
  const root = path.join(temp, "existing");
  const data = path.join(temp, "data");
  const payload = path.join(temp, "payload");
  const dbPath = path.join(data, "chat.sqlite");
  const port = await availablePort();
  const uid = process.getuid(), username = os.userInfo().username;
  let processApp;
  const events = [];
  function write(base, file, content, mode = 0o600) {
    const target = path.join(base, file);
    fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
    fs.writeFileSync(target, content, { mode });
  }
  write(root, ".metis-ai-install.json", JSON.stringify({ os: "linux", installMethod: "native", installDir: root, dataDir: data, serviceName: name }));
  write(root, "package.json", JSON.stringify({ version: "1.0.28" }));
  const env = [
    "AI_CHAT_ROOT=" + root, "AI_CHAT_INSTALL_DIR=" + root, "AI_CHAT_SERVICE_NAME=" + name, "CHAT_DATA_DIR=" + data,
    "METIS_NODE_BIN=" + process.execPath, "PORT=" + port, "CHAT_DB_PATH=" + dbPath, "NEXT_DIST_DIR=.next-a",
  ].join("\n") + "\n";
  write(root, ".env", env);
  write(root, "run-service.sh", original, 0o700);
  fs.mkdirSync(data, { mode: 0o700 });
  const db = new DatabaseSync(dbPath);
  db.exec("CREATE TABLE fixture (value TEXT); INSERT INTO fixture VALUES ('keep me')");
  db.close();
  write(data, "sentinel.txt", "keep this too");

  for (const dir of [root, payload]) {
    write(dir, "server.mjs", app(dir === payload && badCandidate));
    write(dir, "node_modules/tsx/dist/cli.mjs", "import fs from 'node:fs'; if(process.argv[2].endsWith('worker.ts')){await import('data:text/javascript,'+encodeURIComponent(fs.readFileSync(process.argv[2],'utf8')))}else{await import(process.argv[2])}");
    write(dir, "worker.ts", recordRole("worker"));
    write(dir, "lib/mcp-core/gateway-core.mjs", recordRole("mcp"));
    write(dir, "packages/mcp-gateway/cli.mjs", recordRole("mcp"));
  }
  write(payload, "next.config.mjs", "export default {}");
  write(payload, ".next/BUILD_ID", "fixture-build\n");
  write(payload, "package-manifest.json", JSON.stringify({ schemaVersion: 1, tag, platform: "linux", arch: process.arch, nodeMajor: 22, buildId: "fixture-build", commit: "candidate-fixture" }));
  // The real stable launcher still switches to and invokes the package's runtime.
  write(payload, ".runtime/node", '#!/bin/bash\nexec ' + JSON.stringify(process.execPath) + ' "$@"\n', 0o755);
  const archive = path.join(temp, "native.tar");
  await tar.c({ cwd: temp, file: archive }, ["payload"]);
  const units = [name + ".service", name + "-worker.service", name + "-mcp.service"];
  const argv = argsOf(root);
  const runner = path.join(root, "run-service.sh");
  const props = units.map((unit, i) => [
    "LoadState=loaded", "FragmentPath=/etc/systemd/system/" + unit,
    "WorkingDirectory=" + root, "User=" + username, "DynamicUser=no", "ActiveState=active",
    "DropInPaths=", "EnvironmentFiles=",
    "ExecStart={ path=" + runner + " ; argv[]=" + [runner, ...argv[i]].join(" ") + " ; ignore_errors=no ; status=0/0 }",
  ].join("\n"));
  const start = () => {
    for (const i of [1, 2]) execFileSync(runner, argv[i], { timeout: 5000 });
    processApp = spawn(runner, argv[0], { cwd: root, detached: true, stdio: "ignore" });
    const error = "An isolated fixture child failed to spawn";
    return once(processApp, "spawn").catch(() => { throw Error(error); });
  };
  const stop = async () => {
    if (!processApp?.pid || processApp.exitCode !== null || processApp.signalCode !== null) return;
    const finished = once(processApp, "exit");
    try { process.kill(-processApp.pid, "SIGTERM"); } catch (error) { if (error.code !== "ESRCH") throw error; }
    if (!await Promise.race([finished.then(() => true), delay(1000, false, { ref: false })])) {
      try { process.kill(-processApp.pid, "SIGKILL"); } catch (error) { if (error.code !== "ESRCH") throw error; }
      await finished;
    }
  };
  t.after(async () => { await stop(); fs.rmSync(temp, { recursive: true, force: true }); });
  const controller = {
    uid, username,
    show(unit) { return props[units.indexOf(unit)]; },
    checkAuthority(names) { assert.deepEqual(names, units); },
    assertIdle(selected) { assert.equal(selected, name); },
    async stop(names) { assert.deepEqual(names, units); events.push("stop"); await stop(); },
    async start(names) { assert.deepEqual(names, units); events.push("start"); await start(); },
    preflight(stage, manifest) { assert.equal(manifest.commit, "candidate-fixture"); assert.notEqual(stage, root); },
    health: (checkPort, manifest) => waitForPackageHealth(checkPort, manifest, { attempts: 2 }),
  };
  await start();
  assert.ok(await waitForPackageHealth(port, null, { attempts: 3 }));
  return {
    root, data, port, props, env, events, controller,
    migrate: () => migrateNativeV1({ installDir: root, service: name, tag, archive, shippedLauncher: launcher, record: phase => events.push(phase) }, controller),
    version: async () => (await (await fetch("http://127.0.0.1:" + port + "/api/system/version")).json()).release,
    checkFiles() {
      assert.equal(fs.readFileSync(path.join(root, ".env"), "utf8"), env);
      assert.equal(fs.readFileSync(path.join(data, "sentinel.txt"), "utf8"), "keep this too");
      const originalDb = new DatabaseSync(dbPath, { readOnly: true });
      try { assert.equal(originalDb.prepare("SELECT value FROM fixture").get().value, "keep me"); }
      finally { originalDb.close(); }
    },
    checkBackup() {
      const file = path.join(data, "metis-before-v1-migration.sqlite");
      const backup = new DatabaseSync(file, { readOnly: true });
      try { assert.equal(backup.prepare("SELECT value FROM fixture").get().value, "keep me"); }
      finally { backup.close(); }
      assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    },
  };
}

test("V1 migration starts the prebuilt release, keeps V1 argv and verifies the backup", { skip: process.platform !== "linux" }, async t => {
  const f = await fixture(t);
  const result = await f.migrate();
  assert.equal((await f.version()).commit, "candidate-fixture");
  for (const role of roles.slice(1)) assert.equal(fs.readFileSync(path.join(f.data, role + "-started"), "utf8"), result.active);
  f.checkFiles();
  f.checkBackup();
  assert.equal(fs.readFileSync(path.join(f.root, ".metis-package-updates-v1"), "utf8"), "1\n");
  assert.equal(fs.readFileSync(path.join(f.root, ".metis-v1-run-service.sh"), "utf8"), original);
  assert.ok(f.events.indexOf("v1-database-backup") < f.events.indexOf("activated"));
  const count = f.events.length;
  await assert.rejects(f.migrate(), /already uses V2/);
  assert.equal(f.events.length, count);
});

test("V1 migration verifies a real legacy restart and restores the original launcher on failed candidate identity", { skip: process.platform !== "linux" }, async t => {
  const f = await fixture(t, { badCandidate: true });
  await assert.rejects(f.migrate(), /failed health checks/);
  assert.equal((await f.version()).tag, "v1.0.28");
  assert.equal(fs.readFileSync(path.join(f.root, "run-service.sh"), "utf8"), original);
  assert.equal(fs.statSync(path.join(f.root, "run-service.sh")).mode & 0o777, 0o700);
  assert.ok(!fs.existsSync(path.join(f.root, ".metis-release.json")));
  assert.ok(!fs.existsSync(path.join(f.root, ".metis-package-updates-v1")));
  assert.ok(f.events.includes("rolled-back"));
  f.checkFiles();
  f.checkBackup();
});

test("V1 migration refuses a changed unit before stopping or touching the installation", { skip: process.platform !== "linux" }, async t => {
  const f = await fixture(t);
  f.props[2] = f.props[2].replace("DropInPaths=", "DropInPaths=/etc/systemd/system/custom.conf");
  await assert.rejects(f.migrate(), /Unsupported or changed V1 service layout/);
  assert.deepEqual(f.events, []);
  assert.ok(!fs.existsSync(path.join(f.root, ".metis-releases")));
  assert.equal(fs.readFileSync(path.join(f.root, "run-service.sh"), "utf8"), original);
  f.checkFiles();
});

test("an interrupted switch verifies the old V1 slot before retrying", { skip: process.platform !== "linux" }, async t => {
  const f = await fixture(t);
  await f.migrate();
  const file = path.join(f.data, "metis-package-transaction.json");
  const journal = JSON.parse(fs.readFileSync(file, "utf8"));
  fs.writeFileSync(file, JSON.stringify({ ...journal, phase: "activated" }));
  fs.unlinkSync(path.join(f.root, ".metis-package-updates-v1"));
  f.events.length = 0;
  let legacyRecovered = false;
  const health = f.controller.health;
  f.controller.health = async (port, manifest, tries) => {
    const ok = await health(port, manifest, tries);
    if (!manifest && ok) {
      assert.equal((await f.version()).tag, "v1.0.28");
      legacyRecovered = true;
    }
    return ok;
  };
  await f.migrate();
  assert.ok(legacyRecovered);
  assert.ok(f.events.includes("recovered"));
  assert.equal((await f.version()).tag, tag);
  f.checkFiles();
});

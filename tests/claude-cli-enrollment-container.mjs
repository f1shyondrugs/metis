// Explicit staging integration check; never uses real accounts or live mounts.
import assert from "node:assert/strict";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { WebSocket } from "ws";
import { execFileSync, spawn } from "node:child_process";
import { chmod, chown, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { containerArgs } from "../services/claude-cli-enrollment/runtime.mjs";
import { createEnrollmentBroker } from "../services/claude-cli-enrollment/broker.mjs";

const image = process.argv[2];
if (!/^sha256:[a-f0-9]{64}$/.test(image || "")) throw new Error("Provide the dedicated test image ID");
const work = await mkdtemp(resolve("node_modules/.claude-browser-fixture-"));
const name = "metis-enrollment-fixture-" + work.split("-").at(-1).toLowerCase();
const profile = join(work, "profile");
const bridge = join(work, "bridge");
const mock = join(work, "fake-claude");
const uid = 65534, gid = 65534;
const docker = args => execFileSync("/usr/bin/docker", args, { timeout: 15_000, encoding: "utf8" });
const origin = "https://portal.fixture.invalid";
const siteRoot = fileURLToPath(new URL("../services/claude-cli-enrollment/site", import.meta.url)).replace(/\/$/, "");
const listen = async server => {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return "http://127.0.0.1:" + server.address().port;
};
const broker = createEnrollmentBroker({ origin, assetRoot: siteRoot, siteRoot,
  async startDesktop() {
    docker(containerArgs({ name, uid, gid, cli: mock, profile, bridge, image }));
    return {
      openDisplay() {
        return spawn("/usr/bin/docker", ["exec", "-i", name, "/usr/bin/socat", "STDIO",
          "TCP4:127.0.0.1:5900,retry=50,interval=0.1"], { stdio: ["pipe", "pipe", "ignore"] });
      },
      async stop() { try { docker(["rm", "-f", name]); } catch {} },
    };
  },
});
let ws;
try {
  await chmod(work, 0o755);
  await mkdir(profile, { mode: 0o700 });
  await mkdir(bridge, { mode: 0o755 });
  await chown(profile, uid, gid);
  await writeFile(mock, `#!/bin/sh
set -eu
exec 2>"$CLAUDE_CONFIG_DIR/synthetic-stderr"
printf '[%s]\\n' "$@" > "$CLAUDE_CONFIG_DIR/synthetic-args"
[ "$*" = '--setting-sources  auth login' ]
/usr/local/bin/node -e '
  const fs = require("node:fs");
  require("node:http").createServer((req, res) => {
    if (req.url === "/synthetic-callback") {
      fs.writeFileSync(process.env.CLAUDE_CONFIG_DIR+"/synthetic-result","BROWSER_LOOPBACK_OK",{mode:0o600});
      res.end("Synthetic callback complete");
    } else res.writeHead(404).end();
  }).listen(32193,"127.0.0.1");
' &
firefox-esr --no-remote --profile "$HOME/browser" --kiosk http://127.0.0.1:32193/synthetic-callback
`, { mode: 0o755 });
  await chmod(mock, 0o755);
  const control = await listen(broker.controls);
  const portal = await listen(broker.publicServer);
  const issued = await fetch(control + "/start", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ owner: "staging", connection: "00000000-0000-4000-8000-000000000001" }),
  });
  assert.equal(issued.status, 201);
  const token = new URL((await issued.json()).url).hash.slice(1);
  ws = new WebSocket(portal.replace("http:", "ws:") + "/display", [
    "binary", "metis-ticket." + token,
  ], { origin });
  let banner = "";
  await new Promise((ok, fail) => {
    const timer = setTimeout(() => fail(new Error("No private VNC greeting")), 8_000);
    ws.on("message", chunk => {
      banner += chunk.toString("utf8");
      if (banner.includes("\n")) { clearTimeout(timer); ok(); }
    });
    ws.once("error", err => { clearTimeout(timer); fail(err); });
  });
  assert.match(banner, /^RFB \d{3}\.\d{3}\n/);
  console.log("PRIVATE_RFB_OK");
  for (let i = 0; i < 120; i++) {
    const marker = await readFile(join(profile, "synthetic-result"), "utf8").catch(() => "");
    if (marker === "BROWSER_LOOPBACK_OK") {
      console.log(marker);
      break;
    }
    await delay(250);
  }
  const result = await readFile(join(profile, "synthetic-result"), "utf8").catch(() => "");
  if (!result) {
    for (const diagnostic of ["synthetic-args", "synthetic-stderr"]) {
      console.error(diagnostic, await readFile(join(profile, diagnostic), "utf8").catch(() => "unavailable"));
    }
  }
  assert.equal(result, "BROWSER_LOOPBACK_OK");
  const live = JSON.parse(docker(["inspect", name]))[0];
  assert.equal(live.HostConfig.NetworkMode, "none");
  assert.equal(live.HostConfig.LogConfig.Type, "none");
  assert.equal(live.Mounts.filter(m => m.RW).length, 1);
  console.log("ISOLATED_CONTAINER_OK");
} finally {
  ws?.terminate();
  await broker.close();
  await rm(work, { recursive: true, force: true });
}

// Isolated staging integration: only a local fake provider and fake code.
import assert from "node:assert/strict";
import { once } from "node:events";
import { execFileSync, spawn } from "node:child_process";
import { chmod, chown, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocket } from "ws";
import { createEnrollmentBroker } from "../services/claude-cli-enrollment/broker.mjs";
import { containerArgs, enrollmentCommand } from "../services/claude-cli-enrollment/runtime.mjs";

const image = process.argv[2];
if (!/^sha256:[a-f0-9]{64}$/.test(image || "")) throw new Error("Provide the dedicated test image ID");
const dir = await mkdtemp(resolve("node_modules/.claude-terminal-fixture-"));
const name = "metis-claude-terminal-fixture-" + dir.split("-").at(-1).toLowerCase();
const profile = join(dir, "profile");
const bridge = join(dir, "bridge");
const mock = join(dir, "fake-claude");
const uid = 65534, gid = 65534;
const origin = "https://portal.fixture.invalid";
const siteRoot = fileURLToPath(new URL("../services/claude-cli-enrollment/site-terminal", import.meta.url)).replace(/\/$/, "");
const assetRoot = await realpath(resolve("node_modules/@xterm/xterm"));
const docker = args => execFileSync("/usr/bin/docker", args, { timeout: 14_000, encoding: "utf8" });
const listen = async server => {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return "http://127.0.0.1:" + server.address().port;
};
const broker = createEnrollmentBroker({ origin, assetRoot, siteRoot, terminal: true,
  async startDesktop() {
    docker(containerArgs({ name, uid, gid, cli: mock, profile, bridge, image, mode: "terminal" }));
    return {
      openDisplay() {
        return spawn("/usr/bin/docker", enrollmentCommand(name, "terminal"), { stdio: ["pipe", "pipe", "ignore"] });
      },
      async stop() { try { docker(["rm", "-f", name]); } catch {} },
    };
  },
});
let ws;
try {
  await chmod(dir, 0o755);
  await mkdir(profile, { mode: 0o700 });
  await mkdir(bridge, { mode: 0o755 });
  await chown(profile, uid, gid);
  await writeFile(mock, `#!/bin/sh
set -eu
[ "$#" -eq 4 ] && [ "$1" = --setting-sources ] && [ -z "$2" ] &&
  [ "$3" = auth ] && [ "$4" = login ]
test -t 0 && test -t 1
! command -v firefox && ! command -v firefox-esr && ! command -v Xvfb && ! command -v x11vnc
printf 'Open https://sign-in.fixture.invalid/authorize in your own browser.\\nCode: '
IFS= read -r answer
[ "$answer" = SYNTHETIC_12345 ]
printf 'TERMINAL_LOGIN_OK' > "$CLAUDE_CONFIG_DIR/result"
printf '\\nAuthorized by the synthetic CLI.\\n'
`, { mode: 0o755 });
  await chmod(mock, 0o755);
  const control = await listen(broker.controls);
  const portal = await listen(broker.publicServer);
  const page = await fetch(portal);
  assert.match(page.headers.get("content-security-policy"), /style-src 'self' 'unsafe-inline'/);
  assert.match(page.headers.get("content-security-policy"), /script-src 'self'/);
  assert.match(await page.text(), /Open the official sign-in link/);
  const assets = await fetch(portal + "/assets/lib/xterm.js");
  assert.equal(assets.status, 200);
  assert.match(assets.headers.get("content-type"), /javascript/);
  await assets.arrayBuffer();

  const issued = await fetch(control + "/start", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ owner: "staging", connection: "00000000-0000-4000-8000-000000000001" }),
  });
  assert.equal(issued.status, 201);
  const token = new URL((await issued.json()).url).hash.slice(1);
  ws = new WebSocket(portal.replace("http:", "ws:") + "/display", [
    "binary", "metis-ticket." + token,
  ], { origin });
  let output = "";
  await new Promise((ok, fail) => {
    const timer = setTimeout(() => fail(new Error("No successful terminal session: " + output)), 9_000);
    let submitted = false;
    ws.on("message", (chunk, binary) => {
      if (!binary) return fail(new Error("Unexpected text frame"));
      output += chunk.toString("utf8");
      if (!submitted && output.includes("Code: ")) {
        submitted = true;
        ws.send(Buffer.from("SYNTHETIC_12345\r"));
      }
      if (output.includes("Authorized by the synthetic CLI.")) { clearTimeout(timer); ok(); }
    });
    ws.once("error", err => { clearTimeout(timer); fail(err); });
    ws.once("close", () => { clearTimeout(timer); fail(new Error("Terminal closed early: " + output)); });
  });
  assert.match(output, /https:\/\/sign-in\.fixture\.invalid\/authorize/);
  assert.doesNotMatch(output, /SYNTHETIC_12345/);
  assert.equal(await readFile(join(profile, "result"), "utf8"), "TERMINAL_LOGIN_OK");
  console.log("OWN_BROWSER_LINK_OK");
  console.log("TERMINAL_LOGIN_OK");
  console.log("NO_ECHO_NO_FIREFOX");
} finally {
  ws?.terminate();
  await broker.close();
  await rm(dir, { recursive: true, force: true });
}

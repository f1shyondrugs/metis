import assert from "node:assert/strict";
import { once } from "node:events";
import { Duplex, PassThrough } from "node:stream";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { WebSocket } from "ws";
import { configuredPortal, createEnrollmentBroker } from "../services/claude-cli-enrollment/broker.mjs";
import { connectDestination, containerArgs, egressHosts, publicIPv4 } from "../services/claude-cli-enrollment/runtime.mjs";

const origin = "https://portal.fixture.invalid";
const siteRoot = fileURLToPath(new URL("../services/claude-cli-enrollment/site", import.meta.url)).replace(/\/$/, "");
const connection = "00000000-0000-4000-8000-000000000001";

test("enrollment traffic is limited to configured HTTPS hosts and public IPv4", () => {
  const allow = egressHosts("auth.fixture.invalid");
  assert.equal(connectDestination("auth.fixture.invalid:443", allow), "auth.fixture.invalid");
  for (const target of ["127.0.0.1:443", "auth.fixture.invalid:80", "other.fixture.invalid:443", "auth.fixture.invalid@local:443"]) {
    assert.equal(connectDestination(target, allow), null);
  }
  for (const address of ["0.0.0.0", "127.0.0.1", "10.0.0.1", "100.100.100.200", "169.254.169.254", "172.20.1.1", "192.168.1.1", "198.18.0.1", "224.1.1.1", "::1"]) {
    assert.equal(publicIPv4(address), false);
  }
  assert.equal(publicIPv4("1.1.1.1"), true);
  assert.throws(() => egressHosts("*.fixture.invalid"));
  assert.throws(() => configuredPortal("https://portal.fixture.invalid/?token=test"));
  assert.throws(() => configuredPortal("http://portal.fixture.invalid/"));
  assert.equal(configuredPortal(origin + "/"), origin);
});

test("desktop grants only the selected profile, has no routable interface, and publishes no ports", () => {
  const args = containerArgs({
    name: "fixture", uid: 1000, gid: 1000, cli: "/usr/bin/fixture",
    profile: "/data/native-runtime/owner/claude-cli/selected", bridge: "/run/fixture",
    image: "sha256:" + "a".repeat(64),
  });
  assert.ok(args.includes("--network=none"));
  assert.ok(args.includes("--cap-drop=ALL"));
  assert.ok(args.includes("--read-only"));
  assert.ok(args.includes("--log-driver=none"));
  assert.ok(args.includes("type=bind,src=/run/fixture,dst=/bridge,readonly"));
  assert.ok(!args.includes("--privileged"));
  assert.ok(!args.includes("-p"));
  assert.equal(args.filter(arg => arg.startsWith("type=bind,")).length, 3);
});

const listening = async server => {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return "http://127.0.0.1:" + server.address().port;
};

function fakeDesktop(targets, closed) {
  return async target => {
    targets.push(target);
    return {
      openDisplay() {
        const input = new PassThrough();
        const output = new PassThrough();
        const child = new Duplex({ read() {}, write(_, __, cb) { cb(); } });
        child.stdin = input;
        child.stdout = output;
        child.kill = () => { input.end(); output.end(); return true; };
        input.on("data", data => output.write(data));
        return child;
      },
      async stop() { closed.push(target); },
    };
  };
}

function dial(url, token, from = origin) {
  const ws = new WebSocket(url.replace("http:", "ws:") + "/display", [
    "binary", "metis-ticket." + token,
  ], { origin: from });
  return ws;
}

test("private controller issues one-use display tickets; portal rejects other origins and tears down abandoned sessions", async t => {
  const targets = [], closed = [];
  const broker = createEnrollmentBroker({
    origin, siteRoot, assetRoot: siteRoot,
    startDesktop: fakeDesktop(targets, closed), ttl: 3_000, redeemWithin: 1000,
  });
  t.after(() => broker.close());
  const control = await listening(broker.controls);
  const portal = await listening(broker.publicServer);
  const start = owner => fetch(control + "/start", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ owner, connection }),
  });
  assert.equal((await fetch(portal + "/start", { method: "POST" })).status, 405);
  const html = await fetch(portal);
  assert.equal(html.status, 200);
  assert.match(html.headers.get("content-security-policy"), /frame-ancestors 'none'/);
  assert.equal((await fetch(portal + "/assets/missing.js")).status, 404);
  assert.equal((await start("../foreign")).status, 400);
  const issued = await start("owner");
  assert.equal(issued.status, 201);
  const url = new URL((await issued.json()).url);
  assert.equal(url.origin, origin);
  assert.equal(url.search, "");
  const token = url.hash.slice(1);
  assert.match(token, /^[a-f0-9]{64}$/);
  assert.equal((await start("owner")).status, 409);
  assert.equal(targets[0].owner, "owner");
  assert.equal(targets[0].connection, connection);
  await assert.rejects(once(dial(portal, token, "https://other.invalid"), "open"), /403/);
  const ws = dial(portal, token);
  await once(ws, "open");
  assert.equal(ws.protocol, "binary");
  const frame = once(ws, "message");
  ws.send(Buffer.from("synthetic display frame"));
  const [message, binary] = await frame;
  assert.ok(binary);
  assert.equal(message.toString(), "synthetic display frame");
  await assert.rejects(once(dial(portal, token), "open"), /403/);
  const wsClosed = once(ws, "close");
  ws.close();
  await wsClosed;
  for (let i = 0; i < 10 && !closed.length; i++) await delay(20);
  assert.equal(closed.length, 1);
  const abandoned = await start("other");
  assert.equal(abandoned.status, 201);
  const abandonedToken = new URL((await abandoned.json()).url).hash.slice(1);
  await delay(1100);
  assert.equal(closed.length, 2);
  await assert.rejects(once(dial(portal, abandonedToken), "open"), /403/);
});

import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { lookup } from "node:dns/promises";
import { createServer } from "node:http";
import { connect, isIPv4 } from "node:net";
import { chmod, chown, lstat, mkdtemp, realpath, rm } from "node:fs/promises";
import { resolve, join } from "node:path";

export const ownerPattern = /^[a-zA-Z0-9_-]{1,200}$/;
export const connectionPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const hostnamePattern = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const exec = promisify(execFile);

export function publicIPv4(address) {
  if (!isIPv4(address)) return false;
  const [a, b, c] = address.split(".").map(Number);
  return a > 0 && a < 224 && ![10, 127].includes(a) &&
    !(a === 100 && b >= 64 && b < 128) && !(a === 169 && b === 254) &&
    !(a === 172 && b >= 16 && b < 32) && !(a === 192 && (b === 168 || (b === 0 && c <= 2) || (b === 88 && c === 99))) &&
    !(a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) &&
    !(a === 203 && b === 0 && c === 113);
}

export function egressHosts(value) {
  const values = (value || "").split(",").map(host => host.trim().toLowerCase()).filter(Boolean);
  if (!values.length || values.length > 32 || values.some(host => !hostnamePattern.test(host) || isIPv4(host))) {
    throw new Error("Invalid configured enrollment egress hosts");
  }
  return new Set(values);
}

export function connectDestination(authority, allowed) {
  if (typeof authority !== "string" || !authority.endsWith(":443")) return null;
  const host = authority.slice(0, -4).toLowerCase();
  return allowed.has(host) ? host : null;
}

function listen(server, options) {
  return new Promise((resolveListen, reject) => {
    server.once("error", reject);
    server.listen(options, () => {
      server.removeListener("error", reject);
      resolveListen();
    });
  });
}

async function makeProxy(socketPath, uid, gid, allowed) {
  const server = createServer({ headersTimeout: 5_000, requestTimeout: 6_000, maxHeaderSize: 4096 },
    (_, res) => res.writeHead(405, { Connection: "close" }).end());
  const sockets = new Set();
  server.maxConnections = 32;
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => socket.destroy());
    socket.setTimeout(60_000, () => socket.destroy());
  });
  server.on("connect", async (req, downstream, head) => {
    downstream.pause();
    const host = connectDestination(req.url, allowed);
    if (!host) return downstream.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
    try {
      const addresses = await lookup(host, { family: 4, all: true });
      if (!addresses.length || addresses.some(item => !publicIPv4(item.address))) throw new Error();
      if (downstream.destroyed) return;
      const upstream = connect({ host: addresses[0].address, port: 443, family: 4 });
      upstream.setTimeout(60_000, () => upstream.destroy());
      upstream.once("error", () => downstream.destroy());
      upstream.once("close", () => downstream.destroy());
      downstream.once("close", () => upstream.destroy());
      upstream.once("connect", () => {
        if (downstream.destroyed) return upstream.destroy();
        downstream.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        if (head.length) upstream.write(head);
        downstream.pipe(upstream).pipe(downstream);
        downstream.resume();
      });
    } catch {
      downstream.end("HTTP/1.1 502 Bad Gateway\r\nConnection: close\r\n\r\n");
    }
  });
  try {
    await listen(server, { path: socketPath });
    await chown(socketPath, uid, gid);
    await chmod(socketPath, 0o600);
  } catch (error) {
    server.close();
    throw error;
  }
  return () => {
    server.close();
    for (const socket of sockets) socket.destroy();
  };
}

async function trustedAbsolute(value, kind) {
  if (typeof value !== "string" || !/^\/[A-Za-z0-9_./-]+$/.test(value) || resolve(value) !== value) {
    throw new Error("Invalid enrollment path");
  }
  if (await realpath(value) !== value) throw new Error("Noncanonical enrollment path");
  const info = await lstat(value);
  if (kind === "directory" && !info.isDirectory()) throw new Error("Enrollment directory missing");
  if (kind === "binary" && (!info.isFile() || info.uid !== 0 || (info.mode & 0o022) || (info.mode & 0o005) !== 0o005 ||
      !value.startsWith("/usr/"))) throw new Error("Untrusted CLI binary");
  return info;
}

export function containerArgs({ name, uid, gid, cli, profile, bridge, image, mode = "desktop" }) {
  const terminal = mode === "terminal";
  const bind = (source, target, readOnly = false) =>
    `type=bind,src=${source},dst=${target}${readOnly ? ",readonly" : ""}`;
  return [
    "run", "--detach", "--rm", "--pull=never", "--name", name,
    "--network=none", "--cap-drop=ALL", "--security-opt=no-new-privileges",
    "--read-only", terminal ? "--pids-limit=64" : "--pids-limit=170",
    terminal ? "--memory=512m" : "--memory=1g", terminal ? "--memory-swap=512m" : "--memory-swap=1g", "--cpus=1",
    "--log-driver=none", "--shm-size=128m", "--tmpfs=/tmp:rw,nosuid,nodev,size=256m,mode=1777",
    "--user", `${uid}:${gid}`,
    "--mount", bind(cli, "/opt/enrollment/claude", true),
    "--mount", bind(profile, profile),
    "--mount", bind(bridge, "/bridge", true),
    "--env", `CLAUDE_CONFIG_DIR=${profile}`, image,
  ];
}

export function enrollmentCommand(name, mode) {
  return mode === "terminal"
    ? ["exec", "-i", name, "/opt/enrollment/login"]
    : ["exec", "-i", name, "/usr/bin/socat", "STDIO", "TCP4:127.0.0.1:5900,retry=50,interval=0.1"];
}

export async function makeDesktopRuntime({ root, cli, data, image, uid, gid, allowed, mode = "desktop" }) {
  if (!["terminal", "desktop"].includes(mode)) throw new Error("Unsupported enrollment mode");
  await trustedAbsolute(root, "directory");
  await trustedAbsolute(data, "directory");
  await trustedAbsolute(cli, "binary");
  if (!Number.isInteger(uid) || uid < 1 || !Number.isInteger(gid) || gid < 1 ||
      !/^sha256:[a-f0-9]{64}$/.test(image)) throw new Error("Enrollment requires a non-root identity and pinned image ID");
  const docker = (args, timeout = 9_000) => exec("/usr/bin/docker", args, { timeout, maxBuffer: 8_192 });
  return async function start({ owner, connection, id }) {
    if (!ownerPattern.test(owner) || !connectionPattern.test(connection) || !/^[a-f0-9]{24}$/.test(id)) {
      throw new Error("Invalid enrollment target");
    }
    const profile = join(data, "native-runtime", owner, "claude-cli", connection);
    const info = await trustedAbsolute(profile, "directory");
    if (info.uid !== uid || (info.mode & 0o077)) throw new Error("Unsafe enrollment profile owner or permissions");
    const bridge = await mkdtemp(join(root, "session-"));
    const name = "metis-claude-enroll-" + id;
    let closeProxy;
    let stopped;
    const stop = () => stopped ??= (async () => {
      closeProxy?.();
      await docker(["rm", "-f", name], 6_000).catch(() => undefined);
      await rm(bridge, { force: true, recursive: true });
    })();
    try {
      await chmod(bridge, 0o711);
      closeProxy = await makeProxy(join(bridge, "egress.sock"), uid, gid, allowed);
      await docker(containerArgs({ name, uid, gid, cli, profile, bridge, image, mode }));
      return {
        openDisplay: () => spawn("/usr/bin/docker", enrollmentCommand(name, mode), { stdio: ["pipe", "pipe", "ignore"] }),
        stop,
      };
    } catch (error) {
      await stop();
      throw error;
    }
  };
}

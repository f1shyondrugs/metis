import { createServer } from "node:http";
import { randomBytes, createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, realpath } from "node:fs/promises";
import { extname, join, relative, isAbsolute } from "node:path";
import { WebSocket, WebSocketServer } from "ws";
import { ownerPattern, connectionPattern } from "./runtime.mjs";

const digest = value => createHash("sha256").update(value).digest("hex");
const ticketPattern = /^[a-f0-9]{64}$/;
const mime = new Map([
  [".js", "text/javascript"], [".mjs", "text/javascript"], [".css", "text/css"],
  [".html", "text/html"], [".png", "image/png"], [".svg", "image/svg+xml"],
]);
export const noStore = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };
const reply = (res, status, data) => res.writeHead(status, { ...noStore, "Content-Type": "application/json" }).end(JSON.stringify(data));
const deny = socket => socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");

async function smallJson(req) {
  if (req.headers["content-type"] !== "application/json") throw new Error();
  let body = "";
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 1024) throw new Error();
  }
  return JSON.parse(body);
}

export function configuredPortal(value) {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || url.pathname !== "/") {
    throw new Error("Enrollment requires a dedicated HTTPS origin");
  }
  return url.origin;
}

/** The controller socket (owner-authorized Metis API) is not an HTTP portal route. */
export function createEnrollmentBroker({ origin, assetRoot, siteRoot, startDesktop,
    ttl = 300_000, redeemWithin = 45_000, maxSessions = 2, terminal = false }) {
  const slots = new Map();
  const invitations = new Map();
  let closing = false;

  function stop(s) {
    return s.stopping ??= (async () => {
      clearTimeout(s.timer);
      invitations.delete(s.tokenHash);
      s.ws?.terminate();
      s.display?.kill();
      try {
        const desktop = await s.started;
        await desktop.stop();
      } catch {
        // A failed bootstrap has already cleaned up its own resources.
      } finally {
        slots.delete(s.owner);
      }
    })();
  }

  const controls = createServer({ headersTimeout: 4_000, requestTimeout: 20_000, maxHeaderSize: 2048 }, async (req, res) => {
    if (req.method !== "POST" || req.url !== "/start") return reply(res, 404, {});
    try {
      const { owner, connection } = await smallJson(req);
      if (typeof owner !== "string" || typeof connection !== "string" ||
          !ownerPattern.test(owner) || !connectionPattern.test(connection)) return reply(res, 400, {});
      if (closing || slots.size >= maxSessions || slots.has(owner)) return reply(res, 409, {});
      const token = randomBytes(32).toString("hex");
      const s = { owner, tokenHash: digest(token) };
      slots.set(owner, s);
      s.started = Promise.resolve().then(() => startDesktop({ owner, connection, id: randomBytes(12).toString("hex") }));
      s.timer = setTimeout(() => void stop(s), redeemWithin);
      s.timer.unref?.();
      try {
        await s.started;
        if (s.stopping || res.destroyed) {
          void stop(s);
          if (!res.destroyed) reply(res, 503, {});
          return;
        }
        invitations.set(s.tokenHash, s);
        reply(res, 201, { url: origin + "/#" + token });
      } catch {
        await stop(s);
        if (!res.destroyed) reply(res, 503, {});
      }
    } catch {
      if (!res.destroyed) reply(res, 400, {});
    }
  });

  const publicServer = createServer({ headersTimeout: 4_000, requestTimeout: 8_000, maxHeaderSize: 4096 }, async (req, res) => {
    if (req.method !== "GET") return reply(res, 405, {});
    const url = req.url ?? "";
    let root;
    let file;
    if (url === "/" || url === "/portal.js" || url === "/portal.css") {
      root = siteRoot;
      file = join(root, url === "/" ? "index.html" : url.slice(1));
    } else if (/^\/assets\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_.-]+$/.test(url)) {
      root = assetRoot;
      file = join(root, url.slice("/assets/".length));
    } else {
      return reply(res, 404, {});
    }
    const type = mime.get(extname(file));
    try {
      if (!type) throw new Error();
      const resolved = await realpath(file);
      const within = relative(root, resolved);
      if (isAbsolute(within) || within === ".." || within.startsWith("../")) throw new Error();
      if (!(await lstat(resolved)).isFile()) throw new Error();
      res.writeHead(200, {
        ...noStore, "Content-Type": type, "Referrer-Policy": "no-referrer",
        "Content-Security-Policy": `default-src 'none'; script-src 'self'; style-src 'self'${terminal ? " 'unsafe-inline'" : ""}; img-src 'self' data:; connect-src 'self' ${origin.replace("https:", "wss:")}; base-uri 'none'; frame-ancestors 'none'; form-action 'none'`,
        "Permissions-Policy": "camera=(), microphone=(), clipboard-read=(), clipboard-write=" + (terminal && url === "/" ? "(self)" : "()"),
      });
      const stream = createReadStream(resolved);
      stream.on("error", () => res.destroy());
      stream.pipe(res);
    } catch {
      reply(res, 404, {});
    }
  });

  const wss = new WebSocketServer({
    noServer: true, perMessageDeflate: false, maxPayload: 16_384,
    handleProtocols: protocols => protocols.has("binary") ? "binary" : false,
  });
  publicServer.on("upgrade", (req, socket, head) => {
    socket.on("error", () => socket.destroy());
    if (closing || req.url !== "/display" || req.headers.origin !== origin) return deny(socket);
    const protocols = String(req.headers["sec-websocket-protocol"] ?? "").split(/\s*,\s*/);
    const candidate = protocols.find(value => value.startsWith("metis-ticket."))?.slice("metis-ticket.".length);
    if (!candidate || !ticketPattern.test(candidate) || !protocols.includes("binary")) return deny(socket);
    const hash = digest(candidate);
    const s = invitations.get(hash);
    if (!s || s.stopping) return deny(socket);
    invitations.delete(hash);
    clearTimeout(s.timer);
    s.timer = setTimeout(() => void stop(s), ttl);
    s.timer.unref?.();
    // A bad handshake cannot leave an infinite reservation.
    socket.once("close", () => void stop(s));
    try {
      wss.handleUpgrade(req, socket, head, async (ws) => {
        s.ws = ws;
        ws.once("close", () => void stop(s));
        ws.once("error", () => void stop(s));
        try {
          const desktop = await s.started;
          if (s.stopping) return;
          const child = desktop.openDisplay();
          s.display = child;
          child.once("error", () => void stop(s));
          child.once("close", () => void stop(s));
          child.stdin.on("error", () => void stop(s));
          child.stdout.on("data", (chunk) => {
            if (ws.readyState !== WebSocket.OPEN || ws.bufferedAmount > 2_000_000) {
              void stop(s);
              return;
            }
            ws.send(chunk, { binary: true }, error => { if (error) void stop(s); });
          });
          ws.on("message", (chunk, binary) => {
            if (!binary || !Buffer.isBuffer(chunk) || child.stdin.writableLength > 256_000) {
              void stop(s);
              return;
            }
            child.stdin.write(chunk);
          });
        } catch {
          void stop(s);
        }
      });
    } catch {
      socket.destroy();
      void stop(s);
    }
  });

  return {
    controls,
    publicServer,
    async close() {
      closing = true;
      controls.close();
      publicServer.close();
      await Promise.all([...slots.values()].map(stop));
      wss.close();
    },
  };
}

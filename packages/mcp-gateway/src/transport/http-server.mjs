import http from "node:http";
import { createHash, randomUUID } from "node:crypto";
import { corsAllowOrigin, corsAllowedOrigins, requestAuthorization } from "./http-auth.mjs";

function applyGatewayCors(req, res, internalOrigin, extraOrigin) {
  const allowedOrigin = corsAllowOrigin(req.headers.origin, corsAllowedOrigins({
    internalOrigin,
    extra: extraOrigin,
  }));
  if (allowedOrigin) {
    res.setHeader("Access-Control-Allow-Origin", allowedOrigin);
    res.setHeader("Vary", "Origin");
  }
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS, DELETE");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, MCP-Session-Id, MCP-Protocol-Version");
}

export async function startGatewayHttp({
  ensureState, loadRegistry, createServerForSession, internalOrigin, extraOrigin,
  port, host, appName, StreamableHTTPServerTransport, isInitializeRequest,
}) {
  await ensureState();
  const transports = new Map();
  const transportCredentials=new Map();
  const httpServer = http.createServer(async (req, res) => {
    applyGatewayCors(req, res, internalOrigin, extraOrigin());
    if (req.method === "OPTIONS") { res.writeHead(204); res.end(); return; }
    const url = new URL(req.url, `http://127.0.0.1:${port}`);
    if (url.pathname === "/health") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, name: `${appName} Universal MCP Gateway`, version: "4.0.0", endpoint: "/mcp" }));
      return;
    }
    const auth = requestAuthorization(req);
    if (!auth.ok) {
      res.writeHead(401, { "Content-Type": "application/json", "WWW-Authenticate": "Bearer" });
      res.end(JSON.stringify({ error: "Unauthorized" }));
      return;
    }
    if (url.pathname === "/registry" && req.method === "GET") {
      const registry = await loadRegistry();
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(registry.map(({ env, headers, ...entry }) => ({ ...entry, envKeys: Object.keys(env || {}), headerKeys: Object.keys(headers || {}) })), null, 2));
      return;
    }
    if (url.pathname !== "/mcp" && url.pathname !== "/all" && url.pathname !== "/") { res.writeHead(404); res.end("Not Found"); return; }
    const sessionId = req.headers["mcp-session-id"];
    try {
      const fingerprint=createHash("sha256").update(String(req.headers.authorization||"").replace(/^Bearer\s+/i,"").trim()).digest("hex");
      if (sessionId && transports.has(sessionId)) {
        if(transportCredentials.get(sessionId)!==fingerprint){res.writeHead(403,{"Content-Type":"application/json"});res.end(JSON.stringify({error:"MCP session belongs to another credential"}));return;}
        await transports.get(sessionId).handleRequest(req, res);
        return;
      }
      if (!sessionId && req.method === "POST") {
        let body = "";
        for await (const chunk of req) body += chunk;
        const parsed = JSON.parse(body || "{}");
        if (!isInitializeRequest(parsed)) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message: "No valid session. Send initialize first." }, id: parsed.id ?? null }));
          return;
        }
        const sessionServer = createServerForSession(
          auth.trustedContext || { transport: "http" },
        );
        let transport;
        transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: () => randomUUID(),
          onsessioninitialized: (sid) => { transports.set(sid,transport);transportCredentials.set(sid,fingerprint); console.log(`[mcp] session ${sid} initialized`); },
        });
        transport.onclose = () => { const sid = transport.sessionId; if (sid) {transports.delete(sid);transportCredentials.delete(sid);} };
        await sessionServer.connect(transport);
        await transport.handleRequest(req, res, parsed);
        return;
      }
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message: "Bad Request" }, id: null }));
    } catch (err) {
      console.error("[mcp] request error", err);
      if (!res.headersSent) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ jsonrpc: "2.0", error: { code: -32603, message: err.message || "Internal error" }, id: null }));
      }
    }
  });
  httpServer.listen(port, host, () => console.log(`[mcp] ${appName} Universal MCP Gateway listening on http://${host}:${port}/mcp`));
  httpServer.on("error", (err) => {
    const code = err && typeof err === "object" && "code" in err ? err.code : "";
    if (code === "EADDRINUSE") {
      console.error(`[mcp] Port ${port} is already in use. Set MCP_PORT to a free port (for example 8798).`);
    } else {
      console.error("[mcp] listen error", err);
    }
    process.exit(1);
  });
  process.on("SIGINT", () => process.exit(0));
  process.on("SIGTERM", () => process.exit(0));
}

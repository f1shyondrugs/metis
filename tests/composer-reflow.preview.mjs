// Run after a production build: node tests/composer-reflow.preview.mjs
// For an existing slot build, pass METIS_TEST_BUILD_ROOT and NEXT_DIST_DIR.
// Open the printed loopback URL in the Metis browser and wait for PASS/FAIL.
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { resolve } from "node:path";

const dir = resolve(process.env.METIS_TEST_BUILD_ROOT || ".");
const port = Number(process.env.PORT || 37943);
const host = "127.0.0.1";
process.env.NODE_ENV = "production";
process.env.NEXT_TELEMETRY_DISABLED = "1";
const { default: next } = await import("next");
const app = next({ dev: false, dir, hostname: host, port });
await app.prepare();
const view = app.getRequestHandler();
const testCode = await readFile(new URL("./composer-reflow.browser.mjs", import.meta.url));
const html = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Composer reflow regression</title><h1>Composer reflow regression</h1><p>390px viewport · isolated test draft · no provider calls</p>
<button type="button" id="run">Run reflow check</button><pre id="report" aria-live="polite">Ready</pre>
<iframe title="Metis fixture" width="390" height="760" src="/"></iframe><script type="module" src="/fixture/composer-reflow.mjs"></script></html>`;
const userId = randomUUID();
const provider = { id: "reflow-fixture", providerKey: "compatible", label: "Fixture only", enabled: true, hasSecret: true };
const model = { id: "compatible:reflow-fixture:fixture-model", displayName: "Fixture model",
  connectionId: provider.id, connectionLabel: provider.label, providerId: provider.providerKey, source: "discovered" };
let submissions = 0;
const json = (res, value, status = 200) =>
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" }).end(JSON.stringify(value));
const server = createServer(async (req, res) => {
  const { pathname } = new URL(req.url, "http://" + host + ":" + port);
  const isRead = req.method === "GET" || req.method === "HEAD";
  if (isRead && pathname === "/fixture/composer-reflow") {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }).end(html);
    return;
  }
  if (isRead && pathname === "/fixture/composer-reflow.mjs") {
    res.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-store" }).end(testCode);
    return;
  }
  if (isRead && pathname === "/fixture/check") return json(res, { submissions });
  if (pathname.startsWith("/api/")) {
    if (!isRead) {
      if (pathname === "/api/chat" || pathname === "/api/runs") submissions++;
      req.resume();
      return json(res, {}, pathname === "/api/preferences" ? 200 : 409);
    }
    const setup = { needed: false, hasUsers: true, setupComplete: true, hasProvider: true };
    const fixtures = {
      "/api/status": { authenticated: true, userId, username: "Reflow fixture", agentCwd: "/", setup,
        providers: [provider], worker: { ok: true }, mcp: { ok: true } },
      "/api/setup": setup,
      "/api/onboarding/completion": { completed: true },
      "/api/models": { models: [model], providers: [provider], defaultModelId: model.id },
      "/api/preferences": { settings: {} },
      "/api/chats": { chats: [] },
      "/api/chats/index": { chats: [] },
      "/api/projects": { projects: [] },
      "/api/model-chains": { chains: [] },
    };
    return json(res, fixtures[pathname] || {}, fixtures[pathname] ? 200 : 404);
  }
  if (isRead && (pathname === "/" || pathname.startsWith("/_next/static/") ||
    ["/favicon.ico", "/favicon.svg", "/metis-wordmark.svg", "/hand-left.png", "/hand-right.png"].includes(pathname))) {
    try { await view(req, res); }
    catch (error) { console.error(error); if (!res.headersSent) res.statusCode = 500; res.end(); }
    return;
  }
  res.writeHead(404).end();
});
server.listen(port, host, () => console.log("COMPOSER_REFLOW_PREVIEW_READY http://" + host + ":" + port + "/fixture/composer-reflow"));
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => {
  server.close(() => process.exit(0));
  server.closeAllConnections();
});

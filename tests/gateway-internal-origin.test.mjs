import assert from "node:assert/strict";
import http from "node:http";
import test, { after } from "node:test";

// A local stand-in for the Metis app that answers like a proxy that timed out.
const seen = [];
const app = http.createServer((req, res) => {
  seen.push(req.url);
  if (req.url === "/api/internal/mcp-question") {
    res.writeHead(200, { "content-type": "application/json" });
    return res.end(JSON.stringify({ waitingForUser: false, required: false }));
  }
  res.writeHead(504, { "content-type": "text/html" });
  res.end('<!DOCTYPE html>\n<!--[if lt IE 7]> <html class="no-js ie6 oldie" lang="en-US"> <![endif]-->\n<head>\n<title>example.test | 504: Gateway time-out</title>\n<meta charset="UTF-8" />' + "x".repeat(5000));
});
await new Promise((resolve) => app.listen(0, "127.0.0.1", resolve));
const port = app.address().port;
after(() => app.close());

// Native install environment: only the question endpoint is configured explicitly,
// the public URL points elsewhere (normally behind a proxy).
for (const key of Object.keys(process.env)) if (/^AI_CHAT_.*_URL$|^AI_CHAT_INTERNAL_ORIGIN$/.test(key)) delete process.env[key];
Object.assign(process.env, {
  AI_CHAT_INTERNAL_URL: `http://127.0.0.1:${port}/api/internal/mcp-question`,
  AI_CHAT_PUBLIC_URL: "https://public.invalid",
  MCP_BEARER_TOKEN: "synthetic-origin-token",
});
const gateway = await import("../packages/mcp-gateway/src/dispatch/gateway-core.mjs");

test("internal endpoints use the app's local origin, not the public URL", async () => {
  const result = await gateway.dispatchGatewayTool("subagent_status", { waitMs: 0 }, {
    auditCall: false,
    context: { userId: "u", chatId: "c", jobId: "j", workerId: "w", leaseToken: "t", runtimeMode: "full-access", source: "agent" },
  });
  assert.ok(seen.includes("/api/internal/mcp-agent-state"), `the request reached the local app: ${seen}`);
  const text = result.content[0].text;
  assert.equal(result.isError, true);
  // A proxy's HTML page becomes one short, readable line.
  assert.match(text, /HTTP 504\): example\.test \| 504: Gateway time-out \(returned by a proxy/);
  assert.doesNotMatch(text, /DOCTYPE|<html|<meta/);
  assert.ok(text.length < 300);
});

test("readable error bodies keep ordinary JSON errors unchanged", () => {
  assert.equal(gateway.readableErrorBody('{"error":"nope"}'), '{"error":"nope"}');
  assert.equal(gateway.readableErrorBody("<html><body>no title</body></html>"), "HTML error page (returned by a proxy in front of the app, not by Metis)");
});

test("the app's own MCP configuration uses the same local origin", async () => {
  const { config } = await import("../server/runtime/config");
  for (const url of [config.subagentUrl, config.agentStateUrl, config.notesUrl, config.chatUrl]) {
    assert.equal(new URL(url).origin, `http://127.0.0.1:${port}`, url);
  }
});

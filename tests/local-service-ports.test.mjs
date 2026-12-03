import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import { configuredScraperNetwork, configuredTcpPort, localServiceUrl } from "../shared/contracts/local-service-ports.mjs";
import { localWebFetch } from "../packages/mcp-gateway/src/tools/research/local-scraper.mjs";
import { localWebSearch } from "../packages/mcp-gateway/src/tools/research/local-search.mjs";
import { renderScraperNetworkEnv } from "../scripts/render-scraper-network-env.mjs";

test("local services keep their existing ports until explicitly configured", () => {
  assert.equal(localServiceUrl("fetch", {}), "http://127.0.0.1:8890/fetch");
  assert.equal(localServiceUrl("scraperSearch", {}), "http://127.0.0.1:8890/search");
  assert.equal(localServiceUrl("search", { METIS_SEARCH_PORT: "41888" }), "http://127.0.0.1:41888/search");
  assert.equal(localServiceUrl("context", { METIS_CONTEXT_HUB_PORT: "48083" }), "http://127.0.0.1:48083");
  assert.equal(localServiceUrl("fetch", { MCP_LOCAL_SCRAPER_URL: "http://scraper.example.test:9980/extract", METIS_SCRAPER_PORT: "41890" }), "http://scraper.example.test:9980/extract");
});

test("only two validated scraper network values leave a credential-bearing .env", () => {
  const output = renderScraperNetworkEnv('PORT=43100\nMETIS_SCRAPER_PORT=41890\nAPI_KEY=never-copy\nMETIS_SCRAPER_HOST="localhost"\n');
  assert.equal(output, "METIS_SCRAPER_HOST=127.0.0.1\nMETIS_SCRAPER_PORT=41890\n");
  for (const bad of ["0", "08890", "65536", "1234junk", "$((8880+10))", "0x22ba", "-1"]) {
    assert.throws(() => configuredTcpPort("METIS_SCRAPER_PORT", 8890, { METIS_SCRAPER_PORT: bad }));
  }
  assert.throws(() => configuredScraperNetwork({ METIS_SCRAPER_HOST: "0.0.0.0" }));
});

test("fetch and fallback search use the actual custom scraper listener", async (t) => {
  const requests = [];
  const server = createServer((req, res) => {
    requests.push(req.method + " " + new URL(req.url, "http://fixture").pathname);
    if (req.method === "GET") { res.writeHead(503); res.end(); return; }
    req.resume();
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ results: [{ title: "Test", url: "https://result.example.test/" }] }));
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const keys = ["METIS_SEARCH_PORT","METIS_SCRAPER_PORT","METIS_SCRAPER_HOST","MCP_LOCAL_SEARCH_URL","MCP_LOCAL_SCRAPER_URL","MCP_LOCAL_SCRAPER_SEARCH_URL"];
  const before = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  t.after(() => { for (const key of keys) {
    if (before[key] === undefined) delete process.env[key]; else process.env[key] = before[key];
  } });
  for (const key of keys) delete process.env[key];
  process.env.METIS_SEARCH_PORT = process.env.METIS_SCRAPER_PORT = String(server.address().port);
  assert.equal((await localWebFetch({url:"https://page.example.test/"})).results[0].title, "Test");
  assert.equal((await localWebSearch({query:"fixture"})).results[0].title, "Test");
  assert.deepEqual(requests, ["POST /fetch","GET /search","POST /search"]);
});

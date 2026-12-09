// Serves the long-transcript render benchmark on loopback for the Metis browser.
// Usage: PERF_PHASE=before node --import tsx tests/transcript-render-perf.preview.mjs [--build-only]
import fs from "node:fs"; import path from "node:path"; import http from "node:http"; import { createRequire } from "node:module";
import postcss from "postcss"; import tailwind from "@tailwindcss/postcss";
const out = path.resolve("output/transcript-render-perf"); fs.mkdirSync(out, { recursive: true });
const require = createRequire(import.meta.url), { build } = createRequire(require.resolve("tsx"))("esbuild");
await build({ entryPoints: ["tests/transcript-render-perf.browser.tsx"], outfile: out + "/app.js", bundle: true, platform: "browser", format: "esm", jsx: "automatic", minify: true,
  define: { "process.env.NODE_ENV": '"production"', "process.env": "{}" }, loader: { ".woff2": "dataurl", ".woff": "dataurl", ".ttf": "dataurl" } });
const css = await postcss([tailwind()]).process(fs.readFileSync("app/globals.css", "utf8"), { from: "app/globals.css" });
fs.writeFileSync(out + "/theme.css", css.css);
console.log("TRANSCRIPT_PERF_BUILT");
if (process.argv.includes("--build-only")) process.exit(0);
const port = Number(process.env.PERF_PORT || 3287);
http.createServer(async (req, res) => {
  const u = new URL(req.url, "http://127.0.0.1:" + port);
  if (u.pathname === "/") { res.setHeader("Content-Type", "text/html"); res.end('<html><meta name="viewport" content="width=device-width,initial-scale=1"><title>Transcript render benchmark</title><link rel="stylesheet" href="/theme.css"><link rel="stylesheet" href="/app.css"><body><div id="root"></div><script type="module" src="/app.js"></script></body></html>'); return; }
  if (u.pathname === "/report" && req.method === "POST") { let b = ""; for await (const c of req) { b += c; if (b.length > 1e6) return res.writeHead(413).end(); } const r = JSON.parse(b); fs.writeFileSync(path.join(out, (r.phase || "run").replace(/[^a-z0-9-]/gi, "") + ".json"), JSON.stringify(r, null, 2)); res.end("ok"); return; }
  const n = path.basename(u.pathname); if (!["app.js", "app.css", "theme.css"].includes(n)) { res.writeHead(404).end(); return; }
  res.setHeader("Content-Type", n.endsWith(".js") ? "text/javascript" : "text/css"); res.setHeader("Cache-Control", "no-store"); res.end(fs.readFileSync(out + "/" + n));
}).listen(port, "127.0.0.1", () => console.log("TRANSCRIPT_PERF_READY http://127.0.0.1:" + port));

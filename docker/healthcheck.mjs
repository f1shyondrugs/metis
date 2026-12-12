// Docker HEALTHCHECK: healthy only when the app, the worker and the MCP gateway answer.
const port = Number(process.env.PORT || 3100);

function unhealthy(reason) {
  console.error(`${new Date().toISOString()} [metis-health] UNHEALTHY ${reason}`);
  process.exit(1);
}

try {
  // /api/status answers 503 while the worker is down, so the body decides.
  const response = await fetch(`http://127.0.0.1:${port}/api/status`, { signal: AbortSignal.timeout(8000) });
  const body = await response.json();
  const down = ["worker", "mcp"].filter((name) => !body[name]?.ok);
  if (down.length) unhealthy(`not ready: ${down.join(", ")} (HTTP ${response.status})`);
  process.exit(0);
} catch (error) {
  unhealthy(`app not reachable (${error.cause?.code || error.name})`);
}

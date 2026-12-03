/** Validate configuration only; never infer or probe an arbitrary host. */
export function configuredTcpPort(name, fallback, env = process.env) {
  const raw = String(env[name] ?? "").trim();
  if (!raw) return fallback;
  if (!/^[1-9]\d{0,4}$/.test(raw) || Number(raw) > 65535) throw new Error(`${name} must be a TCP port from 1 to 65535`);
  return Number(raw);
}

export function configuredScraperNetwork(env = process.env) {
  const host = String(env.METIS_SCRAPER_HOST ?? "").trim() || "127.0.0.1";
  if (!["127.0.0.1", "localhost"].includes(host)) throw new Error("METIS_SCRAPER_HOST must be IPv4 loopback for the local scraper");
  return { host: "127.0.0.1", port: configuredTcpPort("METIS_SCRAPER_PORT", 8890, env) };
}

const overrides = {
  search: "MCP_LOCAL_SEARCH_URL",
  fetch: "MCP_LOCAL_SCRAPER_URL",
  scraperSearch: "MCP_LOCAL_SCRAPER_SEARCH_URL",
  context: "CONTEXT_HUB_URL",
};

export function localServiceUrl(kind, env = process.env) {
  if (!Object.hasOwn(overrides, kind)) throw new Error("Unknown local service");
  const explicit = String(env[overrides[kind]] ?? "").trim();
  if (explicit) return explicit;
  if (kind === "context") return `http://127.0.0.1:${configuredTcpPort("METIS_CONTEXT_HUB_PORT", 18083, env)}`;
  if (kind === "search") return `http://127.0.0.1:${configuredTcpPort("METIS_SEARCH_PORT", 8888, env)}/search`;
  const { host, port } = configuredScraperNetwork(env);
  return `http://${host}:${port}/${kind === "fetch" ? "fetch" : "search"}`;
}

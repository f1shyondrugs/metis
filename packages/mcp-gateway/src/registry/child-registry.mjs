import { validEnvName, preservedMcpEnv, encryptMcpEnv, resolveMcpEnv } from "./env-credentials.mjs";
import { mutateRegistry } from "./registry-store.mjs";
import { createHash } from "node:crypto";
import { toolExecutionEnv } from "../dispatch/execution-env.mjs";
import { withTimeout as withChildTimeout, CHILD_CONNECT_TIMEOUT_MS, scoreToolHaystack, toolSearchHaystack, compactToolMatch, mapWithConcurrency, withOverallBudget, SEARCH_REMOTE_CONCURRENCY, SEARCH_STDIO_CONCURRENCY, SEARCH_OVERALL_TIMEOUT_MS, rankToolMatches } from "../dispatch/tool-search.mjs";
import fs from "node:fs/promises";
import { STATE_DIR, ARTIFACT_DIR, REGISTRY_PATH, HOST_ONLY_MCP_IDS, ROOT, CHILD_IDLE_MS } from "../dispatch/runtime-config.mjs";
import { isHostAdminContext } from "../dispatch/execution-context.mjs";
import { Client, StreamableHTTPClientTransport, StdioClientTransport } from "../dispatch/mcp-sdk.mjs";
import { childMcpAllows, childCacheKey, assertChildMcpGrant } from "../policy/capability-policy.mjs";
import { asText } from "../dispatch/result-helpers.mjs";
import { DEFAULT_REGISTRY } from "./default-registry.mjs";

export const childCache = new Map();
const connectingChildren = new Map();
let registryCache = null;
let registryMtime = 0;

export async function ensureState() {
  await fs.mkdir(STATE_DIR, { recursive: true });
  await fs.mkdir(ARTIFACT_DIR, { recursive: true });
  try {
    await fs.access(REGISTRY_PATH);
  } catch {
    await fs.writeFile(REGISTRY_PATH, JSON.stringify({ version: 1, servers: DEFAULT_REGISTRY }, null, 2) + "\n", { mode: 0o600 });
    return;
  }
  const parsed = JSON.parse(await fs.readFile(REGISTRY_PATH, "utf8"));
  const servers = Array.isArray(parsed) ? parsed : parsed.servers || [];
  const existingIds = new Set(servers.map((server) => server.id));
  const missingDefaults = DEFAULT_REGISTRY.filter((server) => !existingIds.has(server.id));
  if (missingDefaults.length) {
    await fs.writeFile(
      REGISTRY_PATH,
      JSON.stringify({ version: 1, servers: [...servers, ...missingDefaults] }, null, 2) + "\n",
      { mode: 0o600 },
    );
  }
}

export async function loadRegistry(force = false) {
  await ensureState();
  const stat = await fs.stat(REGISTRY_PATH);
  if (!force && registryCache && stat.mtimeMs === registryMtime) return registryCache;
  const parsed = JSON.parse(await fs.readFile(REGISTRY_PATH, "utf8"));
  registryCache = Array.isArray(parsed) ? parsed : parsed.servers || [];
  registryMtime = stat.mtimeMs;
  return registryCache;
}

export function visibleRegistry(registry, context = {}) {
  let servers = context.userId
    ? registry.filter((entry) => !entry.ownerId || entry.ownerId === context.userId)
    : registry;
  if (context.userId && !isHostAdminContext(context)) {
    servers = servers.filter((entry) => !HOST_ONLY_MCP_IDS.has(entry.id) || entry.ownerId === context.userId);
  }
  return servers;
}

async function saveRegistry(servers) {
  await fs.writeFile(REGISTRY_PATH, JSON.stringify({ version: 1, servers }, null, 2) + "\n", { mode: 0o600 });
  registryCache = servers;
  registryMtime = (await fs.stat(REGISTRY_PATH)).mtimeMs;
}

export async function removeMcpServer(id, context = {}) {
  await loadRegistry();
  const removed=mutateRegistry(REGISTRY_PATH,registry=>{
    const index=registry.findIndex(entry=>entry.id===id&&(!context.userId||entry.ownerId===context.userId));
    if(index<0)return false;
    registry.splice(index,1);return true;
  });
  if(removed)await closeChild(id);
  await loadRegistry(true);
  return removed;
}

export async function listMcpCredentialTargets(owner) {
  if(!owner)throw Error("An authenticated account is required.");
  return (await loadRegistry(true)).filter(entry=>entry.ownerId===owner && Object.keys(entry.env||{}).length).map(entry=>({kind:"mcp",origin:entry.id,server:entry.id,fields:Object.keys(entry.env),usage:"mcp_request_credentials"}));
}

export async function getMcpEnvironment(id, context = {}) {
  if(!context.userId)throw Error("An authenticated account is required.");
  const entry = (await loadRegistry(true)).find(item => item.id === id && item.ownerId === context.userId);
  if (!entry || entry.kind !== "stdio") throw Error("Account-owned stdio MCP connection not found.");
  return {server:entry.id, name:entry.name, keys:Object.keys(entry.env||{}),
    revision:createHash("sha256").update(JSON.stringify(entry)).digest("hex")};
}

export async function updateMcpEnvironment(id, {set = {}, remove = [], revision}, context = {}) {
  if(!context.userId)throw Error("An authenticated account is required.");
  if (!Array.isArray(remove) || remove.some(name=>!validEnvName(name)) || !set || typeof set!=="object" || Array.isArray(set)) throw Error("Invalid MCP environment changes.");
  await loadRegistry(true);
  const result=mutateRegistry(REGISTRY_PATH,registry=>{
    const index = registry.findIndex(item => item.id === id && item.ownerId === context.userId);
    if (index < 0 || registry[index].kind !== "stdio") throw Error("Account-owned stdio MCP connection not found.");
    const entry = registry[index];
    const current = createHash("sha256").update(JSON.stringify(entry)).digest("hex");
    if (!revision || revision !== current) throw Error("The connection changed. Reload its settings before saving.");
    const env = preservedMcpEnv(entry);
    for (const name of remove) delete env[name];
    const next = {...entry,env:encryptMcpEnv(entry,{...env,...set})};
    registry[index] = next;
    return {server:id,keys:Object.keys(next.env),revision:createHash("sha256").update(JSON.stringify(next)).digest("hex")};
  });
  await loadRegistry(true);
  return result;
}

function expandEnv(value) {
  if (typeof value !== "string") return value;
  return value.replace(/\$\{([A-Z0-9_]+)\}/g, (_, key) => process.env[key] || "");
}

function resolvedEnv(entry) {
  const env = toolExecutionEnv(process.env,{home:process.env.HOME},false);
  for (const [key, value] of Object.entries(resolveMcpEnv(entry))) env[key] = String(entry.env[key]).startsWith("metis-mcp-env:v1:") ? value : expandEnv(String(value));
  return env;
}

export async function closeChild(id) {
  const keys = [...childCache.keys()].filter((key) => key.endsWith(`:${id}`));
  await Promise.all(keys.map(async (key) => {
    const cached = childCache.get(key);
    if (!cached) return;
    childCache.delete(key);
    try { await cached.client.close(); } catch {}
    try { await cached.transport.close(); } catch {}
  }));
}

async function connectChild(entry, serverId, cacheKey) {
  if (process.env.METIS_VAULT_ADMIN_SOCKET || process.env.METIS_VAULT_RUNTIME_SOCKET) {
    throw new Error("External MCP processes require a separately verified isolation boundary in a Vault deployment");
  }
  const client = new Client({ name: "mcp-gateway", version: "4.0.0" }, { capabilities: {} });
  let transport;
  try {
    if (entry.kind === "remote") {
      const headers = {};
      for (const [key, value] of Object.entries(entry.headers || {})) headers[key] = expandEnv(String(value));
      transport = new StreamableHTTPClientTransport(new URL(entry.url), { requestInit: { headers } });
    } else if (entry.kind === "stdio") {
      transport = new StdioClientTransport({
        command: entry.command,
        args: (entry.args || []).map(expandEnv),
        env: resolvedEnv(entry),
        cwd: entry.cwd || ROOT,
        stderr: "pipe",
      });
      // Child stderr may echo passwords or tokens. Never retain raw child output.
      if (transport.stderr) transport.stderr.on("data", () => {});
    } else {
      throw new Error(`Unsupported child MCP kind: ${entry.kind}`);
    }
    await withChildTimeout(
      client.connect(transport),
      CHILD_CONNECT_TIMEOUT_MS,
      `Timed out connecting to MCP server ${serverId}`,
    );
    const item = { entry, client, transport, active: 0, lastUsed: Date.now(), tools: null, toolsAt: 0 };
    childCache.set(cacheKey, item);
    return item;
  } catch (error) {
    try { await client.close(); } catch {}
    try { if (transport) await transport.close(); } catch {}
    throw error;
  }
}

async function getChild(serverId, context = {}) {
  if (!childMcpAllows(serverId, "*", context)) {
    throw new Error(`Child MCP server ${serverId} is not granted by the run capability manifest.`);
  }
  const registry = visibleRegistry(await loadRegistry(), context);
  const entry = registry.find((s) => s.id === serverId);
  if (!entry) throw new Error(`Unknown MCP server: ${serverId}`);
  if (!entry.enabled) throw new Error(`MCP server ${serverId} is disabled. ${entry.note || ""}`.trim());
  if (entry.kind === "stdio" && context.userId && !isHostAdminContext(context)) {
    throw new Error("Shared stdio MCP servers require a Host-Admin; per-user process isolation is not available.");
  }
  // New configuration gets a new child; in-flight calls keep their original transport.
  const cacheKey = `${createHash("sha256").update(JSON.stringify(entry)).digest("hex")}:${childCacheKey(serverId, context)}`;
  const cached = childCache.get(cacheKey);
  if (cached) {
    cached.lastUsed = Date.now();
    return cached;
  }
  const inflight = connectingChildren.get(cacheKey);
  if (inflight) return inflight;
  const pending = connectChild(entry, serverId, cacheKey).finally(() => connectingChildren.delete(cacheKey));
  connectingChildren.set(cacheKey, pending);
  return pending;
}

export async function childTools(serverId, force = false, context = {}) {
  const child = await getChild(serverId, context);
  if (!force && child.tools && Date.now() - child.toolsAt < 5 * 60 * 1000) return child.tools;
  const response = await withChildTimeout(
    child.client.listTools(),
    CHILD_CONNECT_TIMEOUT_MS,
    `Timed out listing tools from MCP server ${serverId}`,
  );
  child.tools = response.tools || [];
  child.toolsAt = Date.now();
  return child.tools.filter((tool) => childMcpAllows(serverId, tool.name, context));
}

async function collectServerToolMatches(entry, query, context) {
  const serverTools = await childTools(entry.id, false, context);
  const matches = [];
  for (const tool of serverTools) {
    const score = scoreToolHaystack(query, toolSearchHaystack(entry, tool));
    if (score > 0) matches.push(compactToolMatch(entry, tool, score));
  }
  return matches;
}

export async function searchEnabledChildTools(registry, query, limit, context) {
  const remotes = registry.filter((entry) => entry.kind === "remote");
  const stdio = registry.filter((entry) => entry.kind !== "remote");
  const found = [];
  const errors = [];
  const scan = async (entries, concurrency) => {
    const rows = await mapWithConcurrency(entries, concurrency, async (entry) => {
      try {
        return { matches: await collectServerToolMatches(entry, query, context), error: null };
      } catch (err) {
        return { matches: [], error: { server: entry.id, error: err.message } };
      }
    });
    for (const row of rows) {
      found.push(...row.matches);
      if (row.error) errors.push(row.error);
    }
  };
  await withOverallBudget(
    (async () => {
      await scan(remotes, SEARCH_REMOTE_CONCURRENCY);
      await scan(stdio, SEARCH_STDIO_CONCURRENCY);
      return true;
    })(),
    SEARCH_OVERALL_TIMEOUT_MS,
    () => {
      errors.push({ server: "*", error: "search_budget_exceeded" });
      return false;
    },
  );
  return { tools: rankToolMatches(found, limit), errors };
}

export async function callChild(serverId, toolName, args = {}, context = {}) {
  if (process.env.METIS_VAULT_ADMIN_SOCKET || process.env.METIS_VAULT_RUNTIME_SOCKET) {
    throw new Error("External MCP tools are unavailable in this Vault deployment");
  }
  assertChildMcpGrant(serverId, toolName, context);
  const child = await getChild(serverId, context);
  child.lastUsed = Date.now();
  child.active++;
  try { return await child.client.callTool({ name: toolName, arguments: args || {} }); }
  finally { child.active--; child.lastUsed = Date.now(); }
}

setInterval(async () => {
  const now = Date.now();
  for (const [id, child] of childCache.entries()) {
    if (!child.active && now - child.lastUsed > CHILD_IDLE_MS) {
      childCache.delete(id);
      try { await child.client.close(); } catch {}
      try { await child.transport.close(); } catch {}
    }
  }
}, 60_000).unref();

export function returnChildResult(result) {
  if (!result || !Array.isArray(result.content)) return asText(result);
  return result;
}

export function childResultText(result) {
  return (result?.content || []).filter((item) => item.type === "text").map((item) => item.text).join("\n");
}

export function childResultJson(result) {
  const text = childResultText(result);
  try { return JSON.parse(text); }
  catch { throw new Error(`Child MCP did not return JSON: ${text.slice(0, 1000)}`); }
}

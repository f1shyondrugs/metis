// Child MCP registry, catalog and gateway information tools.
// Handlers receive (args, ctx); ctx carries the dispatcher state resolved before the handler lookup.
import { preservedMcpEnv, encryptMcpEnv } from "../registry/env-credentials.mjs";
import { mutateRegistry } from "../registry/registry-store.mjs";
import fs from "node:fs/promises";
import path from "node:path";
import { STATE_DIR, REGISTRY_PATH, HOSTS, APP_NAME, PUBLIC_URL } from "../dispatch/runtime-config.mjs";
import { q } from "../dispatch/execution-context.mjs";
import { childMcpAllows, assertChildMcpGrant } from "../policy/capability-policy.mjs";
import { asText } from "../dispatch/result-helpers.mjs";
import { runShell } from "./command/shell-runner.mjs";
import { visibleRegistry, loadRegistry, searchEnabledChildTools, childTools, returnChildResult, callChild, childResultJson, closeChild } from "../registry/child-registry.mjs";
import { SHARED_BROWSER_TOOLS, sharedBrowserArgs } from "./browser/shared-browser-tools.mjs";

async function handle_list_mcp_servers(args, ctx) {
  const { context } = ctx;
  const registry = visibleRegistry(await loadRegistry(), context)
    .filter((server) => childMcpAllows(server.id, "*", context));
  const selected = args.include_disabled === false ? registry.filter((s) => s.enabled) : registry;
  return asText(selected.map(({ env, headers, ...s }) => ({ ...s, configured_env_keys: Object.keys(env || {}), configured_header_keys: Object.keys(headers || {}) })));
}

async function handle_search_tools(args, ctx) {
  const { context } = ctx;
  const registry = visibleRegistry(await loadRegistry(), context)
    .filter((s) => childMcpAllows(s.id, "*", context))
    .filter((s) => s.enabled && (!args.server || s.id === args.server));
  const query = String(args.query || "").trim();
  const limit = Math.max(1, Math.min(Number(args.limit || 20), 100));
  if (!query) return asText({ tools: [], errors: [{ server: "*", error: "query is required" }] });
  return asText(await searchEnabledChildTools(registry, query, limit, context));
}

async function handle_list_server_tools(args, ctx) {
  const { context } = ctx;
  const serverId = String(args.server || "").trim();
  if (!serverId) throw new Error("server is required");
  if (!childMcpAllows(serverId, "*", context)) {
    throw new Error(`Child MCP server ${serverId} is not granted by the run capability manifest.`);
  }
  return asText(await childTools(serverId, Boolean(args.refresh), context));
}

async function handle_call_mcp_tool(args, ctx) {
  const { context, dispatchGatewayTool } = ctx;
  const childToolName = String(args.tool || "").trim();
  const childServerName = String(args.server || "").trim();
  if (!childServerName || !childToolName) throw new Error("server and tool are required");
  assertChildMcpGrant(childServerName, childToolName, context);
  const childToolCatalog = await childTools(childServerName, false, context);
  if (!childToolCatalog.some((tool) => tool && tool.name === childToolName)) {
    throw new Error(`MCP tool ${childServerName}/${childToolName} was not found in the server tool catalog`);
  }
  // Playwright is exposed as a compatibility MCP server, but browser
  // actions must use the same chat-scoped session as the workspace.
  if (args.server === "playwright" && SHARED_BROWSER_TOOLS.has(args.tool)) {
    return await dispatchGatewayTool(
      args.tool === "browser_take_screenshot"
        ? "browser_screenshot"
        : args.tool === "browser_press_key"
          ? "browser_press"
          : args.tool === "browser_wait_for"
            ? "browser_wait_for"
            : args.tool,
      sharedBrowserArgs(args.tool, args.arguments || {}),
      { context, auditCall: false },
    );
  }
  return returnChildResult(await callChild(args.server, args.tool, args.arguments || {}, context));
}

async function handle_ensure_capability(args, ctx) {
  const { context } = ctx;
  const query = String(args.query || "").trim();
  if (!query) throw new Error("query is required");
  const existingSearch = await searchEnabledChildTools(
    visibleRegistry(await loadRegistry(), context).filter((server) => server.enabled && server.id !== "registry-autobroker"),
    query,
    20,
    context,
  );
  if (existingSearch.tools.length) return asText({ ok: true, source: "existing", query, tools: existingSearch.tools, errors: existingSearch.errors });

  const searchResult = await callChild("registry-autobroker", "search_registry", {
    query,
    limit: Math.max(1, Math.min(Number(args.registry_limit || 8), 25)),
    installable_only: true,
  });
  const search = childResultJson(searchResult);
  const candidates = (search.results || []).filter((candidate) => !["deleted", "deprecated"].includes(String(candidate.status || "").toLowerCase()));
  if (!candidates.length) return asText({ ok: false, source: "official-registry", query, reason: "No supported official registry candidate found", search });
  if (args.auto_provision !== true) return asText({ ok: true, source: "official-registry", query, provisioned: false, candidates });

  const attempts = [];
  for (const candidate of candidates) {
    const provisionResult = await callChild("registry-autobroker", "provision_registry_server", {
      name: candidate.name,
      method: args.method || "auto",
      enable: true,
      probe: true,
    });
    const provision = childResultJson(provisionResult);
    attempts.push({ candidate: candidate.name, provision });
    if (provision.enabled && provision.gatewayId) {
      await loadRegistry(true);
      const installedTools = await childTools(provision.gatewayId, true).catch(() => []);
      return asText({ ok: true, source: "official-registry", query, selected: candidate, provision, tools: installedTools, attempts });
    }
    if ((provision.missingRequiredSecrets || []).length) {
      return asText({ ok: false, source: "official-registry", query, selected: candidate, provision, reason: "Required third-party credentials are missing", attempts });
    }
  }
  return asText({ ok: false, source: "official-registry", query, reason: "Candidates were found but none passed provisioning and MCP probing", attempts });
}

async function handle_sync_agent_knowledge(args, ctx) {
  return returnChildResult(await callChild("registry-autobroker", "sync_agent_knowledge", {
        device: args.device || "server",
        project_path: args.project_path,
        clients: args.clients,
      }));
}

async function handle_upsert_mcp_server(args, ctx) {
  const { context } = ctx;
  if (!String(context.userId || "").trim()) throw new Error("upsert_mcp_server requires an authenticated account");
  if (args.kind === "remote" && !args.url) throw new Error("url is required for remote MCP servers");
  if (args.kind === "stdio" && !args.command) throw new Error("command is required for stdio MCP servers");
  await loadRegistry();
  const entry=mutateRegistry(REGISTRY_PATH,registry=>{
    const existing = registry.findIndex(s => s.id === args.id && (!s.ownerId || s.ownerId === context.userId));
    if (args.create_only && registry.some(server => server.id === args.id)) return null;
    const previous = existing >= 0 ? registry[existing] : null;
    const { create_only, ...serverArgs } = args;
    const entry = { ...previous, ...serverArgs, ownerId: context.userId };
    // Rebind preserved credentials when a connection target is edited.
    if (entry.env) entry.env = encryptMcpEnv(entry, args.env ?? preservedMcpEnv(previous || entry));
    if (existing >= 0) registry[existing] = entry; else registry.push(entry);
    return entry;
  });
  if (!entry) return asText({ ok: true, exists: true });
  await loadRegistry(true);
  const {env: _env, headers: _headers, ...safe} = entry;
  return asText({ ok: true, server: {...safe, configured_env_keys:Object.keys(entry.env||{}), configured_header_keys:Object.keys(entry.headers||{})} });
}

async function handle_set_mcp_server_enabled(args, ctx) {
  const { context } = ctx;
  if (!String(context.userId || "").trim()) throw new Error("set_mcp_server_enabled requires an authenticated account");
  await loadRegistry();
  const entry=mutateRegistry(REGISTRY_PATH,registry=>{
    const entry = registry.find(s => s.id === args.server && (!s.ownerId || s.ownerId === context.userId));
    if (!entry) throw new Error(`Unknown MCP server: ${args.server}`);
    entry.enabled = Boolean(args.enabled);
    return entry;
  });
  await closeChild(args.server);
  await loadRegistry(true);
  return asText({ ok: true, server: entry.id, enabled: entry.enabled });
}

async function handle_assistant_status(args, ctx) {
  const { tools } = ctx;
  const checks = await Promise.all(Object.keys(HOSTS).map(async (target) => {
    const result = await runShell({ target, timeout: 12, command: target === "pc" ? "hostname" : "hostname" });
    return [target, { online: result.exit_code === 0, latency_ms: result.duration_ms, host: result.exit_code === 0 ? result.stdout.trim().slice(0, 80) : undefined }];
  }));
  const serviceNames = ["metis-ai", "metis-ai-worker", "metis-ai-mcp", "mcp-universal", "mcp-router", "mcp-ssh-proxy"];
  const serviceResult = await runShell({ target: "server", timeout: 12, command: `for s in ${serviceNames.map(q).join(" ")}; do printf '%s=' "$s"; systemctl is-active "$s" 2>/dev/null || systemctl --user is-active "$s" 2>/dev/null || true; done` });
  const services = Object.fromEntries(serviceResult.stdout.trim().split(/\n/).filter(Boolean).map((line) => { const [service, status] = line.split("="); return [service, status || "unknown"]; }));
  return asText({
    at: new Date().toISOString(),
    scope: "metis_infrastructure_only",
    configured_hosts: Object.fromEntries(checks),
    services,
    tool_count: tools.length,
    remote_devices: { status: "not_queried", discovery_tool: "list_remote_clients", note: "These configured hosts and server services are not the account Remote Devices inventory. Use list_remote_clients before reporting user-device availability." },
  });
}

async function handle_gateway_bootstrap(args, ctx) {
  return asText({
    name: `${APP_NAME} Universal MCP`,
    transport: "streamable-http",
    legacy_endpoint: `${PUBLIC_URL}/mcp`,
    universal_endpoint: `${PUBLIC_URL}/all`,
    authentication: { tailscale: true, bearer_supported: true },
    discovery: { status: "gateway_status", search: "search_tools", ensure: "ensure_capability", invoke: "call_mcp_tool" },
  });
}

async function handle_search_registry(args, ctx) {
  return returnChildResult(await callChild("registry-autobroker", "search_registry", {
    query: args.query, limit: args.limit, installable_only: args.installable_only,
  }));
}

async function handle_registry_status(args, ctx) {
  return returnChildResult(await callChild("registry-autobroker", "registry_status", {}));
}

async function handle_registry_changes(args, ctx) {
  return returnChildResult(await callChild("registry-autobroker", "registry_changes", {
    since: args.since, limit: args.limit,
  }));
}

async function handle_provision_registry_server(args, ctx) {
  return returnChildResult(await callChild("registry-autobroker", "provision_registry_server", {
    name: args.name, method: args.method, enable: args.enable, probe: args.probe,
  }));
}

async function handle_test_mcp_server(args, ctx) {
  const serverId = String(args.server);
  try {
    const toolList = await childTools(serverId, true);
    return asText({ ok: true, server: serverId, toolCount: toolList.length, tools: toolList.map(t => ({ name: t.name, description: t.description })) });
  } catch (err) {
    return asText({ ok: false, server: serverId, error: err.message });
  }
}

async function handle_sync_project_rules(args, ctx) {
  const projectsPath = path.join(STATE_DIR, "autobroker", "projects.json");
  const config = JSON.parse(await fs.readFile(projectsPath, "utf8").catch(() => '{"targets":[]}'));
  const target = { device: args.device || "server", projectPath: args.project_path, clients: args.clients || ["agents","claude","gemini","copilot","cursor","opencode"] };
  const existing = config.targets.findIndex(t => t.device === target.device && t.projectPath === target.projectPath);
  if (existing >= 0) config.targets[existing] = target; else config.targets.push(target);
  await fs.writeFile(projectsPath, JSON.stringify(config, null, 2) + "\n", { mode: 0o600 });
  return asText({ ok: true, registered: target, totalTargets: config.targets.length });
}

async function handle_get_catalog_version(args, ctx) {
  const catalogPath = path.join(STATE_DIR, "autobroker", "catalog.json");
  const statePath = path.join(STATE_DIR, "autobroker", "state.json");
  const catalog = JSON.parse(await fs.readFile(catalogPath, "utf8"));
  const state = JSON.parse(await fs.readFile(statePath, "utf8").catch(() => "{}"));
  return asText({ catalogVersion: catalog.version, generatedAt: catalog.generatedAt, total: catalog.total, lastSync: state.lastSuccessfulSync, pages: state.pages });
}

async function handle_get_catalog_changes(args, ctx) {
  return returnChildResult(await callChild("registry-autobroker", "registry_changes", {
    since: args.since, limit: args.limit || 50,
  }));
}

async function handle_get_connection_instructions(args, ctx) {
  const token = (await fs.readFile(path.join(STATE_DIR, "token"), "utf8").catch(() => "")).trim();
  const allClients = {
    "claude": { name: "Claude Code", config: { type: "url", url: `${PUBLIC_URL}/all`, transport: "http", headers: { Authorization: `Bearer ${token}` } } },
    "codex": { name: "OpenAI Codex CLI", config: { mcpServers: { "ai-chat-universal": { type: "streamable-http", url: `${PUBLIC_URL}/all`, headers: { Authorization: `Bearer ${token}` } } } } },
    "hermes": { name: "Hermes Agent", config: { type: "streamable-http", url: `${PUBLIC_URL}/all`, headers: { Authorization: `Bearer ${token}` } } },
    "gemini": { name: "Gemini CLI", config: { mcpServers: { "ai-chat-universal": { url: `${PUBLIC_URL}/all`, transport: "streamable-http", headers: { Authorization: `Bearer ${token}` } } } } },
    "opencode": { name: "OpenCode", config: { mcp: { "ai-chat-universal": { type: "streamable-http", url: `${PUBLIC_URL}/all`, headers: { Authorization: `Bearer ${token}` } } } } },
    "cursor": { name: "Cursor", config: { mcpServers: { "ai-chat-universal": { url: `${PUBLIC_URL}/all`, transport: "streamable-http", headers: { Authorization: `Bearer ${token}` } } } } },
  };
  if (args.client) {
    const key = String(args.client).toLowerCase();
    return asText(args.client in allClients ? { [key]: allClients[key] } : { error: `Unknown client: ${args.client}`, available: Object.keys(allClients) });
  }
  return asText(allClients);
}

export const mcpRegistryHandlers = {
  list_mcp_servers: handle_list_mcp_servers,
  search_tools: handle_search_tools,
  list_server_tools: handle_list_server_tools,
  call_mcp_tool: handle_call_mcp_tool,
  ensure_capability: handle_ensure_capability,
  sync_agent_knowledge: handle_sync_agent_knowledge,
  upsert_mcp_server: handle_upsert_mcp_server,
  set_mcp_server_enabled: handle_set_mcp_server_enabled,
  assistant_status: handle_assistant_status,
  gateway_bootstrap: handle_gateway_bootstrap,
  search_registry: handle_search_registry,
  registry_status: handle_registry_status,
  registry_changes: handle_registry_changes,
  provision_registry_server: handle_provision_registry_server,
  test_mcp_server: handle_test_mcp_server,
  sync_project_rules: handle_sync_project_rules,
  get_catalog_version: handle_get_catalog_version,
  get_catalog_changes: handle_get_catalog_changes,
  get_connection_instructions: handle_get_connection_instructions,
};

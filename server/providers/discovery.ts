import { loadManagedProviderSdk } from "./managed-cli";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { readFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import path from "node:path";
import { config } from "@/server/runtime/config";
import { createCodexHome } from "@/server/providers/codex/home";
import { codexCachedContextWindow } from "@/server/providers/codex/context";
import { codexCliExecutable, codexCliVersion } from "@/server/providers/codex/cli";
import { providerProcessEnv } from "@/server/providers/process-env";
import {spawnNative,withNativeRuntime} from "./native-sandbox";
import { isClaudeCliConnection } from "./claude-code/cli-login";
import { discoverClaudeCliModels } from "./claude-code/model-discovery";
import { discoverClaudeOAuthModels } from "./claude-code/oauth-discovery";
import { ollamaBaseUrls, ollamaModelDetails } from "@/server/providers/ollama/discovery";
import {
  listProviderModels,
  saveProviderModels,
  type ProviderConnectionWithSecret,
} from "@/server/providers/provider-connections";
import { getProviderDefinition, getProviderModelDefinition, getVerifiedProviderCapabilities } from "@/server/providers/registry";
import { contextWindowOf } from "@/shared/model-picker/context-window";
import { resolveModelContextMetadata } from "@/server/providers/model-context-metadata";
import {
  modelKey,
  type ProviderModel,
  type ProviderModelDefinition,
  type ProviderDefinition,
  type ProviderCapabilities,
} from "@/shared/model-picker/types";

export function normalizeBaseUrl(baseUrl: string | undefined) {
  if (!baseUrl?.trim()) return undefined;
  const parsed = new URL(baseUrl.trim());
  parsed.hash = "";
  parsed.search = "";
  parsed.pathname = parsed.pathname.replace(/\/+(?=$)/, "");
  return parsed.toString().replace(/\/+$/, "");
}

function modelEndpoints(baseUrl: string | undefined) {
  const clean = normalizeBaseUrl(baseUrl);
  if (!clean) return [];
  const candidates = clean.endsWith("/v1")
    ? [`${clean}/models`]
    : [`${clean}/models`, `${clean}/v1/models`];
  return [...new Set(candidates)];
}

function authHeaders(providerKey: string, secret?: string): Record<string, string> {
  if (!secret) return {};
  if (providerKey === "anthropic") {
    return {
      "x-api-key": secret,
      "anthropic-version": "2023-06-01",
    };
  }
  if (providerKey === "google") {
    return { "x-goog-api-key": secret };
  }
  return { Authorization: `Bearer ${secret}` };
}

function authHeaderVariants(providerKey: string, secret?: string) {
  if (!secret?.trim()) return [{}];
  const preferred = authHeaders(providerKey, secret.trim());
  return [
    preferred,
    { Authorization: `Bearer ${secret.trim()}` },
    { "x-api-key": secret.trim() },
    { "api-key": secret.trim() },
  ].filter((headers, index, all) =>
    index === all.findIndex((candidate) => JSON.stringify(candidate) === JSON.stringify(headers)),
  );
}

export type CodexOAuthCredentials = {
  access: string;
  refresh: string;
  idToken: string;
  accountId: string;
  expires: number;
};

export function readCodexOAuthCredentials(
  secret: string,
  options: { allowExpired?: boolean } = {},
): CodexOAuthCredentials {
  let parsed: unknown;
  try {
    parsed = JSON.parse(secret);
  } catch {
    throw new Error("Codex OAuth credentials are not valid JSON.");
  }
  const root = parsed && typeof parsed === "object" && !Array.isArray(parsed)
    ? parsed as Record<string, unknown>
    : {};
  const raw = root["openai-codex"];
  const record = raw && typeof raw === "object" && !Array.isArray(raw)
    ? raw as Record<string, unknown>
    : {};
  const access = typeof record.access === "string" ? record.access.trim() : "";
  const refresh = typeof record.refresh === "string" ? record.refresh.trim() : "";
  const idToken = typeof record.idToken === "string"
    ? record.idToken.trim()
    : typeof record.id_token === "string"
      ? record.id_token.trim()
      : "";
  const accountId = typeof record.accountId === "string"
    ? record.accountId.trim()
    : typeof record.account_id === "string"
      ? record.account_id.trim()
      : "";
  const rawExpiry = record.expires ?? record.expiresAt;
  const expiryNumber = typeof rawExpiry === "number" ? rawExpiry : Number(rawExpiry);
  const expires = Number.isFinite(expiryNumber) && expiryNumber > 0
    ? (expiryNumber < 1e12 ? expiryNumber * 1_000 : expiryNumber)
    : 0;
  if (!access || !refresh || !idToken || !accountId || !expires) {
    throw new Error(
      "Codex OAuth credentials require access, refresh, idToken, accountId, and expiry.",
    );
  }
  if (!options.allowExpired && expires <= Date.now()) {
    throw new Error("Codex OAuth access credentials have expired.");
  }
  return { access, refresh, idToken, accountId, expires };
}

type DiscoveredModel = {
  id: string;
  displayName: string;
  description?: string;
  contextWindow?: number;
  contextWindowDiscovered?: boolean;
  contextWindowSource?: ProviderModelDefinition["contextWindowSource"];
  maxOutputTokens?: number;
  capabilities?: ProviderModel["capabilities"];
  parameterSource?: ProviderModelDefinition["parameterSource"];
  parameters?: ProviderModelDefinition["parameters"];
  defaultParams?: ProviderModelDefinition["defaultParams"];
  tags?: string[];
};

export const NON_CHAT_TOOL_MODEL = /(\bembed|whisper|tts|dall-e|dalle|sora|moderation|babbage|davinci-002|realtime|transcribe|chatgpt-image|gpt-image|gpt-audio|omni-moderation)/i;

function maxOutputTokensOf(value: unknown, depth = 0): number | undefined {
  if (!value || typeof value !== "object" || depth > 3) return undefined;
  const record = value as Record<string, unknown>;
  for (const key of [
    "maxOutputTokens",
    "max_output_tokens",
    "outputTokenLimit",
    "output_token_limit",
    "max_completion_tokens",
    "max_tokens",
  ]) {
    const raw = record[key];
    if (typeof raw === "number" && Number.isFinite(raw) && raw > 0) return Math.round(raw);
  }
  for (const key of ["limits", "metadata", "model_info", "modelInfo", "info", "top_provider", "spec"]) {
    const nested = maxOutputTokensOf(record[key], depth + 1);
    if (nested) return nested;
  }
  return undefined;
}

export function modelSupportsChatTools(id: string, displayName = "") {
  const hay = `${id} ${displayName}`;
  if (NON_CHAT_TOOL_MODEL.test(hay)) return false;
  if (/\binstruct\b/i.test(hay)) return false;
  return true;
}

export function parseDiscoveredModel(value: unknown): DiscoveredModel | null {
  if (!value || typeof value !== "object") return null;
  const item = value as Record<string, unknown>;
  const id = typeof item.id === "string"
    ? item.id
    : typeof item.slug === "string"
      ? item.slug
      : typeof item.model === "string"
        ? item.model
    : typeof item.name === "string"
      ? item.name.replace(/^models\//, "")
      : "";
  if (!id) return null;
  const displayName =
    typeof item.display_name === "string"
      ? item.display_name
      : typeof item.displayName === "string"
        ? item.displayName
        : id;
  const contextWindow = contextWindowOf(item);
  const maxOutputTokens = maxOutputTokensOf(item);
  const capabilities = item.capabilities && typeof item.capabilities === "object"
    ? item.capabilities as ProviderModel["capabilities"]
    : undefined;
  const parameters = Array.isArray(item.parameters)
    ? item.parameters as ProviderModelDefinition["parameters"]
    : undefined;
  const defaultParams = Array.isArray(item.defaultParams)
    ? item.defaultParams as ProviderModelDefinition["defaultParams"]
    : undefined;
  return {
    id,
    displayName,
    ...(typeof item.description === "string" ? { description: item.description } : {}),
    ...(contextWindow ? { contextWindow, contextWindowDiscovered: true, contextWindowSource: "provider" as const } : {}),
    ...(maxOutputTokens ? { maxOutputTokens } : {}),
    ...(capabilities ? { capabilities } : {}),
    ...(parameters ? { parameters, parameterSource: "provider" as const } : {}),
    ...(defaultParams ? { defaultParams } : {}),
    ...(Array.isArray(item.tags) ? { tags: item.tags.filter((tag): tag is string => typeof tag === "string").slice(0, 32) } : {}),
  };
}

export function mergeDiscoveredContextWindow(options: {
  discovered?: number;
  stored?: number;
  catalog?: number;
}): number | undefined {
  const valid = (value: unknown) =>
 typeof value === "number" && Number.isFinite(value) && value >= 1_024
 ? Math.round(value)
 : undefined;
 return valid(options.discovered) ?? valid(options.stored) ?? valid(options.catalog);
}

async function fetchJson(url: string, headers: Record<string, string>, requestBody?: Record<string, unknown>) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  try {
    const response = await fetch(url, {
      headers: { Accept: "application/json", ...(requestBody ? { "Content-Type": "application/json" } : {}), ...headers },
      ...(requestBody ? { method: "POST", body: JSON.stringify(requestBody) } : {}),
      signal: controller.signal,
    });
    const body = await response.text();
    let parsed: unknown = {};
    try {
      parsed = body ? JSON.parse(body) : {};
    } catch {
      parsed = {};
    }
    if (!response.ok) {
      const detail = parsed && typeof parsed === "object" && "error" in parsed
        ? String((parsed as { error?: unknown }).error)
        : `HTTP ${response.status}`;
      const error = new Error(`${detail} (HTTP ${response.status})`.slice(0, 300)) as Error & { status?: number };
      error.status = response.status;
      throw error;
    }
    return parsed;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchDiscoveryJson(
  urls: string[],
  providerKey: string,
  secret?: string,
) {
  let lastError: (Error & { status?: number }) | undefined;
  for (const url of urls) {
    for (const headers of authHeaderVariants(providerKey, secret)) {
      try {
        return await fetchJson(url, headers);
      } catch (error) {
        lastError = error instanceof Error ? error as Error & { status?: number } : new Error(String(error));
        if (lastError.status !== 401 && lastError.status !== 403) break;
      }
    }
  }
  throw lastError || new Error("Model discovery failed.");
}


export type CodexAppServerModel = {
  model?: string;
  id?: string;
  displayName?: string;
  description?: string;
  supportedReasoningEfforts?: Array<{ reasoningEffort?: string; description?: string }>;
  defaultReasoningEffort?: string;
  additionalSpeedTiers?: string[];
  serviceTiers?: Array<{ id?: string; name?: string; description?: string }>;
  defaultServiceTier?: string | null;
  hidden?: boolean;
};

export function codexSpeedOptions(model: Pick<CodexAppServerModel, "serviceTiers" | "additionalSpeedTiers" | "defaultServiceTier">) {
  const tiers = [
    ...(model.serviceTiers || []),
    ...(model.additionalSpeedTiers || []).map((id) => ({ id, name: id === "fast" ? "Fast" : id })),
  ]
    .flatMap((tier) => {
      const value = tier.id?.trim();
      if (!value) return [];
      return [{
        value,
        ...(tier.name?.trim() ? { displayName: tier.name.trim() } : {}),
      }];
    })
    .filter((tier, index, all) => all.findIndex((candidate) => candidate.value === tier.value) === index);
  if (!tiers.length) return {};
  const selectedDefault = model.defaultServiceTier?.trim();
  return {
    parameter: {
      id: "speed",
      displayName: "Speed",
      values: [
        { value: "default", displayName: "Standard" },
        ...tiers,
      ],
    },
    defaultParam: {
      id: "speed",
      value: selectedDefault && tiers.some((tier) => tier.value === selectedDefault)
        ? selectedDefault
        : "default",
    },
  };
}

export function codexClientVersion() {
  const activeVersion = codexCliVersion();
  if (activeVersion) return activeVersion;
  try {
    const packageJson = JSON.parse(readFileSync(
      path.join(config.root, "node_modules", "@openai", "codex", "package.json"),
      "utf8",
    )) as { version?: unknown };
    return typeof packageJson.version === "string" ? packageJson.version.trim() : "";
  } catch {
    return "";
  }
}

export function codexModelDiscoveryUrl(clientVersion = codexClientVersion()) {
  const url = new URL("https://chatgpt.com/backend-api/codex/models");
  if (clientVersion) url.searchParams.set("client_version", clientVersion);
  return url.toString();
}

async function discoverCodexModelsViaAppServer(connection: ProviderConnectionWithSecret): Promise<DiscoveredModel[]> {
  return withNativeRuntime(connection.ownerId,undefined,()=>discoverIsolatedCodexModels(connection));
}
async function discoverIsolatedCodexModels(connection: ProviderConnectionWithSecret): Promise<DiscoveredModel[]> {
  if (connection.authType !== "oauth" && connection.authType !== "account") {
    throw new Error("Codex app-server discovery requires account or OAuth authentication.");
  }
  const codexHome = await createCodexHome(connection.secret, connection.authType);
  if (!codexHome) throw new Error("Codex credentials are unavailable.");
  const executable = codexCliExecutable();
  const child = spawnNative(executable, ["app-server", "--stdio"], {
    cwd: config.root,
    env: providerProcessEnv({ CODEX_HOME: codexHome.home }),
    stdio: ["pipe", "pipe", "pipe"],
  });
  const lines = createInterface({ input: child.stdout });
  let nextId = 1;
  const pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  let stderr = "";
  child.stderr.on("data", (chunk) => { stderr = `${stderr}${String(chunk)}`.slice(-8_000); });
  lines.on("line", (line) => {
    try {
      const message = JSON.parse(line) as { id?: number; result?: unknown; error?: { message?: string } };
      if (typeof message.id !== "number") return;
      const request = pending.get(message.id);
      if (!request) return;
      pending.delete(message.id);
      if (message.error) request.reject(new Error(message.error.message || "Codex app-server request failed."));
      else request.resolve(message.result);
    } catch {
      // Ignore non-protocol output. Codex notifications do not have request ids.
    }
  });
  const request = <T>(method: string, params: Record<string, unknown> = {}) => new Promise<T>((resolve, reject) => {
    const id = nextId++;
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`Codex app-server ${method} timed out.`));
    }, 10_000);
    pending.set(id, {
      resolve: (value) => { clearTimeout(timer); resolve(value as T); },
      reject: (error) => { clearTimeout(timer); reject(error); },
    });
    child.stdin.write(`${JSON.stringify({ id, method, params })}\n`);
  });
  try {
    await request("initialize", {
      clientInfo: { name: "metis-ai", title: "Metis", version: "1.0.0" },
      capabilities: { experimentalApi: true },
    });
    child.stdin.write(`${JSON.stringify({ method: "initialized" })}\n`);
    const models: CodexAppServerModel[] = [];
    let cursor: string | null | undefined;
    do {
      const result = await request<{ data?: CodexAppServerModel[]; nextCursor?: string | null }>(
        "model/list",
        cursor ? { cursor } : {},
      );
      models.push(...(result.data || []));
      cursor = result.nextCursor;
    } while (cursor);
    const visible = models.filter((model) => !model.hidden && (model.model || model.id));
    if (!visible.length) throw new Error("Codex app-server returned no models for this account.");
    return visible.map((model) => {
      const id = model.model || model.id!;
      const reasoningValues = (model.supportedReasoningEfforts || [])
        .map((entry) => entry.reasoningEffort?.trim())
        .filter((value): value is string => Boolean(value))
        .map((value) => ({ value }));
      const metadata = resolveModelContextMetadata({
        connection,
        modelId: id,
        displayName: model.displayName || id,
        providerContextWindow: contextWindowOf(model) ?? codexCachedContextWindow(codexHome.home, id),
        allowInference: false,
      });
      const speed = codexSpeedOptions(model);
      const parameters: NonNullable<DiscoveredModel["parameters"]> = [
        ...(reasoningValues.length
          ? [{ id: "effort", displayName: "Reasoning", values: reasoningValues }]
          : []),
        ...(speed.parameter ? [speed.parameter] : []),
      ];
      const defaultParams: NonNullable<DiscoveredModel["defaultParams"]> = [
        ...(model.defaultReasoningEffort && reasoningValues.some((entry) => entry.value === model.defaultReasoningEffort)
          ? [{ id: "effort", value: model.defaultReasoningEffort }]
          : []),
        ...(speed.defaultParam ? [speed.defaultParam] : []),
      ];
      return {
        id,
        displayName: model.displayName || id,
        description: model.description,
        ...(metadata.contextWindow ? { contextWindow: metadata.contextWindow, contextWindowSource: metadata.source } : {}),
        ...(metadata.maxOutputTokens ? { maxOutputTokens: metadata.maxOutputTokens } : {}),
        ...(parameters.length ? { parameters } : {}),
        ...(defaultParams.length ? { defaultParams } : {}),
      };
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`${message}${stderr.trim() ? `: ${stderr.trim().slice(-500)}` : ""}`);
  } finally {
    lines.close();
    child.kill("SIGTERM");
    if (codexHome.temporary) await rm(codexHome.home, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function discoverOllamaModels(connection: ProviderConnectionWithSecret) {
  const baseUrl = connection.baseUrl || getProviderDefinition("ollama")?.defaultBaseUrl;
  if (!baseUrl) throw new Error("An Ollama connection requires a base URL.");
  const urls = ollamaBaseUrls(baseUrl);
  let values: unknown[];
  try {
    try {
      const body = await fetchDiscoveryJson([`${urls.native}/api/tags`], "ollama", connection.secret) as { models?: unknown[] };
      if (!Array.isArray(body?.models)) throw new Error("Ollama did not return an installed model list.");
      values = body.models;
    } catch {
      // Some Ollama proxies expose only the OpenAI-compatible API.
      const body = await fetchDiscoveryJson([`${urls.compatible}/models`], "ollama", connection.secret) as { data?: unknown[] };
      if (!Array.isArray(body?.data)) throw new Error("Ollama did not return a model list.");
      values = body.data;
    }
  } catch (error) {
    throw new Error(`Could not list Ollama models at ${urls.native}: ${error instanceof Error ? error.message : String(error)}. Localhost refers to the machine running Metis.`);
  }
  const models = values.map(parseDiscoveredModel).filter((model): model is DiscoveredModel => Boolean(model));
  const discovered = await Promise.all(models.map(async (model) => {
    const details = await fetchJson(
      `${urls.native}/api/show`, authHeaders("ollama", connection.secret), { model: model.id },
    ).catch(() => undefined);
    const { completion, ...metadata } = ollamaModelDetails(details);
    if (completion === false) return null;
    return {
      ...model,
      ...metadata,
      // Compatible-only proxies can advertise explicit capability fields.
      capabilities: details
        ? { ...(model.capabilities || {}), ...metadata.capabilities }
        : { ...metadata.capabilities, ...(model.capabilities || {}) },
      ...(metadata.contextWindow ? { contextWindowDiscovered: true } : {}),
    };
  }));
  return discovered.filter((model) => model !== null);
}

export async function discoverProviderModels(connection: ProviderConnectionWithSecret) {
  const provider = getProviderDefinition(connection.providerKey);
  if (!provider) throw new Error(`Unknown provider: ${connection.providerKey}`);
  if (isClaudeCliConnection(connection)) {
    return discoverClaudeCliModels(connection.ownerId, connection.id);
  }
  // Claude Code OAuth: the account's models come from the CLI, never a fixed list.
  if (connection.providerKey === "claude-code" && connection.authType === "oauth") {
    return discoverClaudeOAuthModels(connection);
  }
  if (connection.providerKey === "ollama") return discoverOllamaModels(connection);
  if (connection.providerKey === "codex" && (connection.authType === "oauth" || connection.authType === "account")) {
    try {
      return await discoverCodexModelsViaAppServer(connection);
    } catch (appServerError) {
      // Keep the existing account endpoint as a compatibility fallback for
      // installations where the local Codex app-server cannot start.
      if (connection.authType !== "oauth") throw appServerError;
      const credentials = readCodexOAuthCredentials(connection.secret || "");
      const response = await fetch(
        codexModelDiscoveryUrl(),
        {
          headers: { Authorization: `Bearer ${credentials.access}`, "ChatGPT-Account-Id": credentials.accountId, Accept: "application/json" },
          signal: AbortSignal.timeout(10_000),
        },
      );
      if (!response.ok) throw appServerError;
      const body = await response.json() as { models?: unknown[] } | unknown[];
      const values = Array.isArray(body) ? body : Array.isArray(body.models) ? body.models : [];
      const discovered = values.map((value) => {
        const parsed = parseDiscoveredModel(value);
        if (!parsed) return null;
        const speed = codexSpeedOptions(value as CodexAppServerModel);
        return {
          ...parsed,
          ...(speed.parameter
            ? { parameters: [...(parsed.parameters || []), speed.parameter] }
            : {}),
          ...(speed.defaultParam
            ? { defaultParams: [...(parsed.defaultParams || []), speed.defaultParam] }
            : {}),
        };
      }).filter(Boolean) as DiscoveredModel[];
      if (!discovered.length) throw appServerError;
      return discovered.map((model) => {
        const catalog = provider.models.find((candidate) => candidate.id === model.id);
        const metadata = resolveModelContextMetadata({
          connection,
          modelId: model.id,
          displayName: model.displayName,
          providerContextWindow: model.contextWindowDiscovered ? model.contextWindow : undefined,
          catalogContextWindow: catalog?.contextWindow,
          allowInference: false,
        });
        return {
          ...catalog,
          ...model,
          ...(metadata.contextWindow ? { contextWindow: metadata.contextWindow, contextWindowSource: metadata.source } : {}),
          ...(metadata.maxOutputTokens ? { maxOutputTokens: metadata.maxOutputTokens } : {}),
        };
      });
    }
  }
  if (connection.providerKey === "google" && connection.authType === "vertex_adc") {
    return provider.models;
  }
  if (!provider.capabilities.modelDiscovery || !connection.baseUrl) {
    return provider.models;
  }
  const urls = modelEndpoints(connection.baseUrl);
  if (!urls.length) return provider.models;
  const body = await fetchDiscoveryJson(urls, connection.providerKey, connection.secret);
  const values = Array.isArray(body)
    ? body
    : (() => {
        if (!body || typeof body !== "object") return [];
        const object = body as Record<string, unknown>;
        if (Array.isArray(object.data)) return object.data;
        if (Array.isArray(object.models)) return object.models;
        if (Array.isArray(object.results)) return object.results;
        return object.models && typeof object.models === "object"
          ? Object.values(object.models)
          : [];
      })();
  const discovered = values.map(parseDiscoveredModel).filter(Boolean) as DiscoveredModel[];
  const merged = new Map(provider.models.map((model) => [model.id, { ...model } as DiscoveredModel]));
  for (const model of discovered) {
    const previous = merged.get(model.id);
    const metadata = resolveModelContextMetadata({
      connection,
      modelId: model.id,
      displayName: model.displayName,
      providerContextWindow: model.contextWindowDiscovered ? model.contextWindow : undefined,
      catalogContextWindow: previous?.contextWindow,
      maxOutputTokens: model.maxOutputTokens,
      allowInference: false,
    });
    merged.set(model.id, {
      ...previous,
      ...model,
      ...(metadata.contextWindow ? { contextWindow: metadata.contextWindow, contextWindowSource: metadata.source } : {}),
      ...(model.maxOutputTokens || metadata.maxOutputTokens
        ? { maxOutputTokens: model.maxOutputTokens || metadata.maxOutputTokens }
        : {}),
      contextWindowDiscovered: Boolean(model.contextWindowDiscovered),
    });
  }
  const chatModels = [...merged.values()].filter((model) => modelSupportsChatTools(model.id, model.displayName));
  if (chatModels.length) return chatModels;
  return provider.models.filter((model) => modelSupportsChatTools(model.id, model.displayName));
}

const MODEL_CACHE_STALE_MS = 60 * 60 * 1000;
const REFRESH_FAILURE_COOLDOWN_MS = 60_000;
const inflightRefreshes = new Map<string, Promise<unknown>>();
const refreshFailureAt = new Map<string, number>();

export function providerModelCacheState(connectionId: string): "empty" | "stale" | "fresh" {
  const models = listProviderModels(connectionId);
  if (!models.length) return "empty";
  let newest = 0;
  for (const model of models) {
    const timestamp = Date.parse(model.discoveredAt);
    if (Number.isFinite(timestamp) && timestamp > newest) newest = timestamp;
  }
  if (!newest || Date.now() - newest > MODEL_CACHE_STALE_MS) return "stale";
  return "fresh";
}

function providerModelCapabilityBaseline(provider: ProviderDefinition): Partial<ProviderCapabilities> {
  const capabilities: Partial<ProviderCapabilities> = { ...provider.capabilities };
  if (provider.key === "ollama") {
    // These depend on the installed model, not the compatible HTTP transport.
    for (const key of ["tools", "vision", "mcp", "reasoning", "fast"] as const) delete capabilities[key];
  }
  return capabilities;
}

// Both explicit refresh and the first picker load may race. Only one CLI read per connection.
const cliRefreshes = new Map<string, Promise<Awaited<ReturnType<typeof readAndSaveModels>>>>();
export async function refreshProviderModels(connection: ProviderConnectionWithSecret) {
  if (!isClaudeCliConnection(connection)) return readAndSaveModels(connection);
  const existing = cliRefreshes.get(connection.id);
  if (existing) return existing;
  const refresh = readAndSaveModels(connection).then(models => {
    // A valid empty list isn't a reason to run the CLI on every picker poll.
    if (!models.length) refreshFailureAt.set(connection.id, Date.now());
    else refreshFailureAt.delete(connection.id);
    return models;
  }).catch(error => {
    // Never serve older choices after this profile can no longer confirm them.
    saveProviderModels(connection.id, [], "claude-cli");
    refreshFailureAt.set(connection.id, Date.now());
    throw error;
  }).finally(() => cliRefreshes.delete(connection.id));
  cliRefreshes.set(connection.id, refresh);
  return refresh;
}

async function readAndSaveModels(connection: ProviderConnectionWithSecret) {
  const models = await discoverProviderModels(connection);
  const provider = getProviderDefinition(connection.providerKey);
  return persistDiscoveredModels(
    connection.id,
    models.map((model) => ({
      ...model,
      capabilities: {
        ...(provider ? providerModelCapabilityBaseline(provider) : {}),
        ...(model.capabilities || {}),
      },
    })),
    isClaudeCliConnection(connection) ? "claude-cli" : undefined,
  );
}

export function scheduleProviderModelRefresh(connection: ProviderConnectionWithSecret) {
  const existing = inflightRefreshes.get(connection.id);
  if (existing) return existing;
  const failedAt = refreshFailureAt.get(connection.id);
  if (failedAt && Date.now() - failedAt < REFRESH_FAILURE_COOLDOWN_MS) {
    return Promise.resolve(listProviderModels(connection.id));
  }
  const promise = refreshProviderModels(connection)
    .then((models) => {
      if (models.length || !isClaudeCliConnection(connection)) refreshFailureAt.delete(connection.id);
      return models;
    })
    .catch(() => {
      refreshFailureAt.set(connection.id, Date.now());
      return listProviderModels(connection.id);
    })
    .finally(() => {
      inflightRefreshes.delete(connection.id);
    });
  inflightRefreshes.set(connection.id, promise);
  return promise;
}

export function persistDiscoveredModels(
  connectionId: string,
  models: Array<{
    id: string;
    displayName: string;
    description?: string;
    contextWindow?: number;
    contextWindowDiscovered?: boolean;
    contextWindowSource?: ProviderModelDefinition["contextWindowSource"];
    maxOutputTokens?: number;
    capabilities?: ProviderModel["capabilities"];
    parameterSource?: ProviderModelDefinition["parameterSource"];
  parameters?: ProviderModelDefinition["parameters"];
    defaultParams?: ProviderModelDefinition["defaultParams"];
    tags?: string[];
  }>,
  listSource?: "claude-cli",
) {
  const previous = listProviderModels(connectionId);
  const previousById = new Map(previous.map((model) => [model.id, model]));
  const persisted = models.map((model) => {
    const stored = previousById.get(model.id);
    const currentSource = model.contextWindowSource;
    const storedSource = stored?.contextWindowSource;
    const currentAuthoritative = currentSource === "provider" || currentSource === "runtime" || currentSource === "registry";
    const storedAuthoritative = storedSource === "provider" || storedSource === "runtime" || storedSource === "stored-provider";
    const contextWindow = currentAuthoritative && model.contextWindow
      ? model.contextWindow
      : storedAuthoritative && stored?.contextWindow
        ? stored.contextWindow
        : model.contextWindow || (storedSource !== "inferred" ? stored?.contextWindow : undefined);
    const contextWindowSource = contextWindow === model.contextWindow && model.contextWindow
      ? currentSource
      : contextWindow === stored?.contextWindow
        ? storedSource || "stored-provider" as const
        : undefined;
    return {
      id: model.id,
      displayName: model.displayName,
      description: model.description,
      capabilities: model.capabilities,
      ...(contextWindow ? { contextWindow } : {}),
      ...(contextWindowSource ? { contextWindowSource } : {}),
      ...(model.maxOutputTokens ? { maxOutputTokens: model.maxOutputTokens } : {}),
      ...(model.parameterSource ? { parameterSource: model.parameterSource } : {}),
      ...(model.parameters ? { parameters: model.parameters } : {}),
      ...(model.defaultParams ? { defaultParams: model.defaultParams } : {}),
      ...(model.tags ? { tags: model.tags } : {}),
    };
  });
  saveProviderModels(connectionId, persisted, listSource);
  return persisted;
}

export function providerAdvertisedOptions(
  model: Pick<ProviderModelDefinition, "parameters" | "defaultParams" | "parameterSource">,
  providerKey?: string,
) {
  // Old Antigravity snapshots inferred effort from a model-name regex.
  if(providerKey==="antigravity" && model.parameterSource!=="provider") return {parameters:[],defaultParams:[]};
  return {
    ...(model.parameterSource ? {parameterSource:model.parameterSource} : {}),
    parameters: model.parameters || [],
    defaultParams: model.defaultParams || [],
  };
}

export function providerModelsForConnection(connection: ProviderConnectionWithSecret) {
  // A pending CLI connection has an ID for its private terminal, not a verified account.
  if (isClaudeCliConnection(connection) && (!connection.lastCheckedAt || connection.lastError)) return [] as ProviderModel[];
  const provider = getProviderDefinition(connection.providerKey);
  if (!provider) return [] as ProviderModel[];
  const discovered = listProviderModels(connection.id);
  if (connection.providerKey === "claude-code" && !discovered.length) return [] as ProviderModel[];
  const sourceModels: ProviderModelDefinition[] = discovered.length
    ? discovered.map((model) => {
    const catalog = provider.models.find((candidate) => candidate.id === model.id);
        const family = getProviderModelDefinition(provider.key, model.id);
        return {
          ...(family || {}),
          ...(catalog || {}),
          id: model.id,
          displayName: model.displayName,
          description: model.description || catalog?.description,
          ...(() => {
            const metadata = resolveModelContextMetadata({
              connection,
              modelId: model.id,
              displayName: model.displayName,
              storedContextWindow: model.contextWindow,
              storedContextWindowSource: model.contextWindowSource,
              catalogContextWindow: catalog?.contextWindow || family?.contextWindow,
              allowInference: false,
            });
            return {
              ...(metadata.contextWindow ? { contextWindow: metadata.contextWindow, contextWindowSource: metadata.source } : {}),
              ...(model.maxOutputTokens || metadata.maxOutputTokens
                ? { maxOutputTokens: model.maxOutputTokens || metadata.maxOutputTokens }
                : {}),
            };
          })(),
          capabilities: {
            ...providerModelCapabilityBaseline(provider),
            ...(family?.capabilities || {}),
            ...(catalog?.capabilities || {}),
            ...(model.capabilities || {}),
          },
          // A discovered model's option contract is authoritative. Do not
          // inherit catalog/family options that its API did not advertise.
          ...providerAdvertisedOptions(model, provider.key),
          ...(model.tags ? { tags: model.tags } : {}),
        };
      })
    : provider.models.map((model) => {
        const metadata = resolveModelContextMetadata({
          connection,
          modelId: model.id,
          displayName: model.displayName,
          catalogContextWindow: model.contextWindow,
        });
        return {
          ...model,
          ...(metadata.contextWindow ? { contextWindow: metadata.contextWindow, contextWindowSource: metadata.source } : {}),
          ...(model.maxOutputTokens || metadata.maxOutputTokens
            ? { maxOutputTokens: model.maxOutputTokens || metadata.maxOutputTokens }
            : {}),
        };
      });
  return sourceModels.map((model) => ({
    ...model,
    parameters: [...(model.parameters || []).filter(parameter => !provider.configParameters?.some(config => config.id === parameter.id)), ...(provider.configParameters || [])],
    capabilities: {
      ...(provider.key === "ollama"
        ? providerModelCapabilityBaseline(provider)
        : getVerifiedProviderCapabilities(provider.key, model.id)?.verified ?? provider.capabilities),
      ...(model.capabilities || {}),
    },
    key: modelKey(provider.key, model.id, connection.id),
    providerKey: provider.key,
    providerName: provider.name,
    connectionId: connection.id,
    connectionLabel: connection.label,
    source: discovered.length ? "discovered" as const : "catalog" as const,
  }));
}

export async function testProviderConnection(connection: ProviderConnectionWithSecret) {
  const provider = getProviderDefinition(connection.providerKey);
  if (!provider) throw new Error(`Unknown provider: ${connection.providerKey}`);
  if (connection.providerKey === "cursor") {
    if (!connection.secret?.trim()) throw new Error("Cursor requires an API key.");
    const { Cursor } = await loadManagedProviderSdk("cursor-sdk", () => import("@cursor/sdk"));
    const models = await Cursor.models.list({ apiKey: connection.secret.trim() });
    if (!models.length) throw new Error("Cursor returned no models for this connection.");
    return { ok: true, detail: `${models.length} models available.` };
  }
  if (connection.authType === "oauth") {
    if (connection.providerKey === "codex") {
      if (!connection.secret) throw new Error("OAuth connection is not completed.");
      readCodexOAuthCredentials(connection.secret, { allowExpired: true });
    } else if (!connection.secret) {
      throw new Error("OAuth connection is not completed.");
    }
    return { ok: true, detail: `${provider.name} OAuth credentials are configured.` };
  }
  if (connection.providerKey === "google" && connection.authType === "vertex_adc") {
    if (typeof connection.config.project !== "string" || !connection.config.project.trim()) {
      throw new Error("Vertex/ADC connections require a GCP project.");
    }
    return { ok: true, detail: "Google Vertex/ADC configuration is ready." };
  }
  if (provider.kind === "codex-agent") {
    if (connection.authType === "account") {
      if (!connection.secret) throw new Error("Codex account authentication requires auth.json content.");
      JSON.parse(connection.secret);
    }
    if (connection.authType === "api_key" && !connection.secret) {
      throw new Error("Codex API-key authentication requires a key.");
    }
    return { ok: true, detail: "Official Codex credentials are configured." };
  }
  if (isClaudeCliConnection(connection)) {
    // Discovery first verifies this profile's subscription. On reauthentication,
    // refresh immediately instead of offering the previous subscription's list.
    const models = await refreshProviderModels(connection);
    return { ok: true, detail: `Claude sign-in verified. The CLI reported ${models.length} model choices.` };
  }
  if (provider.kind === "antigravity-agent") {
    if (!connection.secret && connection.authType !== "vertex_adc") {
      throw new Error("Antigravity connection credentials are not configured.");
    }
    if (connection.authType === "api_key" && !connection.secret) {
      throw new Error("Antigravity SDK API-key authentication requires a Gemini key.");
    }
    if (connection.authType === "vertex_adc" && !connection.config.project) {
      throw new Error("Vertex/ADC connections require a GCP project in connection settings.");
    }
    return { ok: true, detail: "Supported Antigravity SDK credentials are configured." };
  }
  const models = await refreshProviderModels(connection);
  return {
    ok: true,
    detail: `${models.length} model${models.length === 1 ? "" : "s"} available.`,
  };
}

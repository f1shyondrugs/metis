import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { config } from "@/server/runtime/config";
import { getDatabase } from "@/server/db/sqlite";
import { getProviderConnectionSecret, listProviderConnections } from "@/server/providers/provider-connections";
import type { UsageProvider, UsageSnapshot, UsageWindow } from "@/shared/domain/account/usage-display";
import { isClaudeQuotaConnection, readClaudePlanUsage } from "./claude-code/plan-usage";
import { fetchCodexUsage } from "./codex/plan-usage";
import { fetchZaiUsage } from "./zai/plan-usage";
import { fetchAntigravityUsage } from "./antigravity/plan-usage";
import { fetchCursorUsage } from "./cursor/plan-usage";

export type { UsageProvider, UsageSnapshot, UsageWindow };
export { codexWindowLabel, normalizeCodexWindow, readCodexUsageOAuthCredentials } from "./codex/plan-usage";
export { antigravityCredentialNeedsRefresh } from "./antigravity/plan-usage";


/**
 * Central plan-usage module.
 *
 * All subscription/quota lookups for providers with usage limits live here —
 * one module, one cache, one API shape. Nothing else in Metis queries
 * usage endpoints directly.
 *
 * Sources:
 *  - Cursor: GET cursor.com/api/usage-summary (session or API key) plus local Cursor app session
 *  - Claude Code: structured quota from the signed-in, prepared native profile
 *  - Codex (ChatGPT plan): `codex app-server --stdio` JSON-RPC `account/rateLimits/read`
 *  - z.ai Coding Plan: GET https://api.z.ai/api/monitor/usage/quota/limit (raw key, no Bearer)
 *  - Antigravity: POST cloudcode-pa.googleapis.com v1internal:fetchAvailableModels (quotaInfo per model)
 *  - Local gateway 5h stats: read-only SQLite on the AiApi-Wrapper gateway.db
 */

const CACHE_TTL_MS = 60_000;
const PERSISTED_CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60_000;
const cache = new Map<string, UsageSnapshot>();
const inflight = new Map<string, Promise<UsageSnapshot>>();
const PERSISTED_USAGE_DIR = path.join(config.dataDir, "plan-usage-cache");

function usageCacheFile(ownerId?: string) {
  const key = createHash("sha256").update(ownerId || "global").digest("hex").slice(0, 32);
  return path.join(PERSISTED_USAGE_DIR, `${key}.json`);
}

function isUsageSnapshot(value: unknown): value is UsageSnapshot {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<UsageSnapshot>;
  return Array.isArray(candidate.providers) && typeof candidate.fetchedAt === "string";
}

function loadPersistedUsage(ownerId?: string): UsageSnapshot | null {
  try {
    const parsed = JSON.parse(readFileSync(usageCacheFile(ownerId), "utf8")) as unknown;
    if (!isUsageSnapshot(parsed)) return null;
    const age = Date.now() - Date.parse(parsed.fetchedAt);
    if (!Number.isFinite(age) || age < 0 || age > PERSISTED_CACHE_MAX_AGE_MS) return null;
    return {
      ...parsed,
      providers: parsed.providers.map((provider) => ({
        ...provider,
        status: provider.status === "live" ? "stale" as const : provider.status,
      })),
    };
  } catch {
    return null;
  }
}

function persistUsage(ownerId: string | undefined, snapshot: UsageSnapshot) {
  try {
    mkdirSync(PERSISTED_USAGE_DIR, { recursive: true });
    const target = usageCacheFile(ownerId);
    const temporary = `${target}.${process.pid}.tmp`;
    writeFileSync(temporary, JSON.stringify(snapshot), { mode: 0o600 });
    renameSync(temporary, target);
  } catch {
    // Quota persistence is only a render cache. Never fail a request because of it.
  }
}

const GATEWAY_DB = process.env.GATEWAY_DB_PATH || `${homedir()}/AiApi-Wrapper/data/gateway.db`;

/* ---------------- Local gateway 5h stats ---------------- */

function fetchGateway5h(): UsageProvider[] {
  // Read-only access to the AiApi-Wrapper request log.
  // NOTE: created_at strings are ISO-8601 with "T" separators; the cutoff must
  // use the same format or string comparison overcounts.
  try {
    const db = new DatabaseSync(`file:${GATEWAY_DB}?mode=ro`, { open: true });
    const cutoff = new Date(Date.now() - 5 * 60 * 60 * 1000)
      .toISOString()
      .replace(/\.\d{3}Z$/, "");
    const rows = db.prepare(
      `SELECT provider, model_alias, real_model, COUNT(*) as requests,
              SUM(COALESCE(input_tokens,0) + COALESCE(output_tokens,0)) as tokens,
              SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END) as errors
       FROM requests WHERE created_at >= ?
       GROUP BY provider, model_alias, real_model
       ORDER BY requests DESC`,
    ).all(cutoff) as Array<{
      provider: string;
      model_alias: string;
      real_model: string;
      requests: number;
      tokens: number;
      errors: number;
    }>;
    db.close?.();
    return rows.map((row) => ({
      key: `gateway:${row.provider}:${row.model_alias}`,
      name: `Gateway · ${row.provider} · ${row.model_alias}`,
      status: "live" as const,
      source: "local" as const,
      windows: [],
      extra: {
        model: row.real_model || row.model_alias,
        requests5h: row.requests,
        tokens5h: row.tokens,
        errors5h: row.errors,
        telemetry: "local",
      },
    }));
  } catch {
    return [];
  }
}

function fetchMetisTelemetry5h(): UsageProvider[] {
  // Cursor and other SDK providers do not expose a portable usage/quota API.
  // Their completed runs are still represented by Metis' local model_signals
  // table. This is local telemetry, never presented as official provider quota.
  try {
    const db = getDatabase();
    const cutoff = new Date(Date.now() - 5 * 60 * 60 * 1000).toISOString();
    const rows = db.prepare(
      `SELECT model_id, COUNT(*) AS requests,
              SUM(COALESCE(input_tokens, 0) + COALESCE(output_tokens, 0)) AS tokens,
              SUM(CASE WHEN success = 0 THEN 1 ELSE 0 END) AS errors
       FROM model_signals
       WHERE created_at >= ?
       GROUP BY model_id
       ORDER BY requests DESC`,
    ).all(cutoff) as Array<{
      model_id: string;
      requests: number;
      tokens: number;
      errors: number;
    }>;
    return rows.map((row) => ({
      key: `local:${row.model_id}`,
      name: `Local · ${row.model_id}`,
      status: "live" as const,
      source: "local" as const,
      windows: [],
      extra: {
        model: row.model_id,
        requests5h: row.requests,
        tokens5h: row.tokens,
        errors5h: row.errors,
        telemetry: "local",
      },
    }));
  } catch {
    // model_signals is created lazily; absence is a normal first-run state.
    return [];
  }
}

/* ---------------- Aggregate + cache ---------------- */

export function preserveUsageOnTransientFailure(
  previous: UsageProvider | undefined,
  next: UsageProvider,
): UsageProvider {
  if (next.status !== "error" || !previous || !windowsWithUsableQuota(previous.windows)) return next;
  return {
    ...previous,
    status: "stale",
    error: next.error || "Live quota refresh failed; showing the last known value.",
    ...(next.quotaNote ? { quotaNote: next.quotaNote + " Showing the last known balance." } : {}),
  };
}

function windowsWithUsableQuota(windows: UsageWindow[]) {
  return windows.some((window) => typeof window.usedPercent === "number" && Number.isFinite(window.usedPercent));
}

function mergeWithPrevious(previous: UsageSnapshot | undefined, next: UsageSnapshot): UsageSnapshot {
  if (!previous) return next;
  const keyOf = (provider: UsageProvider) => provider.key === "claude-code"
    ? JSON.stringify([provider.key, provider.connectionId]) : provider.key;
  const oldByKey = new Map(previous.providers.map((provider) => [keyOf(provider), provider]));
  return {
    ...next,
    providers: next.providers.map((provider) => preserveUsageOnTransientFailure(oldByKey.get(keyOf(provider)), provider)),
  };
}

async function fetchClaudeUsage(ownerId: string): Promise<UsageProvider[]> {
  // CLI sign-in and OAuth connections both report quota through Claude Code.
  const connections = listProviderConnections(ownerId, false).filter(isClaudeQuotaConnection)
    .map(connection => connection.authType === "oauth"
      ? getProviderConnectionSecret(connection.id, ownerId) ?? connection : connection);
  const rows: UsageProvider[] = [];
  let next = 0;
  // Bound the number of isolated CLI probes even for accounts with many profiles.
  await Promise.all(Array.from({ length: Math.min(connections.length, 3) }, async () => {
    for (let index = next++; index < connections.length; index = next++) {
      rows[index] = await readClaudePlanUsage(connections[index], ownerId);
    }
  }));
  return rows;
}

async function collect(ownerId?: string): Promise<UsageSnapshot> {
  const sources = [
    { key: "cursor", name: "Cursor", load: fetchCursorUsage },
    { key: "codex", name: "Codex (ChatGPT plan)", load: fetchCodexUsage },
    { key: "zai", name: "z.ai Coding Plan", load: fetchZaiUsage },
    { key: "antigravity", name: "Antigravity", load: fetchAntigravityUsage },
  ] as const;
  const [results, claude] = await Promise.all([
    Promise.allSettled(sources.map(({ load }) => load(ownerId))),
    ownerId ? fetchClaudeUsage(ownerId).catch(() => []) : Promise.resolve([]),
  ]);
  const providers: UsageProvider[] = [];
  results.forEach((result, index) => {
    if (result.status === "fulfilled") {
      providers.push(result.value);
      return;
    }
    const error = result.reason instanceof Error ? result.reason.message : String(result.reason || "provider lookup failed");
    providers.push({
      key: sources[index].key,
      name: sources[index].name,
      status: "error",
      windows: [],
      error,
    });
  });
  providers.push(...claude);
  providers.push(...fetchGateway5h());
  providers.push(...fetchMetisTelemetry5h());
  return { providers, fetchedAt: new Date().toISOString() };
}

function refreshPlanUsage(key: string, ownerId?: string) {
  const existing = inflight.get(key);
  if (existing) return existing;
  const request = collect(ownerId)
    .then((snapshot) => {
      const merged = mergeWithPrevious(cache.get(key), snapshot);
      cache.set(key, merged);
      persistUsage(ownerId, merged);
      return merged;
    })
    .finally(() => {
      inflight.delete(key);
    });
  inflight.set(key, request);
  return request;
}

export async function getPlanUsage(force = false, ownerId?: string): Promise<UsageSnapshot> {
  const key = ownerId || "global";
  let cached = cache.get(key);
  if (!cached && !force) {
    cached = loadPersistedUsage(ownerId) || undefined;
    if (cached) cache.set(key, cached);
  }
  const age = cached ? Date.now() - Date.parse(cached.fetchedAt) : Number.POSITIVE_INFINITY;

  if (!force && cached && age < CACHE_TTL_MS) return cached;

  // Any last-known value is renderable immediately, even after a process
  // restart/deploy. Refresh in the background instead of making the composer
  // wait on several unrelated provider dashboards. This performs zero model
  // generations and therefore consumes no LLM tokens.
  if (!force && cached) {
    void refreshPlanUsage(key, ownerId);
    return { ...cached, refreshing: true };
  }

  // First-ever load has no value to restore. Return a deterministic placeholder
  // immediately and let the client follow the refreshing flag until the shared
  // server refresh completes.
  if (!force) {
    void refreshPlanUsage(key, ownerId);
    return { providers: [], fetchedAt: new Date().toISOString(), refreshing: true };
  }

  return refreshPlanUsage(key, ownerId);
}

import { getDatabase, transaction } from "@/server/db/sqlite";
import { providerIdleTimeouts } from "@/server/providers/stream-guard";
import { WORKER_MEMORY_DEFAULT_FREE_FLOOR_MB, WORKER_MEMORY_MIN_FREE_FLOOR_MB } from "@/server/runtime/worker-memory";
import {
  advancedOptions, validAdvancedOverrides, type AdvancedOptionState, type AdvancedOverrides, type AdvancedSettingsSnapshot,
} from "@/shared/contracts/server-advanced-options";

const key = "host_advanced_options_v1";
type Stored = { revision: number; overrides: AdvancedOverrides };
type Env = Record<string, string | undefined>;
const featureKeys = {
  plans: "FEATURE_PLANS", notes: "FEATURE_NOTES", recovery: "FEATURE_RECOVERY",
  askUserTimeout: "FEATURE_ASK_USER_TIMEOUT", voiceInput: "FEATURE_VOICE_INPUT", browser: "FEATURE_BROWSER",
} as const;
type Feature = keyof typeof featureKeys;
const browserKeys = {
  browserContexts: ["METIS_BROWSER_MAX_CONTEXTS", 3],
  browserTabs: ["METIS_BROWSER_MAX_TABS", 6],
  browserStarts: ["METIS_BROWSER_MAX_STARTS", 1],
  pdfConcurrent: ["METIS_PDF_MAX_CONCURRENT", 1],
} as const;
type BrowserLimit = keyof typeof browserKeys;

export function getAdvancedOptions(): Stored {
  const row = getDatabase().prepare("SELECT value FROM meta WHERE key = ?").get(key) as { value: string } | undefined;
  if (!row) return { revision: 0, overrides: {} };
  const parsed = JSON.parse(row.value) as Stored;
  if (!Number.isSafeInteger(parsed?.revision) || parsed.revision <= 0 || !validAdvancedOverrides(parsed.overrides)) {
    throw new Error("Invalid stored advanced server options.");
  }
  return parsed;
}

export function saveAdvancedOptions(revision: number, overrides: AdvancedOverrides): Stored | null {
  if (!Number.isSafeInteger(revision) || revision < 0 || !validAdvancedOverrides(overrides)) {
    throw new Error("Invalid advanced server options.");
  }
  return transaction(() => {
    const current = getAdvancedOptions();
    if (revision !== current.revision) return null;
    if (Object.keys(current.overrides).length === Object.keys(overrides).length &&
        Object.entries(overrides).every(([name, value]) => current.overrides[name as keyof AdvancedOverrides] === value)) return current;
    if (current.revision === Number.MAX_SAFE_INTEGER) throw new Error("Advanced settings revision exhausted.");
    const next = { revision: current.revision + 1, overrides };
    getDatabase().prepare("INSERT INTO meta(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
      .run(key, JSON.stringify(next));
    return next;
  });
}

export type AdvancedOptionChange = { name: string; from: number | boolean | null; to: number | boolean | null };

/** Names and values of server variables that differ between two override sets (null = automatic). Values are numbers/booleans only. */
export function advancedOptionChanges(previous: AdvancedOverrides, next: AdvancedOverrides): AdvancedOptionChange[] {
  const names = [...new Set([...Object.keys(previous), ...Object.keys(next)])].sort();
  return names.flatMap((name) => {
    const from = (previous as Record<string, number | boolean | undefined>)[name] ?? null;
    const to = (next as Record<string, number | boolean | undefined>)[name] ?? null;
    return from === to ? [] : [{ name, from, to }];
  });
}

function value<S extends number | boolean | null>(override: S | undefined, inherited: S, explicit = false) {
  return {
    effective: override ?? inherited,
    source: override === undefined ? explicit ? "environment" as const : "default" as const : "override" as const,
  };
}

export function browserAdvancedLimits(overrides = getAdvancedOptions().overrides, env = process.env) {
  const resolve = (field: BrowserLimit) => {
    const [name, fallback] = browserKeys[field];
    const raw = Number(env[name]);
    const { min, max } = advancedOptions[field];
    const valid = Number.isInteger(raw) && raw >= min && raw <= max;
    return value(overrides[field] as number | undefined, valid ? raw : fallback, valid);
  };
  return {
    browserContexts: resolve("browserContexts"), browserTabs: resolve("browserTabs"),
    browserStarts: resolve("browserStarts"), pdfConcurrent: resolve("pdfConcurrent"),
  };
}

export function workerAdvancedOptions(overrides = getAdvancedOptions().overrides, env = process.env) {
  const poll = Number(env.AI_CHAT_WORKER_POLL_MS);
  const memory = Number(env.AI_CHAT_WORKER_MEMORY_PER_JOB_MB);
  const freeFloor = Number(env.AI_CHAT_WORKER_MEMORY_FREE_FLOOR_MB);
  const durationMs = Number(env.AI_CHAT_WORKER_MAX_JOB_MS);
  const retries = Number(env.AI_CHAT_WORKER_CRASH_RETRIES || 2);
  const validPoll = Number.isFinite(poll) && poll > 0;
  const validMemory = Number.isFinite(memory) && memory > 0;
  const validFreeFloor = Number.isFinite(freeFloor) && freeFloor > 0;
  const validDuration = Number.isFinite(durationMs) && durationMs > 0;
  return {
    workerPollMs: value(overrides.workerPollMs as number | undefined, validPoll ? poll : 500, validPoll),
    workerMemoryMb: value(overrides.workerMemoryMb as number | undefined, validMemory ? Math.max(64, memory) : null, validMemory),
    workerMemoryFreeFloorMb: value(overrides.workerMemoryFreeFloorMb as number | undefined,
      validFreeFloor ? Math.max(WORKER_MEMORY_MIN_FREE_FLOOR_MB, freeFloor) : WORKER_MEMORY_DEFAULT_FREE_FLOOR_MB, validFreeFloor),
    workerMaxJobSeconds: value(overrides.workerMaxJobSeconds as number | undefined,
      validDuration ? Math.max(60_000, durationMs) / 1000 : 0, validDuration || env.AI_CHAT_WORKER_MAX_JOB_MS?.trim() === "0"),
    workerCrashRetries: value(overrides.workerCrashRetries as number | undefined,
      Number.isFinite(retries) ? Math.max(0, Math.min(5, Math.floor(retries))) : 2,
      Boolean(env.AI_CHAT_WORKER_CRASH_RETRIES?.trim()) && Number.isFinite(retries)),
  };
}

export function providerAdvancedEnvironment(overrides = getAdvancedOptions().overrides, env: Env = process.env): Env {
  return {
    AI_CHAT_PROVIDER_IDLE_MS: overrides.providerIdleSeconds === undefined
      ? env.AI_CHAT_PROVIDER_IDLE_MS : String(Number(overrides.providerIdleSeconds) * 1000),
    AI_CHAT_PROVIDER_BUFFERED_IDLE_MS: overrides.providerBufferedSeconds === undefined
      ? env.AI_CHAT_PROVIDER_BUFFERED_IDLE_MS : String(Number(overrides.providerBufferedSeconds) * 1000),
    AI_CHAT_PROVIDER_TOOL_IDLE_MS: overrides.providerToolSeconds === undefined
      ? env.AI_CHAT_PROVIDER_TOOL_IDLE_MS : String(Number(overrides.providerToolSeconds) * 1000),
  };
}

export function advancedFeatureDefault(field: Feature, overrides: AdvancedOverrides, env = process.env) {
  const raw = env[featureKeys[field]]?.trim().toLowerCase();
  return value(overrides[field] as boolean | undefined, raw ? ["1", "true", "yes", "on"].includes(raw) : true, Boolean(raw));
}

export function advancedSettingsSnapshot(stored = getAdvancedOptions(), env = process.env): AdvancedSettingsSnapshot {
  const { overrides } = stored;
  const providerEnv = providerAdvancedEnvironment(overrides, env);
  const streaming = providerIdleTimeouts("continuous", providerEnv);
  const buffered = providerIdleTimeouts("buffered", providerEnv);
  const isPositive = (input: string | undefined) => !!input?.trim() && Number.isFinite(Number(input)) && Number(input) > 0;
  const inheritedBuffered = providerEnv.AI_CHAT_PROVIDER_BUFFERED_IDLE_MS === undefined;
  const configuredTool = isPositive(providerEnv.AI_CHAT_PROVIDER_TOOL_IDLE_MS)
    ? Math.max(60, Number(providerEnv.AI_CHAT_PROVIDER_TOOL_IDLE_MS) / 1000) : 1800;
  // A buffer inherited from an override on streaming is also an admin value.
  const bufferSource: AdvancedOptionState["source"] =
    overrides.providerBufferedSeconds !== undefined || (inheritedBuffered && overrides.providerIdleSeconds !== undefined)
    ? "override" : isPositive(providerEnv.AI_CHAT_PROVIDER_BUFFERED_IDLE_MS ?? providerEnv.AI_CHAT_PROVIDER_IDLE_MS)
      ? "environment" : "default";
  return { ...stored, settings: {
    ...browserAdvancedLimits(overrides, env), ...workerAdvancedOptions(overrides, env),
    providerIdleSeconds: value(overrides.providerIdleSeconds as number | undefined, streaming.providerIdleMs / 1000, isPositive(env.AI_CHAT_PROVIDER_IDLE_MS)),
    providerBufferedSeconds: { effective: buffered.providerIdleMs / 1000, source: bufferSource },
    providerToolSeconds: value(overrides.providerToolSeconds as number | undefined, configuredTool, isPositive(env.AI_CHAT_PROVIDER_TOOL_IDLE_MS)),
    plans: advancedFeatureDefault("plans", overrides, env), notes: advancedFeatureDefault("notes", overrides, env),
    recovery: advancedFeatureDefault("recovery", overrides, env), askUserTimeout: advancedFeatureDefault("askUserTimeout", overrides, env),
    voiceInput: advancedFeatureDefault("voiceInput", overrides, env), browser: advancedFeatureDefault("browser", overrides, env),
  } };
}

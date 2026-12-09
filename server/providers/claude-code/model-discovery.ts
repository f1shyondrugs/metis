import type { ChildProcessWithoutNullStreams } from "node:child_process";
import type { ProviderModelDefinition } from "@/shared/model-picker/types";
import { nativeRuntimeScope, spawnNative, withNativeRuntime } from "../native-sandbox";
import { assertClaudeCliSubscription, selectedClaudeCliProfile } from "./cli-login";
import { preparedClaudeSelected, spawnPreparedClaude } from "./prepared-runtime";

const failure = () => new Error("Claude CLI model metadata is unavailable for this connection.");
const limit = 1 << 20;
const initialize = '{"type":"control_request","request_id":"metadata","request":{"subtype":"initialize"}}\n';

const validModelId = (id: unknown): id is string => typeof id === "string" && id.length <= 192 &&
  /^[A-Za-z0-9][A-Za-z0-9.:_-]*(?:\[1m\])?$/.test(id);

// Wire values supported by the official SDK; the CLI must still advertise
// each value for this exact connection and model before it can be selected.
const effortLevels = ["low", "medium", "high", "xhigh", "max"] as const;
type ClaudeEffort = typeof effortLevels[number];
const isClaudeEffort = (value: unknown): value is ClaudeEffort =>
  effortLevels.includes(value as ClaudeEffort);

export function claudeModelEffort(model: ProviderModelDefinition | undefined, requested: unknown) {
  return model?.parameterSource === "provider" && isClaudeEffort(requested) &&
    model.parameters?.some(param => param.id === "effort" && param.values.some(option => option.value === requested))
    ? requested : undefined;
}

export function claudeModelSupportsFast(model: ProviderModelDefinition | undefined) {
  return model?.parameterSource === "provider" && model.capabilities?.fast === true &&
    model.parameters?.some(option => option.id === "speed" && option.values.some(value => value.value === "fast")) === true;
}

function modelRows(rows: unknown, prepared: boolean): ProviderModelDefinition[] {
  if (!Array.isArray(rows) || rows.length > 500) throw failure();
  const ids = new Set<string>();
  return rows.map(row => {
    const id = row?.value, displayName = row?.displayName;
    if (!validModelId(id) || (row.resolvedModel !== undefined && !validModelId(row.resolvedModel)) ||
        (row.description !== undefined && (typeof row.description !== "string" || row.description.length > 2048)) ||
        ids.has(id) || typeof displayName !== "string" || !displayName.trim() ||
        displayName.length > 256 || /[\x00-\x1f\x7f]/.test(displayName)) throw failure();
    ids.add(id);
    const label = row.resolvedModel && row.resolvedModel !== displayName ? displayName + " · " + row.resolvedModel : displayName;
    const levels = row.supportsEffort !== false && Array.isArray(row.supportedEffortLevels) && row.supportedEffortLevels.length <= 16
      ? [...new Set<ClaudeEffort>(row.supportedEffortLevels.filter(isClaudeEffort))] : [];
    const fast = prepared && row.metisFastModeEligible === true;
    const parameters = [
      ...(levels.length ? [{ id: "effort", displayName: "Thinking", values: levels.map(value => ({ value })) }] : []),
      ...(fast ? [{ id: "speed", displayName: "Speed", values: [
        { value: "standard", displayName: "Standard" },
        { value: "fast", displayName: "Fast · uses usage credits" },
      ] }] : []),
    ];
    return {
      id, displayName: label,
      ...(row.description !== undefined ? { description: row.description } : {}),
      ...(parameters.length ? {
        capabilities: { ...(levels.length ? { reasoning: true } : {}), ...(fast ? { fast: true } : {}) },
        parameterSource: "provider",
        parameters,
        ...(fast ? { defaultParams: [{ id: "speed", value: "standard" }] } : {}),
      } : {}),
    };
  });
}

/** Validated rows from the SDK's `supportedModels()` (OAuth connections). */
export function claudeModelRowsFromCli(rows: unknown): ProviderModelDefinition[] {
  return modelRows(rows, false);
}

/**
 * Validated rows from the CLI initialize response of a prompt-free OAuth probe
 * started with `fastMode`. Fast is offered only for models that support it AND
 * when this authenticated CLI affirmatively reports Fast Mode as on — the same
 * rule the prepared CLI helper applies.
 */
export function claudeModelRowsFromInitialize(init: unknown): ProviderModelDefinition[] {
  const metadata = init && typeof init === "object" ? init as Record<string, unknown> : {};
  const rows = metadata.models;
  if (!Array.isArray(rows)) throw failure();
  const eligible = metadata.fast_mode_state === "on" && metadata.fast_mode_disabled_reason === undefined;
  return modelRows(rows.map(row => {
    if (!row || typeof row !== "object") return row;
    const { metisFastModeEligible: _ignored, ...rest } = row as Record<string, unknown>;
    return eligible && rest.supportsFastMode === true ? { ...rest, metisFastModeEligible: true } : rest;
  }), true);
}

type ClaudeMetadataChild = Pick<ChildProcessWithoutNullStreams, "stdout" | "stdin" | "stderr" | "kill" | "once">;

export function readClaudeMetadataOutput(child: ClaudeMetadataChild, input?: string): Promise<string> {
  const unavailable = () => new Error("Claude CLI metadata is unavailable for this connection.");
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = [];
    let size = 0;
    const stop = () => { clearTimeout(timer); child.kill("SIGKILL"); reject(unavailable()); };
    const timer = setTimeout(stop, 20_000);
    child.once("error", stop);
    child.stdin.on("error", stop);
    child.stdout.on("error", stop);
    child.stderr.on("error", stop).resume();
    child.stdout.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) stop(); else parts.push(chunk);
    });
    child.once("close", code => {
      clearTimeout(timer);
      if (code !== 0 || size > limit) reject(unavailable());
      else resolve(Buffer.concat(parts).toString("utf8").trim());
    });
    child.stdin.end(input);
  });
}

// Prepared helpers project the initialize response before crossing the socket.
// Legacy children speak the official SDK stream-json control protocol directly.
export async function readClaudeModelMetadata(child: ClaudeMetadataChild, prepared: boolean): Promise<ProviderModelDefinition[]> {
  try {
    const data = await readClaudeMetadataOutput(child, prepared ? undefined : initialize);
    if (prepared) return modelRows(JSON.parse(data), true);
    const replies = data.split("\n").map(line => JSON.parse(line)).filter(frame =>
      frame?.type === "control_response" && frame.response?.request_id === "metadata");
    if (replies.length !== 1 || replies[0].response.subtype !== "success") throw failure();
    return modelRows(replies[0].response.response.models, false);
  } catch { throw failure(); }
}

export async function discoverClaudeCliModels(ownerId: string, connectionId: string): Promise<ProviderModelDefinition[]> {
  if (nativeRuntimeScope() && nativeRuntimeScope()?.owner !== ownerId) throw failure();
  const discover = async () => {
    const profile = selectedClaudeCliProfile(ownerId, connectionId);
    await assertClaudeCliSubscription(profile);
    const child = profile.prepared ? spawnPreparedClaude("models", ownerId, connectionId)
      : spawnNative(profile.executable, ["--safe-mode", "--setting-sources", "", "--tools", "",
        "--strict-mcp-config", "--no-session-persistence", "--print", "--verbose",
        "--input-format", "stream-json", "--output-format", "stream-json"], { env: profile.env }, [profile.profile]);
    return readClaudeModelMetadata(child, profile.prepared);
  };
  return preparedClaudeSelected() ? discover() : withNativeRuntime(ownerId, undefined, discover);
}

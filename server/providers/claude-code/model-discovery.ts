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

function modelRows(rows: unknown): ProviderModelDefinition[] {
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
    return { id, displayName: label, ...(row.description !== undefined ? { description: row.description } : {}) };
  });
}

// Prepared helpers project the initialize response before crossing the socket.
// Legacy children speak the official SDK stream-json control protocol directly.
export function readClaudeModelMetadata(child: Pick<ChildProcessWithoutNullStreams,
  "stdout" | "stdin" | "stderr" | "kill" | "once">, prepared: boolean): Promise<ProviderModelDefinition[]> {
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = [];
    let size = 0;
    const stop = () => { clearTimeout(timer); child.kill("SIGKILL"); reject(failure()); };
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
      try {
        if (code !== 0 || size > limit) throw failure();
        const data = Buffer.concat(parts).toString("utf8").trim();
        if (prepared) return resolve(modelRows(JSON.parse(data)));
        const replies = data.split("\n").map(line => JSON.parse(line)).filter(frame =>
          frame?.type === "control_response" && frame.response?.request_id === "metadata");
        if (replies.length !== 1 || replies[0].response.subtype !== "success") throw failure();
        resolve(modelRows(replies[0].response.response.models));
      } catch { reject(failure()); }
    });
    child.stdin.end(prepared ? undefined : initialize);
  });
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

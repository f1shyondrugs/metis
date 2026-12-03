import { existsSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { config } from "@/server/runtime/config";
import { isProviderPaused } from "./provider-availability";

export const managedCliPackages = {
  codex: { providerKey: "codex", packageName: "@openai/codex", binary: "codex", name: "Codex CLI" },
  grok: { providerKey: "grok-build", packageName: "@xai-official/grok", binary: "grok", name: "Grok CLI" },
  opencode: { providerKey: "opencode", packageName: "opencode-ai", binary: "opencode", name: "OpenCode CLI" },
} as const;
export const managedSdkPackages = {
  "codex-sdk": { providerKey: "codex", packageName: "@openai/codex-sdk", name: "Codex SDK", exports: ["Codex"] },
  claude: { providerKey: "claude-code", packageName: "@anthropic-ai/claude-agent-sdk", name: "Claude Agent SDK / CLI", exports: ["query"] },
  "cursor-sdk": { providerKey: "cursor", packageName: "@cursor/sdk", name: "Cursor SDK", exports: ["Agent", "Cursor", "JsonlLocalAgentStore"] },
} as const;
export const managedRuntimePackages = { ...managedCliPackages, ...managedSdkPackages };
export type ManagedCliId = keyof typeof managedCliPackages;
export type ManagedSdkId = keyof typeof managedSdkPackages;
export type ManagedRuntimeId = keyof typeof managedRuntimePackages;
export const runtimeVersionPattern = /^\d{1,8}\.\d{1,8}\.\d{1,8}(?:-[a-zA-Z0-9.-]{1,60})?$/;

export function isManagedRuntimeId(value: unknown): value is ManagedRuntimeId {
  return typeof value === "string" && Object.hasOwn(managedRuntimePackages, value);
}

export function isManagedRuntimeAvailable(value: unknown): value is ManagedRuntimeId {
  return isManagedRuntimeId(value) && !isProviderPaused(managedRuntimePackages[value].providerKey);
}

export function managedCliRoot(id: ManagedRuntimeId) {
  return path.join(config.dataDir, "agent-runtimes", id);
}

export function managedCliManifest(id: ManagedRuntimeId) {
  return path.join(managedCliRoot(id), "active.json");
}

function packageDir(root: string, id: ManagedRuntimeId) {
  return path.join(root, "node_modules", ...managedRuntimePackages[id].packageName.split("/"));
}

function packageManifest(root: string, id: ManagedRuntimeId) {
  return JSON.parse(readFileSync(path.join(packageDir(root, id), "package.json"), "utf8")) as {
    version?: unknown; exports?: unknown; main?: unknown;
  };
}

export function bundledRuntimeVersion(id: ManagedRuntimeId): string | null {
  try {
    const { version } = packageManifest(config.root, id);
    return typeof version === "string" && runtimeVersionPattern.test(version) ? version : null;
  } catch {
    return null;
  }
}

function inside(root: string, candidate: string) {
  const relative = path.relative(root, candidate);
  return relative !== "" && !relative.startsWith(".." + path.sep) && relative !== ".." && !path.isAbsolute(relative);
}

// Only the root entry of reviewed ESM SDK packages is resolved. No user-supplied export names.
function importEntry(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const entry = value as Record<string, unknown>;
  return importEntry(entry["."] ?? entry.node ?? entry.import ?? entry.default);
}

export function checkedRuntimeArtifact(id: ManagedRuntimeId, root: string, version: string): string {
  const spec = managedRuntimePackages[id];
  const manifest = packageManifest(root, id);
  if (manifest.version !== version) throw new Error("Runtime package version mismatch.");
  const packageRoot = realpathSync(packageDir(root, id));
  const canonicalRoot = realpathSync(root);
  if (!inside(canonicalRoot, packageRoot)) throw new Error("Runtime package escaped its release.");
  if ("binary" in spec) {
    const executable = path.join(root, "node_modules", ".bin", process.platform === "win32" ? `${spec.binary}.cmd` : spec.binary);
    if (!inside(canonicalRoot, realpathSync(executable))) throw new Error("Runtime CLI escaped its release.");
    return executable;
  }
  const entry = importEntry(manifest.exports) ?? (typeof manifest.main === "string" ? manifest.main : null);
  if (!entry || path.isAbsolute(entry)) throw new Error("Runtime SDK does not advertise an import entry.");
  const file = realpathSync(path.resolve(packageRoot, entry));
  if (!inside(packageRoot, file)) throw new Error("Runtime SDK escaped its package.");
  return file;
}

export function activeManagedRuntime(id: ManagedRuntimeId): {
  version: string; artifact: string; root: string; tracking: "latest" | "pinned";
} | null {
  try {
    const data = JSON.parse(readFileSync(managedCliManifest(id), "utf8")) as {
      version?: unknown; executable?: unknown; release?: unknown; tracking?: unknown;
    };
    if (typeof data.version !== "string" || !runtimeVersionPattern.test(data.version)) return null;
    const release = data.release ?? data.version; // legacy manifests used the version directory
    if (typeof release !== "string" || (release !== data.version &&
        !(release.startsWith(data.version + ".") && /^[a-f0-9]{12}$/.test(release.slice(data.version.length + 1))))) return null;
    const root = path.join(managedCliRoot(id), release);
    if (!inside(realpathSync(managedCliRoot(id)), realpathSync(root))) return null;
    const artifact = checkedRuntimeArtifact(id, root, data.version);
    if (data.executable !== undefined && data.executable !== artifact) return null;
    return { version: data.version, artifact, root, tracking: data.tracking === "pinned" ? "pinned" : "latest" };
  } catch {
    return null;
  }
}

export function activeManagedCli(id: ManagedCliId): { version: string; executable: string } | null {
  const active = activeManagedRuntime(id);
  return active ? { version: active.version, executable: active.artifact } : null;
}

export function managedCliExecutable(id: ManagedCliId, fallback: string) {
  return activeManagedCli(id)?.executable || fallback;
}

export function runtimeCompatibility(id: ManagedRuntimeId, bundled: string | null, candidate: string) {
  if ("binary" in managedRuntimePackages[id]) return runtimeVersionPattern.test(candidate);
  const stable = /^\d{1,8}\.\d{1,8}\.\d{1,8}$/;
  if (!bundled || !stable.test(bundled) || !stable.test(candidate)) return false;
  const [major, minor, patch] = bundled.split(".").map(Number);
  const [otherMajor, otherMinor, otherPatch] = candidate.split(".").map(Number);
  return major === otherMajor && (major > 0 || minor === otherMinor) &&
    (otherMinor > minor || (otherMinor === minor && otherPatch >= patch));
}

export function effectiveManagedRuntime(id: ManagedRuntimeId) {
  const active = activeManagedRuntime(id);
  return active && runtimeCompatibility(id, "binary" in managedRuntimePackages[id] ? null : bundledRuntimeVersion(id), active.version)
    ? active : null;
}

export async function loadManagedProviderSdk<T>(id: ManagedSdkId, bundled: () => Promise<T>): Promise<T> {
  const active = effectiveManagedRuntime(id);
  return active && existsSync(active.artifact)
    ? await import(/* webpackIgnore: true */ pathToFileURL(active.artifact).href) as T
    : bundled();
}

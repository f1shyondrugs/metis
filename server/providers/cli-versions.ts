import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { bundledRuntimeVersion, effectiveManagedRuntime, isManagedRuntimeAvailable, managedRuntimePackages, type ManagedRuntimeId } from "./managed-cli";
import { managedRuntimeStatus } from "./runtime-updates";

const exec = promisify(execFile);

export type CliVersion = {
  id: string;
  name: string;
  version: string | null;
  source: string;
  note?: string;
  installable?: boolean;
  supportsVersion?: boolean;
  autoUpdate?: boolean;
  phase?: "installing_runtime" | "updating_runtime" | null;
  failed?: boolean;
};

async function commandVersion(command: string): Promise<string | null> {
  try {
    const { stdout, stderr } = await exec(command, ["--version"], { timeout: 5_000, maxBuffer: 16_384 });
    return (stdout || stderr).trim().split(/\r?\n/)[0]?.slice(0, 160) || null;
  } catch {
    return null;
  }
}

export async function listCliVersions(): Promise<CliVersion[]> {
  const [cursor, antigravity, grok, opencode] = await Promise.all([
    commandVersion("cursor-agent"), commandVersion("agy"),
    isManagedRuntimeAvailable("grok") ? commandVersion("grok") : null,
    isManagedRuntimeAvailable("opencode") ? commandVersion("opencode") : null,
  ]);
  const external: Partial<Record<ManagedRuntimeId, string | null>> = { grok, opencode };
  const entry = (id: ManagedRuntimeId): CliVersion => {
    const active = effectiveManagedRuntime(id);
    const bundled = bundledRuntimeVersion(id);
    const spec = managedRuntimePackages[id];
    const { autoUpdate, phase, failed } = managedRuntimeStatus(id);
    return {
      id, name: spec.name, version: active?.version || bundled || external[id] || null,
      source: active ? "Managed release" : bundled ? "Bundled with Metis" : external[id] ? "Server PATH" : "Managed on demand",
      ...("exports" in spec ? { note: "Compatible SDK releases only." } : {}),
      installable: true, supportsVersion: true, autoUpdate, phase, failed,
    };
  };
  return [
    entry("codex"), entry("codex-sdk"), entry("claude"), entry("cursor-sdk"),
    { id: "cursor", name: "Cursor Agent CLI", version: cursor, source: "Server PATH", note: "Vendor updater only.", installable: true },
    { id: "antigravity", name: "Antigravity CLI", version: antigravity, source: "Server PATH", note: "Vendor updater only.", installable: true },
    ...(["grok", "opencode"] as const).filter(isManagedRuntimeAvailable).map(entry),
  ];
}

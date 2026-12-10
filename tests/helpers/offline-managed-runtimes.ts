import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

// Provider turns pass through the managed-runtime gate (prepareProviderRuntimes).
// A fixture that points AI_CHAT_ROOT at an empty temp directory has no bundled
// runtime package, so the gate would resolve an npm release over the network and
// reject the turn before the mocked adapter runs. This helper makes the fixture
// hermetic: it provides a stable bundled version where the root lacks one and
// disables auto-update, so the gate never reaches npm.
// Call it after the fixture assigned CHAT_DATA_DIR / AI_CHAT_ROOT and before the
// first provider turn (it only touches the filesystem, not server modules).
const packages: Record<string, string> = {
  codex: "@openai/codex",
  "codex-sdk": "@openai/codex-sdk",
  "cursor-sdk": "@cursor/sdk",
  claude: "@anthropic-ai/claude-agent-sdk",
};
export const offlineRuntimeVersion = "1.0.0";

export function useOfflineManagedRuntimes(ids: readonly string[] = ["codex", "codex-sdk", "cursor-sdk"]) {
  const root = process.env.AI_CHAT_ROOT || process.cwd();
  const dataDir = process.env.CHAT_DATA_DIR;
  if (!dataDir) throw new Error("Set CHAT_DATA_DIR before using offline managed runtimes.");
  for (const id of ids) {
    const name = packages[id];
    if (!name) throw new Error(`Unknown managed runtime: ${id}`);
    const manifest = path.join(root, "node_modules", ...name.split("/"), "package.json");
    if (!existsSync(manifest)) {
      mkdirSync(path.dirname(manifest), { recursive: true });
      writeFileSync(manifest, JSON.stringify({ name, version: offlineRuntimeVersion }));
    }
    const state = path.join(dataDir, "agent-runtimes", id);
    mkdirSync(state, { recursive: true, mode: 0o700 });
    writeFileSync(path.join(state, "auto-update.json"), JSON.stringify({ enabled: false }));
  }
}

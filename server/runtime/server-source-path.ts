import { existsSync } from "node:fs";
import path from "node:path";
import { logError } from "@/server/runtime/error-logs";

const warned = new Set<string>();

/**
 * Resolves a server-side worker entrypoint.
 *
 * AI_CHAT_SERVER_SOURCE_DIR is an explicit pin (slot wrapper) and always wins, even when the file is missing, so a
 * misconfigured pin fails loudly instead of silently loading another revision. Without a pin, AI_CHAT_INSTALL_DIR is
 * used when it actually contains the entrypoint; a stale or foreign install root falls back to the working
 * directory and the decision is logged once with its cause.
 */
export function resolveServerSourcePath(relativePath: string, env: Record<string, string | undefined> = process.env, cwd: string = process.cwd()): string {
  const pinned = env.AI_CHAT_SERVER_SOURCE_DIR?.trim();
  if (pinned) return path.join(pinned, relativePath);
  const installDir = env.AI_CHAT_INSTALL_DIR?.trim();
  if (!installDir) return path.join(cwd, relativePath);
  const installed = path.join(installDir, relativePath);
  if (existsSync(installed)) return installed;
  const fallback = path.join(cwd, relativePath);
  const key = `${installDir}\0${relativePath}`;
  if (!warned.has(key)) {
    warned.add(key);
    logError({
      level: "warn",
      source: "system",
      message: `Worker entrypoint ${relativePath} is missing in AI_CHAT_INSTALL_DIR; falling back to the working directory`,
      context: { installDir, fallback, fallbackExists: existsSync(fallback), cause: "stale-install-dir-without-AI_CHAT_SERVER_SOURCE_DIR" },
    });
  }
  return fallback;
}

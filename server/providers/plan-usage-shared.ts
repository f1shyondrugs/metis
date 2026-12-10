import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { isHostAdmin } from "@/server/auth/user-access";

// Helpers shared by the per-provider plan-usage modules.

export const HOME = homedir();
export const WRAPPER_ENV = process.env.WRAPPER_ENV || path.join(homedir(), "AiApi-Wrapper/.env");

export function readWrapperEnvKey(names: string[]): string | undefined {
  try {
    const raw = readFileSync(WRAPPER_ENV, "utf8");
    for (const name of names) {
      const m = raw.match(new RegExp(`^${name}=["']?([^"'\\n]+)["']?`, "m"));
      if (m?.[1]) return m[1];
    }
  } catch {
    /* fall through to process.env */
  }
  for (const name of names) {
    const v = process.env[name];
    if (v) return v;
  }
  return undefined;
}

export function epochMsToIso(value: unknown): string | null {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n) || n <= 0) return null;
  const ms = n > 1e12 ? n : n * 1000; // seconds vs milliseconds
  return new Date(ms).toISOString();
}

/** Host-level fallbacks (Cursor CLI session, Antigravity CLI token, wrapper
 * env keys) describe the machine owner's own plans. Only the host admin may
 * see them; other accounts stay limited to their own connections. */
export function mayUseHostCredentials(ownerId?: string): boolean {
  return !ownerId || isHostAdmin(ownerId);
}

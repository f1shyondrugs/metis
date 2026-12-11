import type { ClaudeTerminalSessions } from "./terminal-sessions";

/**
 * Failure vocabulary of the private Claude sign-in terminal.
 *
 * The terminal page runs in its own tab and only sees an HTTP status. A bare 410 used to cover an expired
 * ticket, a missing runtime and a second tab alike, and an empty stream looked like a finished sign-in.
 * The route now tags 410/503 with a fixed, non-secret reason header and the page maps status + reason to
 * the texts below. No text contains server paths, ids or user input.
 */
export const terminalReasonHeader = "X-Metis-Terminal-Reason";

export type TerminalFailureReason = "ticket" | "runtime";

const diagnostics = "Settings → Providers → Claude Code → Diagnostics";

export const claudeTerminalMessages = {
  400: "The sign-in request was not valid. Return to Metis and start a new sign-in.",
  401: "Your Metis session has expired. Reload Metis, sign in again, then start a new sign-in.",
  403: "Private sign-in requires HTTPS or localhost. Open Metis through an HTTPS address, then start a new sign-in.",
  404: "This connection no longer exists. Return to Metis, refresh providers and start a new sign-in.",
  410: "This sign-in link is no longer valid. Return to Metis and start a new sign-in.",
  "410:ticket": "This sign-in link expired or was already used. Links are valid for 45 seconds. Return to Metis and start a new sign-in.",
  503: "Private sign-in is temporarily unavailable. Return to Metis and retry. If it persists, ask your server operator to open " + diagnostics + ".",
  "503:runtime": "The Claude runtime could not be started. Ask your server operator to open " + diagnostics + " and follow the failed check.",
  gateway: "The Metis server answered with HTTP {status}. A reverse proxy in front of Metis may be blocking or timing out the sign-in stream. Check the proxy and server logs.",
  other: "The Metis server answered with HTTP {status}. Return to Metis and start a new sign-in.",
  network: "Could not reach the Metis server. Check your connection and the server address, then return to Metis and retry.",
  empty: "The Claude runtime closed immediately without any output. Ask your server operator to open " + diagnostics + ".",
} as const;

export function terminalFailureMessage(status: number, reason?: string): string {
  const table = claudeTerminalMessages as Record<string, string>;
  const text = (reason && table[`${status}:${reason}`]) || table[String(status)] || (status >= 500 ? table.gateway : table.other);
  return text.replace("{status}", String(status));
}

export type OpenClaudeTerminalResult =
  | { ok: true; opened: NonNullable<ReturnType<ClaudeTerminalSessions["open"]>> }
  | { ok: false; status: 410 | 503; reason: TerminalFailureReason };

/**
 * Opens a terminal slot and tells a failed runtime spawn apart from a bad ticket. The pool itself returns
 * null for both (its contract is pinned elsewhere), so the spawn callback records whether it threw.
 */
export function openClaudeTerminal(
  pool: Pick<ClaudeTerminalSessions, "open">,
  owner: string,
  connection: string,
  key: string,
  spawn: Parameters<ClaudeTerminalSessions["open"]>[3],
  signal: AbortSignal,
): OpenClaudeTerminalResult {
  let spawnFailed = false;
  const opened = pool.open(owner, connection, key, () => {
    try {
      return spawn();
    } catch (error) {
      spawnFailed = true;
      throw error;
    }
  }, signal);
  if (opened) return { ok: true, opened };
  return spawnFailed ? { ok: false, status: 503, reason: "runtime" } : { ok: false, status: 410, reason: "ticket" };
}

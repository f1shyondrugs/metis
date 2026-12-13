import { randomUUID } from "node:crypto";
import { getDatabase, isSqliteBusyError, withSqliteRetry } from "@/server/db/sqlite";
import { decryptSecret, encryptSecret } from "@/server/auth/secrets";
import { logError } from "@/server/runtime/error-logs";
import { OAUTH_CODE_WAIT_MS, OAUTH_FIXED_CALLBACK_PORTS } from "@/server/providers/oauth-errors";

import type { OAuthFlowStatus } from "@/shared/contracts/provider-connections";

export type { OAuthFlowStatus };

export type OAuthFlow = {
  id: string;
  ownerId: string;
  connectionId: string;
  providerKey: string;
  status: OAuthFlowStatus;
  authUrl?: string;
  instructions?: string;
  userCode?: string;
  error?: string;
  createdAt: string;
  updatedAt: string;
};

type OAuthFlowRow = {
  id: string;
  owner_id: string;
  connection_id: string;
  provider_key: string;
  status: OAuthFlowStatus;
  auth_url?: string | null;
  instructions?: string | null;
  user_code?: string | null;
  manual_code?: string | null;
  error?: string | null;
  created_at: string;
  updated_at: string;
};

function toFlow(row: OAuthFlowRow): OAuthFlow {
  return {
    id: row.id,
    ownerId: row.owner_id,
    connectionId: row.connection_id,
    providerKey: row.provider_key,
    status: row.status,
    ...(row.auth_url ? { authUrl: row.auth_url } : {}),
    ...(row.instructions ? { instructions: row.instructions } : {}),
    ...(row.user_code ? { userCode: row.user_code } : {}),
    ...(row.error ? { error: row.error } : {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function getRow(id: string, ownerId: string) {
  return getDatabase().prepare(
    `SELECT id, owner_id, connection_id, provider_key, status,
            auth_url, instructions, user_code, manual_code, error, created_at, updated_at
     FROM provider_oauth_flows
     WHERE id = ? AND owner_id = ?`,
  ).get(id, ownerId) as OAuthFlowRow | undefined;
}

export function createOAuthFlow(input: {
  ownerId: string;
  connectionId: string;
  providerKey: string;
}) {
  const id = randomUUID();
  const now = new Date().toISOString();
  getDatabase().prepare(
    `INSERT INTO provider_oauth_flows
      (id, owner_id, connection_id, provider_key, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'starting', ?, ?)`,
  ).run(id, input.ownerId, input.connectionId, input.providerKey, now, now);
  return getOAuthFlow(id, input.ownerId)!;
}

export function getOAuthFlow(id: string, ownerId: string) {
  const row = getRow(id, ownerId);
  return row ? toFlow(row) : null;
}

const ACTIVE_STATUSES = new Set<OAuthFlowStatus>(["starting", "awaiting_auth", "awaiting_code"]);
const TERMINAL_STATUSES = new Set<OAuthFlowStatus>(["completed", "error", "cancelled"]);

/** Structured, secret-free trace of one OAuth sign-in step (never the URL, code, token or state). */
export function logOAuthEvent(
  level: "info" | "warn" | "error",
  message: string,
  input: { flowId?: string; ownerId?: string; providerKey: string; cause?: string; context?: Record<string, unknown> },
) {
  logError({
    level,
    source: "api",
    ...(input.ownerId ? { userId: input.ownerId } : {}),
    message,
    context: {
      route: "provider-oauth",
      providerKey: input.providerKey,
      ...(input.flowId ? { flowId: input.flowId } : {}),
      ...(input.cause ? { cause: input.cause } : {}),
      ...(input.context ?? {}),
    },
  });
}

export function updateOAuthFlow(
  id: string,
  ownerId: string,
  patch: Partial<Pick<OAuthFlow, "status" | "authUrl" | "instructions" | "userCode" | "error">> & {
    manualCode?: string | null;
  },
) {
  const current = getRow(id, ownerId);
  if (!current) return null;
  // A finished flow stays finished: a late progress callback must not turn a cancelled flow back into a waiting one.
  if (TERMINAL_STATUSES.has(current.status) && patch.status && patch.status !== current.status) return toFlow(current);
  const now = new Date().toISOString();
  withSqliteRetry(() => getDatabase().prepare(
    `UPDATE provider_oauth_flows
     SET status = ?, auth_url = ?, instructions = ?, user_code = ?, manual_code = ?, error = ?, updated_at = ?
     WHERE id = ? AND owner_id = ?`,
  ).run(
    patch.status || current.status,
    patch.authUrl === undefined ? current.auth_url ?? null : patch.authUrl || null,
    patch.instructions === undefined ? current.instructions ?? null : patch.instructions || null,
    patch.userCode === undefined ? current.user_code ?? null : patch.userCode || null,
    patch.manualCode === undefined ? current.manual_code ?? null : patch.manualCode || null,
    patch.error === undefined ? current.error ?? null : patch.error || null,
    now,
    id,
    ownerId,
  ));
  return getOAuthFlow(id, ownerId);
}

/**
 * Write a final flow state even when SQLite is briefly locked. The caller must never lose the real
 * outcome (for example "timed out") behind a transient "database is locked".
 */
export async function persistOAuthFlowResult(
  id: string,
  ownerId: string,
  patch: Parameters<typeof updateOAuthFlow>[2],
  attempts = 8,
  pauseMs = 1_500,
): Promise<boolean> {
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      updateOAuthFlow(id, ownerId, patch);
      return true;
    } catch (error) {
      if (!isSqliteBusyError(error) || attempt === attempts) return false;
      await new Promise((resolve) => setTimeout(resolve, pauseMs));
    }
  }
  return false;
}

/** Mark an active flow as cancelled. The login loop notices within a quarter second and frees its port. */
export function cancelOAuthFlow(id: string, ownerId: string, reason = "cancelled by the user") {
  const current = getRow(id, ownerId);
  if (!current || !ACTIVE_STATUSES.has(current.status)) return null;
  const flow = updateOAuthFlow(id, ownerId, { status: "cancelled", instructions: "Sign-in cancelled." });
  logOAuthEvent("info", "OAuth sign-in cancelled", {
    flowId: id, ownerId, providerKey: current.provider_key, cause: "cancelled", context: { reason },
  });
  return flow;
}

type ActiveLogin = { flowId: string; ownerId: string; providerKey: string; startedAt: number };
const loginRegistry = globalThis as typeof globalThis & { metisActiveOAuthLogins?: Map<string, ActiveLogin> };
const activeLogins = () => (loginRegistry.metisActiveOAuthLogins ??= new Map());
const STALE_LOGIN_MS = OAUTH_CODE_WAIT_MS + 60_000;

/** Track a running login in this process: it holds the provider's fixed callback port until it ends. */
export function registerActiveOAuthLogin(flowId: string, ownerId: string, providerKey: string) {
  activeLogins().set(flowId, { flowId, ownerId, providerKey, startedAt: Date.now() });
}

export function releaseActiveOAuthLogin(flowId: string) {
  activeLogins().delete(flowId);
}

export type OAuthReservation =
  | { ok: true; cancelledOwn: number; waitMs: number }
  | { ok: false; message: string; retryAfterSeconds: number };

/**
 * A provider whose login opens a fixed port on this server can serve one sign-in at a time. A person
 * retrying replaces their own earlier attempt; someone else's running attempt is never interrupted.
 */
export function reserveOAuthLogin(providerKey: string, ownerId: string, now = Date.now()): OAuthReservation {
  if (!OAUTH_FIXED_CALLBACK_PORTS[providerKey]) return { ok: true, cancelledOwn: 0, waitMs: 0 };
  const own: ActiveLogin[] = [];
  let othersUntil = 0;
  for (const login of [...activeLogins().values()]) {
    if (login.providerKey !== providerKey) continue;
    if (now - login.startedAt > STALE_LOGIN_MS) { activeLogins().delete(login.flowId); continue; }
    if (login.ownerId === ownerId) own.push(login);
    else othersUntil = Math.max(othersUntil, login.startedAt + OAUTH_CODE_WAIT_MS);
  }
  if (othersUntil) {
    const retryAfterSeconds = Math.max(1, Math.ceil((othersUntil - now) / 1000));
    const minutes = Math.max(1, Math.ceil(retryAfterSeconds / 60));
    logOAuthEvent("warn", "OAuth sign-in refused: callback port is held by another sign-in", {
      ownerId, providerKey, cause: "port-in-use", context: { retryAfterSeconds },
    });
    return {
      ok: false,
      retryAfterSeconds,
      message: `Someone else is signing in with this provider on this server right now. Try again in about ${minutes} minute${minutes === 1 ? "" : "s"}.`,
    };
  }
  let cancelledOwn = 0;
  for (const login of own) {
    if (cancelOAuthFlow(login.flowId, ownerId, "replaced by a new sign-in")) cancelledOwn += 1;
  }
  return { ok: true, cancelledOwn, waitMs: cancelledOwn ? 700 : 0 };
}

export function submitOAuthManualCode(id: string, ownerId: string, code: string) {
  if (!code.trim()) return null;
  return updateOAuthFlow(id, ownerId, {
    status: "awaiting_code",
    manualCode: encryptSecret(code.trim().slice(0, 4_000)),
  });
}

export function consumeOAuthManualCode(id: string, ownerId: string) {
  const row = getRow(id, ownerId);
  if (!row?.manual_code) return null;
  getDatabase().prepare(
    "UPDATE provider_oauth_flows SET manual_code = NULL, updated_at = ? WHERE id = ? AND owner_id = ?",
  ).run(new Date().toISOString(), id, ownerId);
  try {
    return decryptSecret(row.manual_code);
  } catch {
    return null;
  }
}

export async function waitForOAuthManualCode(flowId: string, ownerId: string) {
  const deadline = Date.now() + OAUTH_CODE_WAIT_MS;
  while (Date.now() < deadline) {
    try {
      const flow = getOAuthFlow(flowId, ownerId);
      if (!flow || flow.status === "cancelled") {
        throw new Error("OAuth flow was cancelled.");
      }
      const code = consumeOAuthManualCode(flowId, ownerId);
      if (code) return code;
    } catch (error) {
      // A busy database for one poll must not end a sign-in the user is still completing.
      if (!isSqliteBusyError(error)) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("OAuth code input timed out.");
}

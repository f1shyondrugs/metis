import { projectApplicationLogDetail, type ApplicationLogDetail } from "@/server/runtime/application-log-detail";
import { getRequestAuthenticatedUser } from "@/server/auth/auth";
import { getDatabase, withSqliteRetry } from "@/server/db/sqlite";

export const ERROR_LOG_LEVELS = ["error", "warn", "info"] as const;
export const ERROR_LOG_SOURCES = [
  "frontend",
  "api",
  "worker",
  "ws",
  "telegram",
  "browser",
  "system",
] as const;

export type ErrorLogLevel = (typeof ERROR_LOG_LEVELS)[number];
export type ErrorLogSource = (typeof ERROR_LOG_SOURCES)[number];

export type ErrorLogEntry = {
  id?: number;
  ts?: number;
  level: ErrorLogLevel;
  source: ErrorLogSource;
  chatId?: string;
  userId?: string;
  sessionLabel?: string;
  message: string;
  stack?: string;
  context?: Record<string, unknown>;
};

export type ErrorLogRow = {
  id: number;
  ts: number;
  level: ErrorLogLevel;
  source: ErrorLogSource;
  chatId: string | null;
  userId: string | null;
  sessionLabel: string | null;
  message: string;
  stack: string | null;
  context: Record<string, unknown> | null;
};

export type ErrorLogQuery = {
  since?: number;
  source?: ErrorLogSource;
  level?: ErrorLogLevel;
  chatId?: string;
  limit?: number;
};

export function isErrorLogLevel(value: unknown): value is ErrorLogLevel {
  return (ERROR_LOG_LEVELS as readonly string[]).includes(String(value));
}

export function isErrorLogSource(value: unknown): value is ErrorLogSource {
  return (ERROR_LOG_SOURCES as readonly string[]).includes(String(value));
}

function normalizeContext(value: unknown): string | null {
  if (value == null) return null;
  try {
    const json = JSON.stringify(value);
    if (!json || json === "null") return null;
    return json.length > 32_768 ? json.slice(0, 32_768) : json;
  } catch {
    return null;
  }
}

function parseContext(value: unknown): Record<string, unknown> | null {
  if (typeof value !== "string" || !value) return null;
  try {
    const parsed = JSON.parse(value) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : { value: parsed };
  } catch {
    return { raw: value.slice(0, 2_000) };
  }
}

/** Ensure the error_logs table exists. Safe to call repeatedly. */
export function ensureErrorLogsTable(): void {
  const db = getDatabase();
  db.exec(`
    CREATE TABLE IF NOT EXISTS error_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ts INTEGER NOT NULL,
      level TEXT NOT NULL CHECK (level IN ('error', 'warn', 'info')),
      source TEXT NOT NULL CHECK (source IN ('frontend', 'api', 'worker', 'ws', 'telegram', 'browser', 'system')),
      chat_id TEXT,
      user_id TEXT,
      session_label TEXT,
      message TEXT NOT NULL,
      stack TEXT,
      context TEXT
    );
    CREATE INDEX IF NOT EXISTS error_logs_ts ON error_logs(ts);
    CREATE INDEX IF NOT EXISTS error_logs_source ON error_logs(source, ts);
    CREATE INDEX IF NOT EXISTS error_logs_chat_id ON error_logs(chat_id, ts);
    CREATE INDEX IF NOT EXISTS error_logs_user_ts ON error_logs(user_id, ts, id);
  `);
}

/**
 * Insert one error log entry. Fire-and-forget safe: never throws into the
 * caller. Returns the inserted row id, or 0 when validation or insertion
 * failed.
 */
export function logError(entry: ErrorLogEntry): number {
  try {
    if (!entry || typeof entry !== "object") return 0;
    if (!isErrorLogLevel(entry.level)) return 0;
    if (!isErrorLogSource(entry.source)) return 0;
    const message = String(entry.message ?? "");
    if (!message.trim()) return 0;
    ensureErrorLogsTable();
    const db = getDatabase();
    const result = withSqliteRetry(() =>
      db
        .prepare(
          `
        INSERT INTO error_logs (ts, level, source, chat_id, user_id, session_label, message, stack, context)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
        )
        .run(
          typeof entry.ts === "number" && Number.isFinite(entry.ts)
            ? Math.trunc(entry.ts)
            : Date.now(),
          entry.level,
          entry.source,
          entry.chatId?.trim() || null,
          entry.userId?.trim() || null,
          entry.sessionLabel?.trim()?.slice(0, 200) || null,
          message.slice(0, 8_192),
          entry.stack?.trim()?.slice(0, 16_384) || null,
          normalizeContext(entry.context),
        ),
    );
    return Number(result.lastInsertRowid || 0);
  } catch {
    return 0;
  }
}

/** Convenience wrapper for browser/client reports. */
export function logFrontendError(
  message: string,
  options: Partial<Omit<ErrorLogEntry, "message" | "source">> = {},
): number {
  return logError({
    ...options,
    message,
    level: options.level ?? "error",
    source: "frontend",
  });
}

function rowToEntry(row: Record<string, unknown>): ErrorLogRow {
  return {
    id: Number(row.id),
    ts: Number(row.ts),
    level: String(row.level) as ErrorLogLevel,
    source: String(row.source) as ErrorLogSource,
    chatId: row.chat_id == null ? null : String(row.chat_id),
    userId: row.user_id == null ? null : String(row.user_id),
    sessionLabel: row.session_label == null ? null : String(row.session_label),
    message: String(row.message ?? ""),
    stack: row.stack == null ? null : String(row.stack),
    context: parseContext(row.context),
  };
}

/** Query logs newest-first. Fire-and-forget safe; returns [] on failure. */
export function queryErrorLogs(query: ErrorLogQuery = {}): ErrorLogRow[] {
  try {
    ensureErrorLogsTable();
    const conditions: string[] = [];
    const params: Array<string | number> = [];
    if (typeof query.since === "number" && Number.isFinite(query.since)) {
      conditions.push("ts >= ?");
      params.push(Math.trunc(query.since));
    }
    if (query.source && isErrorLogSource(query.source)) {
      conditions.push("source = ?");
      params.push(query.source);
    }
    if (query.level && isErrorLogLevel(query.level)) {
      conditions.push("level = ?");
      params.push(query.level);
    }
    if (query.chatId?.trim()) {
      conditions.push("chat_id = ?");
      params.push(query.chatId.trim());
    }
    const limit = Math.min(
      Math.max(Math.trunc(query.limit ?? 100) || 100, 1),
      1_000,
    );
    const rows = withSqliteRetry(() =>
      getDatabase()
        .prepare(
          `
          SELECT * FROM error_logs
          ${conditions.length ? `WHERE ${conditions.join(" AND ")}` : ""}
          ORDER BY ts DESC, id DESC
          LIMIT ${limit}
        `,
        )
        .all(...params),
    ) as Array<Record<string, unknown>>;
    return rows.map(rowToEntry);
  } catch {
    return [];
  }
}

/**
 * Account-facing snapshot. Opt-in diagnostics never return stored free text
 * or identifiers. The default remains a metadata-only projection.
 */
export type AccountLogSource = ErrorLogSource | "remote-audit" | "agent-runs" | "automation-runs";
export function isAccountLogSource(value: unknown): value is AccountLogSource {
  return value === "remote-audit" || value === "agent-runs" || value === "automation-runs" || isErrorLogSource(value);
}
type AccountLog = { ts: number; level: ErrorLogLevel; source: AccountLogSource; detail?: ApplicationLogDetail };
const remoteAuditEventLevels = new Map<string, ErrorLogLevel>([
  ["completed", "info"],
  ["denied", "warn"],
  ["unknown", "warn"],
  ["error", "error"],
]);

const agentRunLevels = new Map<string, ErrorLogLevel>([
  ["completed", "info"], ["cancelled", "info"], ["interrupted", "warn"], ["error", "error"],
]);

const runMessages = new Map([
  ["completed", "The agent run completed."],
  ["cancelled", "The agent run was cancelled."],
  ["interrupted", "The agent run was interrupted before it finished."],
  ["error", "The agent run failed. This event only reports the outcome."],
]);
const remoteMessages = new Map([
  ["completed", "The remote device operation completed."],
  ["denied", "The remote device operation was denied."],
  ["unknown", "The outcome of the remote device operation could not be confirmed."],
  ["error", "The remote device operation failed. Raw device output is not shown."],
]);

function outcomeDetail(messages: ReadonlyMap<string, string>, status: unknown, includeDetails?: boolean) {
  const message = includeDetails && typeof status === "string" ? messages.get(status) : undefined;
  return message ? { detail: { message } } : {};
}

function ownAgentRunLogSummary(userId: string, since: number, now: number, limit: number, level?: ErrorLogLevel, includeDetails?: boolean): AccountLog[] {
  const statuses = [...agentRunLevels].filter(([, value]) => !level || value === level).map(([status]) => status);
  if (!statuses.length || since > now) return [];
  // Both the run and the personal non-incognito chat must belong to this account.
  // Select terminal state metadata only; never select the job or chat payload.
  const rows = withSqliteRetry(() => getDatabase().prepare(`
    SELECT j.updated_at, j.status FROM jobs j JOIN chat_list c ON c.id = j.chat_id
    WHERE j.user_id = ? AND c.owner_id = ? AND c.project_id IS NULL AND c.incognito = 0
      AND j.updated_at BETWEEN ? AND ? AND j.status IN (${statuses.map(() => "?").join(", ")})
    ORDER BY j.updated_at DESC, j.id DESC LIMIT ?
  `).all(userId, userId, new Date(Math.ceil(since)).toISOString(), new Date(now).toISOString(), ...statuses, limit));
  return rows.flatMap(({ updated_at, status }): AccountLog[] => {
    const ts = typeof updated_at === "string" ? Date.parse(updated_at) : NaN;
    const severity = typeof status === "string" ? agentRunLevels.get(status) : undefined;
    return severity && ts >= since && ts <= now ? [{ ts, level: severity, source: "agent-runs", ...outcomeDetail(runMessages, status, includeDetails) }] : [];
  });
}

const automationRunLevels = new Map<string, ErrorLogLevel>([
  ["completed", "info"], ["cancelled", "info"], ["error", "error"],
]);

function ownAutomationRunLogSummary(userId: string, since: number, now: number, limit: number, level?: ErrorLogLevel): AccountLog[] {
  const statuses = [...automationRunLevels].filter(([, value]) => !level || value === level).map(([status]) => status);
  if (!statuses.length || since > now) return [];
  // The automation and its actual execution chat must both be personal and owned.
  // Never select the automation prompt, run result, error message or identifiers.
  const rows = withSqliteRetry(() => getDatabase().prepare(`
    SELECT r.completed_at, r.status
    FROM automations a
    JOIN automation_runs r ON r.automation_id = a.id
    JOIN chat_list c ON c.id = r.chat_id
    WHERE a.owner_id = ? AND a.project_id IS NULL
      AND c.owner_id = ? AND c.project_id IS NULL AND c.incognito = 0
      AND r.completed_at BETWEEN ? AND ? AND r.status IN (${statuses.map(() => "?").join(", ")})
    ORDER BY r.completed_at DESC, r.id DESC LIMIT ?
  `).all(userId, userId, new Date(Math.ceil(since)).toISOString(), new Date(now).toISOString(), ...statuses, limit));
  return rows.flatMap(({ completed_at, status }): AccountLog[] => {
    const ts = typeof completed_at === "string" ? Date.parse(completed_at) : NaN;
    const severity = typeof status === "string" ? automationRunLevels.get(status) : undefined;
    return severity && ts >= since && ts <= now ? [{ ts, level: severity, source: "automation-runs" }] : [];
  });
}

export function queryAccountErrorLogSummary(
  userId: string,
  filters: Omit<ErrorLogQuery, "source" | "chatId"> & { source?: AccountLogSource; includeDetails?: boolean } = {},
): AccountLog[] {
  if (!userId.trim()) throw new Error("Account scope is required.");
  ensureErrorLogsTable();
  const now = Date.now();
  const since = Math.max(now - 7 * 86_400_000, filters.since ?? 0);
  const limit = Math.max(1, Math.min(50, Math.trunc(filters.limit ?? 50) || 50));
  const conditions = ["user_id = ?", "ts BETWEEN ? AND ?"];
  const params: (string | number)[] = [userId, since, now];
  if (filters.source) {
    conditions.push("source = ?");
    params.push(filters.source);
  }
  if (filters.level) {
    conditions.push("level = ?");
    params.push(filters.level);
  }
  // Recorded chat links can be stored in either column. Only allow details
  // if each link is absent or still resolves to this account's private chat.
  const contextChat = "CASE WHEN json_valid(e.context) THEN json_extract(e.context, '$.chatId') END";
  const personal = (ref: string) => `(${ref} IS NULL OR EXISTS (
    SELECT 1 FROM chat_list c WHERE c.id = ${ref} AND c.owner_id = e.user_id
      AND c.project_id IS NULL AND c.incognito = 0
  ))`;
  const hasDetailScope = `${personal("e.chat_id")} AND ${personal(contextChat)}`;
  const detailProjection = filters.includeDetails ? `,
    CASE WHEN ${hasDetailScope} THEN e.message END AS diagnostic_message,
    CASE WHEN e.source = 'api' AND json_valid(e.context) AND ${hasDetailScope}
      THEN json_extract(e.context, '$.route') END AS diagnostic_route` : "";
  const rows = filters.source && !isErrorLogSource(filters.source) ? [] : withSqliteRetry(() =>
    getDatabase().prepare(`
      SELECT ts, level, source ${detailProjection} FROM error_logs e
      WHERE ${conditions.join(" AND ")}
      ORDER BY ts DESC, id DESC LIMIT ?
    `).all(...params, limit),
  );
  const appLogs = rows.flatMap(({ ts, level, source, diagnostic_message, diagnostic_route }): AccountLog[] => {
    if (typeof ts !== "number" || !isErrorLogLevel(level) || !isErrorLogSource(source)) return [];
    const detail = filters.includeDetails ? projectApplicationLogDetail(diagnostic_message, diagnostic_route) : undefined;
    return [{ ts, level, source, ...(detail ? { detail } : {}) }];
  });

  const runs = !filters.source || filters.source === "agent-runs"
    ? ownAgentRunLogSummary(userId, since, now, limit, filters.level, filters.includeDetails) : [];
  const scheduled = !filters.source || filters.source === "automation-runs"
    ? ownAutomationRunLogSummary(userId, since, now, limit, filters.level) : [];
  const merge = (remote: AccountLog[] = []) => [...appLogs, ...runs, ...scheduled, ...remote].sort((a, b) => b.ts - a.ts).slice(0, limit);

  // Remote gateway operations already have an account-owned audit record in
  // SQLite. Do not select the action, device ID, request, response or error text.
  if (since > now || (filters.source && filters.source !== "remote-audit")) return merge();
  const statuses = [...remoteAuditEventLevels].filter(([, level]) => !filters.level || level === filters.level).map(([status]) => status);
  if (statuses.length === 0) return merge();
  const audit = withSqliteRetry(() =>
    getDatabase().prepare(`
      SELECT created_at, status FROM remote_audit
      WHERE owner_id = ? AND created_at BETWEEN ? AND ?
        AND status IN (${statuses.map(() => "?").join(", ")})
      ORDER BY created_at DESC, rowid DESC LIMIT ?
    `).all(userId, new Date(Math.ceil(since)).toISOString(), new Date(now).toISOString(), ...statuses, limit),
  );
  const remoteLogs = audit.flatMap(({ created_at, status }): AccountLog[] => {
    const ts = typeof created_at === "string" ? Date.parse(created_at) : NaN;
    const level = typeof status === "string" ? remoteAuditEventLevels.get(status) : undefined;
    if (!level || !(ts >= since && ts <= now)) return [];
    return [{ ts, source: "remote-audit", level, ...outcomeDetail(remoteMessages, status, filters.includeDetails) }];
  });
  return merge(remoteLogs);
}

/** Get one full log entry (stack + context included). */
export function getErrorLogDetail(id: number): ErrorLogRow | null {
  try {
    if (!Number.isInteger(id) || id <= 0) return null;
    ensureErrorLogsTable();
    const row = withSqliteRetry(() =>
      getDatabase().prepare("SELECT * FROM error_logs WHERE id = ?").get(id),
    ) as Record<string, unknown> | undefined;
    return row ? rowToEntry(row) : null;
  } catch {
    return null;
  }
}

/** Prune logs older than keepDays. Fire-and-forget safe. */
export function pruneErrorLogs(keepDays = 14, now = Date.now()): number {
  try {
    ensureErrorLogsTable();
    const cutoff = now - Math.max(0, keepDays) * 86_400_000;
    return Number(
      withSqliteRetry(
        () =>
          getDatabase()
            .prepare("DELETE FROM error_logs WHERE ts < ?")
            .run(cutoff).changes,
      ),
    );
  } catch {
    return 0;
  }
}

/** Server-side catch-block helper for API routes. Never throws. */
export function captureApiError(
  route: string,
  error: unknown,
  req?: Request,
  extra: Record<string, unknown> = {},
): void {
  let userId: string | undefined;
  try {
    if (req) userId = getRequestAuthenticatedUser(req)?.id;
  } catch {
    // Preserve best-effort logging even when the session store is unavailable.
  }
  void logError({
    level: "error",
    source: "api",
    userId,
    message: error instanceof Error ? error.message : String(error),
    stack: error instanceof Error ? error.stack : undefined,
    context: {
      route,
      method: req?.method,
      url: req?.url?.slice(0, 2_000),
      ...extra,
    },
  });
}

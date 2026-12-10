// Error-log and gateway status tools.
// Handlers receive (args, ctx); ctx carries the dispatcher state resolved before the handler lookup.
import { HOSTS, APP_NAME, PUBLIC_URL } from "../dispatch/runtime-config.mjs";
import { asText } from "../dispatch/result-helpers.mjs";
import { errorLogDb } from "../dispatch/error-log-db.mjs";
import { visibleRegistry, loadRegistry, childCache } from "../registry/child-registry.mjs";

async function handle_list_recent_errors(args, ctx) {
  const { context } = ctx;
  const db = await errorLogDb();
  const hours = Math.max(0.01, Number(args.hours || 24));
  const limit = Math.max(1, Math.min(Number(args.limit || 50), 500));
  const since = Date.now() - hours * 3600_000;
  const conditions = ["ts >= ?"];
  const params = [since];
  if (args.source) { conditions.push("source = ?"); params.push(String(args.source)); }
  if (args.level) { conditions.push("level = ?"); params.push(String(args.level)); }
  if (context.chatId) { conditions.push("chat_id = ?"); params.push(String(context.chatId)); }
  const rows = db.prepare(`SELECT id, ts, level, source, chat_id, message FROM error_logs WHERE ${conditions.join(" AND ")} ORDER BY ts DESC LIMIT ${limit}`).all(...params);
  return asText(rows.map((row) => ({
    id: row.id,
    at: new Date(row.ts).toISOString(),
    level: row.level,
    source: row.source,
    chatId: row.chat_id,
    message: String(row.message).slice(0, 500),
  })));
}

async function handle_read_error_log_detail(args, ctx) {
  const db = await errorLogDb();
  const row = db.prepare("SELECT * FROM error_logs WHERE id = ?").get(Number(args.id));
  if (!row) return asText({ error: `No error log entry with id ${args.id}` });
  let parsedContext = null;
  try { parsedContext = row.context ? JSON.parse(row.context) : null; } catch { parsedContext = { raw: String(row.context).slice(0, 2000) }; }
  return asText({
    id: row.id, at: new Date(row.ts).toISOString(), level: row.level, source: row.source,
    chatId: row.chat_id, userId: row.user_id, sessionLabel: row.session_label,
    message: row.message, stack: row.stack || undefined, context: parsedContext,
  });
}

async function handle_clear_error_logs(args, ctx) {
  const db = await errorLogDb();
  const hours = Math.max(1, Number(args.older_than_hours || 336));
  const cutoff = Date.now() - hours * 3600_000;
  const result = db.prepare("DELETE FROM error_logs WHERE ts < ?").run(cutoff);
  return asText({ ok: true, deleted: result.changes, olderThanHours: hours, cutoff: new Date(cutoff).toISOString() });
}

async function handle_gateway_status(args, ctx) {
  const { context } = ctx;
  const registry = visibleRegistry(await loadRegistry(), context);
  return asText({
    name: `${APP_NAME} Universal MCP Gateway`,
    version: "4.0.0",
    endpoint: `${PUBLIC_URL}/all`,
    devices: HOSTS,
    enabled_servers: registry.filter((s) => s.enabled).map((s) => s.id),
    active_children: [...childCache.values()].map((child) => child.entry.id),
  });
}

export const diagnosticsHandlers = {
  list_recent_errors: handle_list_recent_errors,
  read_error_log_detail: handle_read_error_log_detail,
  clear_error_logs: handle_clear_error_logs,
  gateway_status: handle_gateway_status,
};

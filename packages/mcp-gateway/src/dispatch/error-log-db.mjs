import path from "node:path";
import { ROOT } from "./runtime-config.mjs";

// ── Error-log core tools ────────────────────────────────────────────────────
// The gateway runs in its own process, so anchor the SQLite DatabaseSync on
// globalThis to avoid opening duplicate handles when modules are re-imported.
const errorLogDbGlobal = globalThis;
export async function errorLogDb() {
  const { DatabaseSync } = await import("node:sqlite");
  const key = "__metisErrorLogDb";
  const holder = errorLogDbGlobal;
  if (!holder[key]) {
    holder[key] = new DatabaseSync(path.join(ROOT, "data", "chat.sqlite"), { timeout: 10_000 });
    holder[key].exec(`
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
    `);
  }
  return holder[key];
}

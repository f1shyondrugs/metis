import type { DatabaseSync } from "node:sqlite";

/**
 * Legacy databases can hold rows whose JSON `data` is not valid JSON. Every expression index and backfill over
 * `json_extract(data, ...)` makes SQLite raise "malformed JSON" for such a row, so a single bad row used to stop
 * the whole schema upgrade (server and worker never started). This runs before the schema statements, keeps the
 * original text verbatim in `legacy_unreadable_rows` and replaces the row's `data` with a minimal valid
 * document, so the upgrade can finish. Nothing is deleted; a second run finds nothing to do.
 */
export type QuarantinedRow = { table: string; rowId: string; quarantineId: number };

const TERMINAL_JOB_STATUSES = new Set(["completed", "cancelled", "error", "interrupted"]);
const NOTE_REPAIR_TRIGGER = "note_shares_invalidate_root"; // re-created by the schema statements that follow

type Row = Record<string, unknown>;

function hasTable(db: DatabaseSync, table: string): boolean {
  return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table));
}

function hasColumns(db: DatabaseSync, table: string, columns: string[]): boolean {
  const present = new Set((db.prepare(`SELECT name FROM pragma_table_info('${table}')`).all() as { name: string }[]).map((c) => c.name));
  return columns.every((column) => present.has(column));
}

const text = (value: unknown): string => (typeof value === "string" ? value : "");

function jobPlaceholder(row: Row, now: string): { data: string; status: string } {
  const status = TERMINAL_JOB_STATUSES.has(text(row.status)) ? text(row.status) : "error";
  return {
    status,
    data: JSON.stringify({
      id: row.id, chatId: row.chat_id, ...(row.user_id ? { userId: row.user_id } : {}), message: "", status,
      error: "Unreadable job data was quarantined during a database upgrade.", attempts: 0, createdAt: now, updatedAt: now,
    }),
  };
}

function chatPlaceholder(row: Row, now: string): string {
  return JSON.stringify({
    id: row.id, ...(row.owner_id ? { ownerId: row.owner_id } : {}), title: "Unreadable chat (quarantined)", titleSource: "default",
    messages: [], createdAt: text(row.created_at) || now, updatedAt: now,
  });
}

function notePlaceholder(row: Row, now: string, quarantineId: number): string {
  return JSON.stringify({
    id: row.id, ...(row.owner_id ? { ownerId: row.owner_id } : {}), ...(row.chat_id ? { chatId: row.chat_id } : {}),
    ...(row.workspace_id ? { workspaceId: row.workspace_id } : {}), scope: row.scope, title: "Unreadable note (quarantined)",
    content: `The stored text of this note could not be read. The original was kept in legacy_unreadable_rows (id ${quarantineId}).`,
    kind: "note", color: "#fef08a", position: { x: 0, y: 0 }, size: { width: 280, height: 220 }, author: "user",
    createdAt: text(row.created_at) || now, updatedAt: now, archived: Number(row.archived) !== 0, version: Number(row.version) || 1,
  });
}

export function quarantineUnreadableJsonRows(db: DatabaseSync, now = new Date().toISOString()): QuarantinedRow[] {
  const specs = [
    { table: "jobs", columns: ["id", "chat_id", "user_id", "data", "status", "updated_at"], select: "id, chat_id, user_id, data, status" },
    { table: "chats", columns: ["id", "owner_id", "data", "created_at", "updated_at"], select: "id, owner_id, data, created_at" },
    { table: "notes", columns: ["id", "owner_id", "chat_id", "workspace_id", "scope", "data", "version", "archived", "created_at", "updated_at"],
      select: "id, owner_id, chat_id, workspace_id, scope, data, version, archived, created_at" },
  ].filter((spec) => hasTable(db, spec.table) && hasColumns(db, spec.table, spec.columns));
  const bad = specs.map((spec) => ({ spec, rows: db.prepare(`SELECT ${spec.select} FROM ${spec.table} WHERE NOT json_valid(data)`).all() as Row[] }))
    .filter((entry) => entry.rows.length);
  if (!bad.length) return [];
  const done: QuarantinedRow[] = [];
  db.exec("BEGIN IMMEDIATE");
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS legacy_unreadable_rows (
      id INTEGER PRIMARY KEY AUTOINCREMENT, source_table TEXT NOT NULL, row_id TEXT NOT NULL, reason TEXT NOT NULL,
      original_status TEXT, raw_data TEXT NOT NULL, quarantined_at TEXT NOT NULL
    )`);
    const keep = db.prepare("INSERT INTO legacy_unreadable_rows (source_table, row_id, reason, original_status, raw_data, quarantined_at) VALUES (?,?,?,?,?,?)");
    for (const { spec, rows } of bad) {
      if (spec.table === "notes") db.exec(`DROP TRIGGER IF EXISTS ${NOTE_REPAIR_TRIGGER}`);
      for (const row of rows) {
        const id = Number(keep.run(spec.table, String(row.id), "data is not valid JSON", text(row.status) || null, text(row.data), now).lastInsertRowid);
        if (spec.table === "jobs") {
          const next = jobPlaceholder(row, now);
          db.prepare("UPDATE jobs SET data = ?, status = ?, updated_at = ? WHERE id = ?").run(next.data, next.status, now, String(row.id));
        } else if (spec.table === "chats") {
          db.prepare("UPDATE chats SET data = ?, updated_at = ? WHERE id = ?").run(chatPlaceholder(row, now), now, String(row.id));
        } else {
          db.prepare("UPDATE notes SET data = ?, updated_at = ? WHERE id = ?").run(notePlaceholder(row, now, id), now, String(row.id));
        }
        done.push({ table: spec.table, rowId: String(row.id), quarantineId: id });
      }
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  return done;
}

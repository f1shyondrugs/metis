import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test, { after } from "node:test";

const root = mkdtempSync(path.join(os.tmpdir(), "metis-legacy-json-"));
after(() => rmSync(root, { recursive: true, force: true }));
const repo = path.resolve(import.meta.dirname, "..");
const stamp = "2026-01-01T00:00:00.000Z";
const EXPRESSION_INDEXES = ["jobs_subchat_parent", "chats_pending_queue", "chats_share_id", "notes_hierarchy_parent", "notes_hierarchy_project"];

/** Runs the real startup path (getDatabase) in a fresh process against one database file. */
function startServerSchema(dataDir: string): { status: number | null; out: string } {
  const script = path.join(root, "start-schema.mts");
  writeFileSync(script, `const { getDatabase } = await import(${JSON.stringify(path.join(repo, "server/db/sqlite.ts"))});
const db = getDatabase();
const names = db.prepare("SELECT name FROM sqlite_master WHERE type='index'").all().map((row) => row.name);
console.log("INDEXES=" + JSON.stringify(names));\n`);
  const run = spawnSync(process.execPath, ["--import", "tsx", script], {
    cwd: repo, encoding: "utf8", timeout: 120_000,
    env: { ...process.env, CHAT_DATA_DIR: dataDir, CHAT_DB_PATH: path.join(dataDir, "chat.sqlite"), NODE_NO_WARNINGS: "1" },
  });
  return { status: run.status, out: `${run.stdout}\n${run.stderr}` };
}

/** Builds the state an older release leaves behind: current tables, none of the JSON expression indexes, bad rows. */
function seedLegacyDatabase(name: string): string {
  const dataDir = path.join(root, name);
  assert.equal(startServerSchema(dataDir).status, 0);
  const db = new DatabaseSync(path.join(dataDir, "chat.sqlite"));
  for (const index of EXPRESSION_INDEXES) db.exec(`DROP INDEX IF EXISTS ${index}`);
  db.exec("DROP TRIGGER IF EXISTS metis_subchat_origin; PRAGMA foreign_keys = OFF");
  db.prepare("INSERT INTO chats(id, owner_id, data, created_at, updated_at) VALUES (?,?,?,?,?)").run("chat-ok", "u", JSON.stringify({ id: "chat-ok", title: "Healthy", messages: [] }), stamp, stamp);
  db.prepare("INSERT INTO chats(id, owner_id, data, created_at, updated_at) VALUES (?,?,?,?,?)").run("chat-bad", "u", "{\"id\":\"chat-bad\",\"title\":\"cut off", stamp, stamp);
  db.prepare("INSERT INTO jobs(id, chat_id, user_id, data, status, updated_at) VALUES (?,?,?,?,?,?)").run("job-ok", "chat-ok", "u", JSON.stringify({ id: "job-ok", chatId: "chat-ok", status: "queued" }), "queued", stamp);
  db.prepare("INSERT INTO jobs(id, chat_id, user_id, data, status, updated_at) VALUES (?,?,?,?,?,?)").run("job-bad", "chat-ok", "u", "{not-json", "queued", stamp);
  db.prepare("INSERT INTO notes(id, owner_id, scope, data, version, archived, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)").run("note-ok", "u", "global", JSON.stringify({ id: "note-ok", title: "Healthy", content: "x" }), 3, 0, stamp, stamp);
  db.prepare("INSERT INTO notes(id, owner_id, scope, data, version, archived, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)").run("note-bad", "u", "global", "not json at all", 7, 1, stamp, stamp);
  db.close();
  return dataDir;
}

test("an unguarded JSON expression index cannot be built over an unreadable row (the cause)", () => {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE t(id TEXT, data TEXT); INSERT INTO t VALUES ('a','{broken')");
  assert.throws(() => db.exec("CREATE INDEX i ON t(json_extract(data, '$.parentChatId'))"), /malformed JSON/);
});

test("a legacy database with unreadable job, chat and note rows upgrades instead of failing to start", () => {
  const dataDir = seedLegacyDatabase("legacy-upgrade");
  const started = startServerSchema(dataDir);
  assert.equal(started.status, 0, started.out);
  assert.match(started.out, /quarantined 3 row\(s\)/);
  for (const index of EXPRESSION_INDEXES) assert.ok(started.out.includes(index), `${index} was rebuilt`);

  const db = new DatabaseSync(path.join(dataDir, "chat.sqlite"));
  const kept = db.prepare("SELECT source_table, row_id, raw_data, original_status FROM legacy_unreadable_rows ORDER BY source_table").all() as { source_table: string; row_id: string; raw_data: string; original_status: string | null }[];
  assert.deepEqual(kept.map((row) => [row.source_table, row.row_id]), [["chats", "chat-bad"], ["jobs", "job-bad"], ["notes", "note-bad"]]);
  assert.equal(kept[0].raw_data, "{\"id\":\"chat-bad\",\"title\":\"cut off", "the original text is preserved byte for byte");
  assert.equal(kept[1].raw_data, "{not-json");
  assert.equal(kept[1].original_status, "queued");

  const job = db.prepare("SELECT status, data FROM jobs WHERE id='job-bad'").get() as { status: string; data: string };
  assert.equal(job.status, "error", "an unreadable queued job is failed, never run");
  assert.match(JSON.parse(job.data).error, /quarantined/);
  assert.equal((db.prepare("SELECT status FROM jobs WHERE id='job-ok'").get() as { status: string }).status, "queued", "healthy jobs are untouched");
  assert.equal(JSON.parse((db.prepare("SELECT data FROM chats WHERE id='chat-bad'").get() as { data: string }).data).title, "Unreadable chat (quarantined)");
  const note = db.prepare("SELECT data, archived, version FROM notes WHERE id='note-bad'").get() as { data: string; archived: number; version: number };
  assert.equal(JSON.parse(note.data).archived, true, "an archived note stays archived");
  assert.equal(note.version, 7);
  assert.equal((db.prepare("SELECT data FROM chats WHERE id='chat-ok'").get() as { data: string }).data, JSON.stringify({ id: "chat-ok", title: "Healthy", messages: [] }));
  assert.equal((db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE type='trigger' AND name='note_shares_invalidate_root'").get() as { n: number }).n, 1, "the trigger dropped for the repair is re-created");
  assert.equal(db.prepare("SELECT count(*) AS n FROM jobs WHERE NOT json_valid(data)").get()?.n, 0);
  db.close();
});

test("the upgrade is idempotent: a restart quarantines nothing again and keeps the first copy", () => {
  const dataDir = seedLegacyDatabase("legacy-restart");
  assert.equal(startServerSchema(dataDir).status, 0);
  const second = startServerSchema(dataDir);
  assert.equal(second.status, 0, second.out);
  assert.doesNotMatch(second.out, /quarantined/);
  const db = new DatabaseSync(path.join(dataDir, "chat.sqlite"));
  assert.equal((db.prepare("SELECT count(*) AS n FROM legacy_unreadable_rows").get() as { n: number }).n, 3);
  db.close();
});

test("a healthy database never creates the quarantine table", () => {
  const dataDir = path.join(root, "healthy");
  assert.equal(startServerSchema(dataDir).status, 0);
  assert.equal(startServerSchema(dataDir).status, 0);
  const db = new DatabaseSync(path.join(dataDir, "chat.sqlite"));
  assert.equal((db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name='legacy_unreadable_rows'").get() as { n: number }).n, 0);
  db.close();
});

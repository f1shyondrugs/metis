import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";

for (const legacy of [true,false]) test(legacy ? "pre-role SQLite bootstraps only the original owner" : "explicit roles survive reopening without inference", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(),"metis-role-migration-"));
  const file = path.join(dir,"fixture.sqlite");
  const env = {...process.env, AI_CHAT_ROOT:dir, AI_CHAT_INSTALL_DIR:dir, CHAT_DATA_DIR:dir, CHAT_DB_PATH:file,
    AGENT_CWD:dir, AI_CHAT_MCP_STATE_DIR:path.join(dir,"mcp"), METIS_AI_ADMIN_USERNAMES:"first,second"};
  const open = () => execFileSync(process.execPath,["--import","tsx","--input-type=commonjs","-e",
    "require('./server/db/sqlite.ts').getDatabase().close()"],{env,stdio:"pipe"});
  try {
    let db = new DatabaseSync(file);
    db.exec(`CREATE TABLE users(id TEXT PRIMARY KEY, username TEXT UNIQUE COLLATE NOCASE,password_hash TEXT,created_at TEXT${legacy ? "" : ",is_admin INTEGER NOT NULL DEFAULT 0"});
      INSERT INTO users VALUES('a','first','unused','1'${legacy ? "" : ",0"});
      INSERT INTO users VALUES('b','second','unused','2'${legacy ? "" : ",1"});`);
    db.close(); open();
    db = new DatabaseSync(file);
    const roles = () => db.prepare("SELECT is_admin,privileged_mapping FROM users ORDER BY id").all().map(row=>[row.is_admin,row.privileged_mapping]);
    assert.deepEqual(roles(),legacy ? [[1,1],[0,0]] : [[0,0],[1,1]]);
    db.exec("UPDATE users SET is_admin=1-is_admin"); db.close(); open();
    db = new DatabaseSync(file);
    assert.deepEqual(roles(),legacy ? [[0,1],[1,0]] : [[1,0],[0,1]]);
    db.close();
  } finally { rmSync(dir,{recursive:true,force:true}); }
});

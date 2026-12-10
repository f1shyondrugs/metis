import { ensureSubchatEdges } from "./subchat-edges";
import { quarantineUnreadableJsonRows } from "./legacy-json-quarantine";
import { DatabaseSync } from "node:sqlite";
import { instrumentDatabase } from "../runtime/runtime-performance";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { config } from "@/server/runtime/config";
import { CHAT_PAGE_SCHEMA } from "@/server/chats/chat-page-store";
import { CHAT_SEARCH_SCHEMA } from "@/server/chats/chat-search-store";
import { BRAIN_LINK_SCHEMA } from "@/server/notebooks/brain-link-schema";
import { NOTE_PROJECT_DELETE_TRIGGER_SQL } from "@/server/notebooks/note-hierarchy-schema";
import { NOTIFICATION_SCHEMA } from "@/server/account/notification-schema";

const dataDir = config.dataDir;
export const databasePath = config.databasePath;

let database: DatabaseSync | undefined;

function json<T>(file: string, fallback: T): T {
  try {
    return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as T) : fallback;
  } catch {
    return fallback;
  }
}

function atomicJson(file: string, value: unknown) {
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.migration`;
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  renameSync(tmp, file);
}

function syncLegacyMemories(db: DatabaseSync, memoriesPath: string, ownerId?: string) {
  const insertMemory = db.prepare(
    "INSERT OR IGNORE INTO memories (id, owner_id, data, updated_at) VALUES (?, ?, ?, ?)",
  );
  for (const memory of json<Array<Record<string, unknown>>>(memoriesPath, [])) {
    if (typeof memory.id === "string") {
      insertMemory.run(
        memory.id,
        ownerId ?? null,
        JSON.stringify(memory),
        typeof memory.updatedAt === "string" ? memory.updatedAt : new Date().toISOString(),
      );
    }
  }
}

function migrateLegacy(db: DatabaseSync) {
  const hasMigration = db.prepare("SELECT value FROM meta WHERE key = 'json_migrated'").get();
  const userCount = Number((db.prepare("SELECT COUNT(*) as count FROM users").get() as { count: number }).count);
  const ownerMigration = db.prepare("SELECT value FROM meta WHERE key = 'legacy_owner_assigned'").get();
  const usersPath = path.join(dataDir, "users.json");
  const sessionsPath = path.join(dataDir, "sessions.json");
  const chatsDir = path.join(dataDir, "chats");
  const memoriesPath = path.join(dataDir, "memories.json");
  const settingsPath = path.join(dataDir, "settings.json");
  if (hasMigration && userCount > 0 && ownerMigration) {
    // SQLite is canonical after migration. Do not re-import the legacy JSON
    // snapshot on every process initialization, otherwise deleted memories
    // would be resurrected on the next reload.
    return;
  }

  const users = json<Array<{ id: string; username: string; passwordHash: string; createdAt: string }>>(
    usersPath,
    [],
  );
  // Fresh installs have no users.json. Do not invent a login from CHAT_PASSWORD;
  // that secret is leftover shared-password config, and first-run uses the wizard.
  const initialUser = users[0] || (db.prepare(
    "SELECT id, username, password_hash as passwordHash, created_at as createdAt FROM users ORDER BY created_at ASC LIMIT 1",
  ).get() as { id: string; username: string; passwordHash: string; createdAt: string } | undefined);
  const insertUser = db.prepare(
    "INSERT OR IGNORE INTO users (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)",
  );
  for (const user of users) {
    insertUser.run(user.id, user.username, user.passwordHash, user.createdAt);
  }
  const sessions = json<Array<{ tokenHash: string; userId: string; expiresAt: string }>>(
    sessionsPath,
    [],
  );
  const insertSession = db.prepare(
    "INSERT OR IGNORE INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)",
  );
  for (const session of sessions) {
    insertSession.run(session.tokenHash, session.userId, session.expiresAt);
  }

  const index = json<Array<Record<string, unknown>>>(path.join(chatsDir, "index.json"), []);
  const insertChat = db.prepare(
    "INSERT OR IGNORE INTO chats (id, owner_id, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
  );
  for (const entry of index) {
    if (typeof entry.id !== "string") continue;
    const file = path.join(chatsDir, `${entry.id}.json`);
    const chat = json<Record<string, unknown> | null>(file, null);
    if (!chat) continue;
    const ownerId =
      typeof chat.ownerId === "string"
        ? chat.ownerId
        : typeof entry.ownerId === "string"
          ? entry.ownerId
          : initialUser?.id;
    if (ownerId && !chat.ownerId) chat.ownerId = ownerId;
    const createdAt =
      typeof chat.createdAt === "string" ? chat.createdAt : new Date().toISOString();
    const updatedAt =
      typeof chat.updatedAt === "string" ? chat.updatedAt : createdAt;
    insertChat.run(String(chat.id), typeof ownerId === "string" ? ownerId : null, JSON.stringify(chat), createdAt, updatedAt);
  }

  const ownerId = (db.prepare("SELECT id FROM users ORDER BY created_at ASC LIMIT 1").get() as { id?: string } | undefined)?.id;
  syncLegacyMemories(db, memoriesPath, ownerId);
  const settings = json<Record<string, unknown>>(settingsPath, {});
  db.prepare("INSERT OR REPLACE INTO settings (key, owner_id, data) VALUES (?, ?, ?)").run(
    ownerId ? `global:${ownerId}` : "global",
    ownerId ?? null,
    JSON.stringify(settings),
  );
  if (ownerId && !db.prepare("SELECT value FROM meta WHERE key = 'legacy_owner_assigned'").get()) {
    const legacyChats = db.prepare("SELECT id, data FROM chats WHERE owner_id IS NULL").all() as Array<{ id: string; data: string }>;
    const assign = db.prepare("UPDATE chats SET owner_id = ?, data = ? WHERE id = ?");
    for (const row of legacyChats) {
      try {
        const chat = JSON.parse(row.data) as Record<string, unknown>;
        chat.ownerId = ownerId;
        assign.run(ownerId, JSON.stringify(chat), row.id);
      } catch {
        assign.run(ownerId, row.data, row.id);
      }
    }
    db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('legacy_owner_assigned', '1')").run();
  }
  if (ownerId) {
    db.prepare("UPDATE memories SET owner_id = ? WHERE owner_id IS NULL").run(ownerId);
    db.prepare("UPDATE settings SET owner_id = ? WHERE owner_id IS NULL").run(ownerId);
  }
  db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('json_migrated', '1')").run();

  // Keep a readable backup marker so operators can verify that migration happened.
  const marker = path.join(dataDir, "sqlite-migration.json");
  if (!existsSync(marker)) {
    atomicJson(marker, { migratedAt: new Date().toISOString(), databasePath });
  }
}

export function getDatabase(): DatabaseSync {
  if (database) return database;
  try {
    return initializeDatabase();
  } catch (error) {
    // A failed upgrade must stay a failed upgrade: never hand a half-initialized handle to the next caller.
    const failed = database as DatabaseSync | undefined;
    database = undefined;
    try { failed?.close(); } catch { /* already closed */ }
    throw error;
  }
}

function initializeDatabase(): DatabaseSync {
  mkdirSync(path.dirname(databasePath), { recursive: true });
  database = instrumentDatabase(new DatabaseSync(databasePath, { timeout: 10_000 }));
  const quarantined = quarantineUnreadableJsonRows(database);
  if (quarantined.length) {
    console.warn(`[metis-db] quarantined ${quarantined.length} row(s) with unreadable JSON before the schema upgrade; originals are kept in legacy_unreadable_rows: ${quarantined.map((row) => `${row.table}:${row.rowId}#${row.quarantineId}`).join(", ")}`);
  }
  const legacyWithoutRoles = !database.prepare("SELECT 1 FROM pragma_table_info('users') WHERE name='is_admin'").get();
  database.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    PRAGMA temp_store = MEMORY;
    PRAGMA cache_size = -32768;
    PRAGMA busy_timeout = 10000;
    PRAGMA wal_autocheckpoint = 1000;
    PRAGMA journal_size_limit = 67108864;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL,
      is_admin INTEGER NOT NULL DEFAULT 0 CHECK (is_admin IN (0, 1))
    );
    CREATE TABLE IF NOT EXISTS user_workspace_access (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      workspace_root TEXT NOT NULL,
      os_username TEXT,
      uid INTEGER,
      gid INTEGER,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS user_workspace_access_root
      ON user_workspace_access(workspace_root);
    CREATE TABLE IF NOT EXISTS user_model_permissions (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      model_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (user_id, model_id)
    );
    CREATE INDEX IF NOT EXISTS user_model_permissions_model
      ON user_model_permissions(model_id);
    CREATE TABLE IF NOT EXISTS provider_connections (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      provider_key TEXT NOT NULL,
      slug TEXT NOT NULL,
      label TEXT NOT NULL,
      auth_type TEXT NOT NULL,
      base_url TEXT,
      config TEXT NOT NULL DEFAULT '{}',
      secret_blob TEXT,
      enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
      last_checked_at TEXT,
      last_error TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(owner_id, slug)
    );
    CREATE INDEX IF NOT EXISTS provider_connections_owner
      ON provider_connections(owner_id, enabled, provider_key);
    CREATE TABLE IF NOT EXISTS provider_models (
      connection_id TEXT NOT NULL REFERENCES provider_connections(id) ON DELETE CASCADE,
      canonical_id TEXT NOT NULL,
      display_name TEXT NOT NULL,
      description TEXT,
      capabilities TEXT NOT NULL DEFAULT '{}',
      discovered_at TEXT NOT NULL,
      PRIMARY KEY (connection_id, canonical_id)
    );
    CREATE INDEX IF NOT EXISTS provider_models_connection
      ON provider_models(connection_id, discovered_at DESC);
    CREATE TABLE IF NOT EXISTS claude_quota_resets (
      connection_id TEXT NOT NULL REFERENCES provider_connections(id) ON DELETE CASCADE,
      label TEXT NOT NULL,
      resets_at TEXT NOT NULL,
      PRIMARY KEY (connection_id, label)
    );
    CREATE TABLE IF NOT EXISTS usage_display_preferences (
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      provider_key TEXT NOT NULL,
      window_label TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (owner_id, provider_key)
    );
    CREATE TABLE IF NOT EXISTS provider_oauth_flows (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      connection_id TEXT NOT NULL REFERENCES provider_connections(id) ON DELETE CASCADE,
      provider_key TEXT NOT NULL,
      status TEXT NOT NULL,
      auth_url TEXT,
      instructions TEXT,
      manual_code TEXT,
      error TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS provider_oauth_flows_owner
      ON provider_oauth_flows(owner_id, updated_at DESC);
    CREATE TABLE IF NOT EXISTS model_chains (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      data TEXT NOT NULL,
      version INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS model_chains_owner ON model_chains(owner_id, created_at);
    CREATE TABLE IF NOT EXISTS chat_model_chains (
      chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      chain_id TEXT NOT NULL REFERENCES model_chains(id) ON DELETE CASCADE,
      PRIMARY KEY(chat_id, owner_id)
    );
    CREATE TABLE IF NOT EXISTS account_profiles (
      owner_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      data TEXT NOT NULL,
      share_id TEXT UNIQUE
    );
    CREATE TABLE IF NOT EXISTS account_profile_handles (
      handle TEXT PRIMARY KEY COLLATE NOCASE CHECK(length(handle) BETWEEN 3 AND 32 AND handle = lower(handle)),
      owner_id TEXT NOT NULL UNIQUE REFERENCES account_profiles(owner_id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS profile_avatars (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      size INTEGER NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS profile_avatars_owner ON profile_avatars(owner_id);
    CREATE TABLE IF NOT EXISTS profile_banners (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      mime_type TEXT NOT NULL,
      size INTEGER NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS profile_banners_owner ON profile_banners(owner_id);
    CREATE TABLE IF NOT EXISTS account_usage (
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      message_id TEXT NOT NULL,
      model_id TEXT NOT NULL,
      provider_id TEXT NOT NULL,
      completed_at TEXT NOT NULL,
      input_tokens INTEGER,
      output_tokens INTEGER,
      total_tokens INTEGER,
      cost_usd REAL,
      PRIMARY KEY (owner_id, message_id)
    );
    CREATE INDEX IF NOT EXISTS account_usage_owner_time ON account_usage(owner_id, completed_at);
    CREATE TABLE IF NOT EXISTS account_usage_sync (
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      chat_id TEXT NOT NULL,
      revision TEXT NOT NULL,
      PRIMARY KEY (owner_id, chat_id)
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS chats (
      id TEXT PRIMARY KEY,
      owner_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      data TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS chat_title_revert_snapshots (
      id INTEGER PRIMARY KEY,
      chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
      turn_message_id TEXT NOT NULL,
      before_title TEXT NOT NULL,
      before_source TEXT,
      after_title TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS chat_title_revert_snapshots_chat
      ON chat_title_revert_snapshots(chat_id, id);
    CREATE TABLE IF NOT EXISTS deleted_chats (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      project_id TEXT,
      title TEXT NOT NULL,
      data TEXT NOT NULL,
      related_data TEXT NOT NULL DEFAULT '{}',
      deleted_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS deleted_chats_owner ON deleted_chats(owner_id, deleted_at DESC);
    CREATE INDEX IF NOT EXISTS deleted_chats_project ON deleted_chats(project_id, deleted_at DESC);
    ${CHAT_PAGE_SCHEMA}
    ${CHAT_SEARCH_SCHEMA}
    CREATE INDEX IF NOT EXISTS chats_owner_updated ON chats(owner_id, updated_at DESC);
    -- The worker checks this queue every second. Do not reparse every transcript.
    CREATE INDEX IF NOT EXISTS chats_pending_queue ON chats(updated_at)
      WHERE json_type(data, '$.queuedMessages') = 'array'
        AND json_array_length(json_extract(data, '$.queuedMessages')) > 0;
    CREATE INDEX IF NOT EXISTS chats_share_id ON chats(json_extract(data, '$.share.id'));
    CREATE TABLE IF NOT EXISTS queue_message_removals (
      chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
      message_id TEXT NOT NULL,
      PRIMARY KEY (chat_id, message_id)
    );
    CREATE TABLE IF NOT EXISTS tool_revert_snapshots (
      chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
      message_id TEXT NOT NULL,
      tool_id TEXT NOT NULL,
      path TEXT,
      before_text TEXT,
      after_text TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (chat_id, message_id, tool_id)
    );
    CREATE INDEX IF NOT EXISTS tool_revert_snapshots_chat
      ON tool_revert_snapshots(chat_id, message_id);
    CREATE TABLE IF NOT EXISTS memories (
      id TEXT PRIMARY KEY,
      owner_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      data TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      owner_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      data TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY,
      chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
      user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      data TEXT NOT NULL,
      status TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS jobs_status_created ON jobs(status, updated_at);
    CREATE TABLE IF NOT EXISTS run_context_notes (
      job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
      request_id TEXT NOT NULL,
      text TEXT NOT NULL,
      position INTEGER NOT NULL,
      offered_to_native INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY(job_id, request_id)
    );
    CREATE TRIGGER IF NOT EXISTS clear_finished_run_context
      AFTER UPDATE OF status ON jobs
      WHEN NEW.status IN ('completed','cancelled','error','interrupted')
      BEGIN DELETE FROM run_context_notes WHERE job_id = NEW.id; END;
    CREATE INDEX IF NOT EXISTS jobs_chat_owner ON jobs(chat_id, user_id);
    CREATE INDEX IF NOT EXISTS jobs_subchat_parent ON jobs(user_id, json_extract(data, '$.parentChatId'), chat_id)
      WHERE json_type(data, '$.parentJobId') = 'text' AND json_type(data, '$.subagentDedupeId') = 'text';
    CREATE TABLE IF NOT EXISTS subchat_message_events (
      message_id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      parent_chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
      child_chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
      content_hash TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS subchat_message_events_parent
      ON subchat_message_events(owner_id, parent_chat_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS subchat_message_events_child ON subchat_message_events(child_chat_id);
    CREATE INDEX IF NOT EXISTS subchat_message_events_parent_fk ON subchat_message_events(parent_chat_id);
    CREATE TABLE IF NOT EXISTS job_leases (
      job_id TEXT PRIMARY KEY REFERENCES jobs(id) ON DELETE CASCADE,
      worker_id TEXT NOT NULL,
      lease_token TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS job_leases_expiry
      ON job_leases(expires_at);
    CREATE TABLE IF NOT EXISTS capability_manifests (
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      run_id TEXT NOT NULL,
      attempt_id TEXT NOT NULL,
      manifest_json TEXT NOT NULL,
      manifest_hash TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (owner_id, run_id, attempt_id)
    );
    CREATE INDEX IF NOT EXISTS capability_manifests_run
      ON capability_manifests(owner_id, run_id, created_at DESC);
    CREATE TABLE IF NOT EXISTS automations (
      id TEXT PRIMARY KEY,
      icon TEXT,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
     project_id TEXT,
      name TEXT NOT NULL,
      prompt TEXT NOT NULL,
      mode_id TEXT,
      model_id TEXT,
      extended_model_id TEXT,
      creator TEXT NOT NULL DEFAULT 'user' CHECK (creator IN ('user', 'agent')),
      max_run_minutes INTEGER NOT NULL DEFAULT 1440,
      graph_json TEXT,
      model_params_json TEXT,
      extended_model_params_json TEXT,
      schedule_kind TEXT NOT NULL CHECK (schedule_kind IN ('once', 'interval')),
      schedule_value TEXT NOT NULL,
      timezone TEXT NOT NULL DEFAULT 'UTC',
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'completed', 'error')),
      next_run_at TEXT,
      last_run_at TEXT,
      last_error TEXT,
      claimed_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS automations_due
      ON automations(status, next_run_at, claimed_at);
    CREATE INDEX IF NOT EXISTS automations_owner
      ON automations(owner_id, status, updated_at DESC);
    CREATE TABLE IF NOT EXISTS automation_runs (
      id TEXT PRIMARY KEY,
      automation_id TEXT NOT NULL REFERENCES automations(id) ON DELETE CASCADE,
      job_id TEXT,
      chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
      status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'completed', 'error', 'cancelled')),
      trigger_type TEXT NOT NULL DEFAULT 'scheduled' CHECK (trigger_type IN ('scheduled', 'manual')),
      started_at TEXT,
      completed_at TEXT,
      result_preview TEXT,
      error TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS automation_runs_automation
      ON automation_runs(automation_id, created_at DESC);
    CREATE TABLE IF NOT EXISTS run_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
      chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
      user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      event TEXT NOT NULL,
      data TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS run_events_chat_id ON run_events(chat_id, id);
    CREATE INDEX IF NOT EXISTS run_events_chat_job_id ON run_events(chat_id, job_id, id);
    CREATE TABLE IF NOT EXISTS pending_questions (
      question_id TEXT PRIMARY KEY,
      chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
      user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      data TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS pending_approvals (
      id TEXT PRIMARY KEY,
      job_id TEXT,
      chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
      owner_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      status TEXT NOT NULL DEFAULT 'waiting_for_user'
        CHECK (status IN ('waiting_for_user', 'resolved')),
      title TEXT NOT NULL,
      command TEXT,
      files_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      heartbeat_at TEXT,
      resolved_at TEXT,
      decision TEXT,
      session_scope TEXT,
      version INTEGER NOT NULL DEFAULT 1
    );
    CREATE INDEX IF NOT EXISTS pending_approvals_chat_status
      ON pending_approvals(chat_id, status, created_at DESC);
    CREATE INDEX IF NOT EXISTS pending_approvals_job_status
      ON pending_approvals(job_id, status);
    CREATE TABLE IF NOT EXISTS idempotency_keys (
      scope TEXT NOT NULL,
      key TEXT NOT NULL,
      owner_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      chat_id TEXT REFERENCES chats(id) ON DELETE CASCADE,
      response TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (scope, key)
    );
    CREATE INDEX IF NOT EXISTS idempotency_keys_owner
      ON idempotency_keys(owner_id, chat_id, updated_at DESC);
    CREATE TABLE IF NOT EXISTS notes (
      id TEXT PRIMARY KEY,
      owner_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      chat_id TEXT REFERENCES chats(id) ON DELETE CASCADE,
      workspace_id TEXT,
      scope TEXT NOT NULL CHECK (scope IN ('global', 'chat', 'workspace')),
      data TEXT NOT NULL,
      version INTEGER NOT NULL DEFAULT 1,
      archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS notes_scope
      ON notes(owner_id, scope, chat_id, workspace_id, archived, updated_at DESC);
    CREATE INDEX IF NOT EXISTS notes_hierarchy_parent
      ON notes(json_extract(data, '$.parentId'));
    CREATE INDEX IF NOT EXISTS notes_hierarchy_project
      ON notes(json_extract(data, '$.projectId'), archived, json_extract(data, '$.sortKey'));
    CREATE TABLE IF NOT EXISTS note_shares (
      note_id TEXT PRIMARY KEY REFERENCES notes(id) ON DELETE CASCADE,
      token TEXT NOT NULL UNIQUE,
      creator_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      root_project_id TEXT,
      root_owner_id TEXT,
      created_at TEXT NOT NULL
    );
    CREATE TRIGGER IF NOT EXISTS note_shares_invalidate_root
      AFTER UPDATE ON notes
      WHEN NEW.archived != 0
        OR json_extract(NEW.data, '$.kind') = 'learned_fact'
        OR json_extract(NEW.data, '$.projectId') IS NOT json_extract(OLD.data, '$.projectId')
        OR NEW.owner_id IS NOT OLD.owner_id
      BEGIN
        DELETE FROM note_shares WHERE note_id = NEW.id;
      END;
    CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    owner_id TEXT REFERENCES users(id) ON DELETE CASCADE,
    data TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS projects_owner ON projects(owner_id, updated_at DESC);
  CREATE TABLE IF NOT EXISTS project_agent_rules (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('rule', 'decision')),
    content TEXT NOT NULL,
    archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
    version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
    last_changed_by TEXT NOT NULL CHECK (last_changed_by IN ('user', 'agent')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS project_agent_rules_by_project ON project_agent_rules(project_id, archived, created_at, id);
  ${NOTE_PROJECT_DELETE_TRIGGER_SQL}
  ${BRAIN_LINK_SCHEMA}
  CREATE TABLE IF NOT EXISTS project_members (
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL, PRIMARY KEY(project_id,user_id)
  );
  CREATE INDEX IF NOT EXISTS project_members_user ON project_members(user_id,project_id);
  CREATE TABLE IF NOT EXISTS project_invitations (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    inviter_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    invitee_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    status TEXT NOT NULL CHECK(status IN ('pending','accepted','declined','revoked')),
    created_at TEXT NOT NULL, responded_at TEXT
  );
  CREATE UNIQUE INDEX IF NOT EXISTS project_invite_pending ON project_invitations(project_id,invitee_id) WHERE status='pending';
  CREATE INDEX IF NOT EXISTS project_invite_recipient ON project_invitations(invitee_id,status);
  CREATE TABLE IF NOT EXISTS project_user_settings (
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    data TEXT NOT NULL, PRIMARY KEY(project_id,user_id)
  );
  CREATE TABLE IF NOT EXISTS chat_user_settings (
    chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    data TEXT NOT NULL, PRIMARY KEY(chat_id,user_id)
  );
  CREATE TABLE IF NOT EXISTS chat_draft_attachment_previews (
    chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    attachments TEXT NOT NULL, PRIMARY KEY(chat_id,user_id)
  );
  CREATE TABLE IF NOT EXISTS notification_reads (
    notification_id TEXT NOT NULL, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    read_at TEXT NOT NULL, PRIMARY KEY(notification_id,user_id)
  );
  CREATE TABLE IF NOT EXISTS notification_context (
    notification_id TEXT PRIMARY KEY, kind TEXT NOT NULL,
    project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
    invitation_id TEXT REFERENCES project_invitations(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS team_presets (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    data TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS team_presets_owner ON team_presets(owner_id, updated_at DESC);
  CREATE TABLE IF NOT EXISTS team_preset_generations (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
    job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    data TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS team_preset_generations_owner ON team_preset_generations(owner_id, created_at DESC);
  CREATE TABLE IF NOT EXISTS project_agents (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    owner_id TEXT REFERENCES users(id) ON DELETE CASCADE,
    chat_id TEXT NOT NULL UNIQUE REFERENCES chats(id) ON DELETE CASCADE,
    data TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS project_agents_project ON project_agents(project_id, updated_at DESC);
  CREATE TABLE IF NOT EXISTS project_handoffs (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    owner_id TEXT REFERENCES users(id) ON DELETE CASCADE,
    data TEXT NOT NULL,
    status TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS project_handoffs_project ON project_handoffs(project_id, updated_at DESC);
  CREATE TABLE IF NOT EXISTS project_files (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    owner_id TEXT REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    mime_type TEXT,
    data TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS project_files_project ON project_files(project_id, created_at DESC);
  CREATE TABLE IF NOT EXISTS note_activities (
      id TEXT PRIMARY KEY,
      note_id TEXT NOT NULL,
      owner_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      chat_id TEXT REFERENCES chats(id) ON DELETE CASCADE,
      data TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS note_activities_note
      ON note_activities(note_id, created_at DESC);
    CREATE TABLE IF NOT EXISTS session_snapshots (
      id TEXT PRIMARY KEY,
      chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
      owner_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      schema_version INTEGER NOT NULL,
      checkpoint TEXT NOT NULL,
      data TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS session_snapshots_chat
      ON session_snapshots(chat_id, owner_id, updated_at DESC);
    CREATE TABLE IF NOT EXISTS voice_jobs (
      id TEXT PRIMARY KEY,
      owner_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      chat_id TEXT REFERENCES chats(id) ON DELETE CASCADE,
      status TEXT NOT NULL,
      data TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS voice_jobs_owner
      ON voice_jobs(owner_id, chat_id, updated_at DESC);
    CREATE TABLE IF NOT EXISTS remote_clients (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'offline',
      os TEXT,
      architecture TEXT,
      version TEXT,
      hostname TEXT,
      address TEXT,
      capabilities TEXT NOT NULL DEFAULT '[]',
      policy TEXT NOT NULL DEFAULT '{"mode":"approval_required","allowlist":[]}',
      permission_mode TEXT NOT NULL DEFAULT 'user' CHECK (permission_mode IN ('user', 'admin')),
      last_seen_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      revoked_at TEXT
    );
    CREATE INDEX IF NOT EXISTS remote_clients_owner
      ON remote_clients(owner_id, revoked_at, updated_at DESC);
    CREATE TABLE IF NOT EXISTS remote_client_credentials (
      id TEXT PRIMARY KEY,
      client_id TEXT NOT NULL REFERENCES remote_clients(id) ON DELETE CASCADE,
      secret_hash TEXT NOT NULL,
      created_at TEXT NOT NULL,
      last_used_at TEXT,
      revoked_at TEXT
    );
    CREATE INDEX IF NOT EXISTS remote_client_credentials_client
      ON remote_client_credentials(client_id, revoked_at);
    CREATE TABLE IF NOT EXISTS remote_enrollment_tokens (
      token_hash TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      used_at TEXT,
      permission_mode TEXT NOT NULL DEFAULT 'user' CHECK (permission_mode IN ('user', 'admin'))
    );
    CREATE INDEX IF NOT EXISTS remote_enrollment_tokens_owner
      ON remote_enrollment_tokens(owner_id, expires_at);
    CREATE TABLE IF NOT EXISTS remote_audit (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      client_id TEXT REFERENCES remote_clients(id) ON DELETE SET NULL,
      source TEXT NOT NULL,
      action TEXT NOT NULL,
      request_data TEXT NOT NULL DEFAULT '{}',
      result_data TEXT NOT NULL DEFAULT '{}',
      status TEXT NOT NULL,
      error TEXT,
      duration_ms INTEGER,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS remote_audit_owner
      ON remote_audit(owner_id, created_at DESC);
    CREATE TABLE IF NOT EXISTS remote_approval_requests (
      id TEXT PRIMARY KEY,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      client_id TEXT NOT NULL REFERENCES remote_clients(id) ON DELETE CASCADE,
      action TEXT NOT NULL,
      args_hash TEXT NOT NULL,
      request_data TEXT NOT NULL DEFAULT '{}',
      source TEXT NOT NULL,
      run_id TEXT,
      tool_call_id TEXT,
      expires_at TEXT NOT NULL,
      approved_at TEXT,
      consumed_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS remote_approval_requests_owner
      ON remote_approval_requests(owner_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS remote_approval_requests_lookup
      ON remote_approval_requests(owner_id, client_id, action, args_hash, expires_at);
    CREATE TABLE IF NOT EXISTS browser_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      owner_id TEXT NOT NULL,
      chat_id TEXT NOT NULL,
      url TEXT NOT NULL,
      title TEXT,
      ts INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS browser_history_chat
      ON browser_history(owner_id, chat_id, ts DESC);
  `);
  for (const statement of [
    "ALTER TABLE note_shares ADD COLUMN active INTEGER NOT NULL DEFAULT 1",
    "ALTER TABLE note_shares ADD COLUMN password_hash TEXT",
    "ALTER TABLE note_shares ADD COLUMN access_key TEXT",
    "ALTER TABLE note_shares ADD COLUMN preview_json TEXT",
    "ALTER TABLE account_usage ADD COLUMN context_window INTEGER",
    "ALTER TABLE account_usage ADD COLUMN reasoning_effort TEXT",
    "ALTER TABLE account_usage ADD COLUMN speed_mode TEXT",
    "ALTER TABLE account_usage ADD COLUMN cached_input_tokens INTEGER",
    "ALTER TABLE account_usage ADD COLUMN cache_write_input_tokens INTEGER",
    "ALTER TABLE memories ADD COLUMN owner_id TEXT REFERENCES users(id) ON DELETE CASCADE",
    "ALTER TABLE settings ADD COLUMN owner_id TEXT REFERENCES users(id) ON DELETE CASCADE",
    "ALTER TABLE provider_oauth_flows ADD COLUMN user_code TEXT",
    "ALTER TABLE pending_questions ADD COLUMN run_id TEXT",
    "ALTER TABLE pending_questions ADD COLUMN job_id TEXT",
    "ALTER TABLE pending_questions ADD COLUMN version INTEGER NOT NULL DEFAULT 1",
    "ALTER TABLE pending_questions ADD COLUMN expires_at TEXT",
    "ALTER TABLE pending_questions ADD COLUMN status TEXT NOT NULL DEFAULT 'waiting_for_user'",
    "ALTER TABLE pending_questions ADD COLUMN heartbeat_at TEXT",
    "ALTER TABLE automations ADD COLUMN icon TEXT",
    "ALTER TABLE automations ADD COLUMN mode_id TEXT",
    "ALTER TABLE automations ADD COLUMN model_id TEXT",
    "ALTER TABLE automations ADD COLUMN extended_model_id TEXT",
    "ALTER TABLE automations ADD COLUMN creator TEXT NOT NULL DEFAULT 'user'",
    "ALTER TABLE automations ADD COLUMN max_run_minutes INTEGER NOT NULL DEFAULT 1440",
    "ALTER TABLE automations ADD COLUMN graph_json TEXT",
    "ALTER TABLE automations ADD COLUMN model_params_json TEXT",
    "ALTER TABLE automations ADD COLUMN extended_model_params_json TEXT",
    "ALTER TABLE automations ADD COLUMN project_id TEXT",
    "ALTER TABLE automation_runs ADD COLUMN trigger_type TEXT NOT NULL DEFAULT 'scheduled'",
    "ALTER TABLE provider_models ADD COLUMN context_window INTEGER",
    "ALTER TABLE users ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE remote_clients ADD COLUMN permission_mode TEXT NOT NULL DEFAULT 'user'",
    "ALTER TABLE remote_enrollment_tokens ADD COLUMN permission_mode TEXT NOT NULL DEFAULT 'user'",
    "ALTER TABLE remote_audit ADD COLUMN result_data TEXT NOT NULL DEFAULT '{}'",
    "ALTER TABLE remote_audit ADD COLUMN duration_ms INTEGER",
    "ALTER TABLE automation_runs ADD COLUMN manual INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE automation_runs ADD COLUMN context_chat_id TEXT",
    "ALTER TABLE automations ADD COLUMN delete_after_completion INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE automation_runs ADD COLUMN delete_after_schedule TEXT",
    "ALTER TABLE chat_list ADD COLUMN agent_title_locked INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE chat_list ADD COLUMN queued_message_count INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE chat_list ADD COLUMN note_pins TEXT",
  ]) {
    try {
      database.exec(statement);
    } catch {
      // Columns already exist on databases created with the account-aware schema.
    }
  }
  database.exec(
    "CREATE INDEX IF NOT EXISTS pending_questions_status_expiry ON pending_questions(status, expires_at)",
  );
  database.exec(
    "CREATE INDEX IF NOT EXISTS pending_approvals_chat_status ON pending_approvals(chat_id, status, created_at DESC)",
  );
  database.exec(
    "CREATE INDEX IF NOT EXISTS pending_approvals_job_status ON pending_approvals(job_id, status)",
  );
  migrateLegacy(database);
  // Upgrade unanswered questions in place, including those published by an
  // older worker that is still running during a rolling application deploy.
  database.exec(
    "UPDATE pending_questions SET expires_at = NULL, data = json_remove(data, '$.expiresAt') WHERE status = 'waiting_for_user' AND expires_at IS NOT NULL AND json_valid(data)",
  );
  database.exec(`
    CREATE TABLE IF NOT EXISTS chat_list (
      id TEXT PRIMARY KEY REFERENCES chats(id) ON DELETE CASCADE,
      owner_id TEXT,
      title TEXT NOT NULL DEFAULT 'New chat',
      keywords TEXT,
      last_message_sent TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      agent_id TEXT,
      model_id TEXT,
      run_status TEXT,
      run_updated_at TEXT,
      queue_message TEXT,
      queued_message_count INTEGER NOT NULL DEFAULT 0,
      note_pins TEXT,
      pending_question TEXT,
      pending_approval TEXT,
      badge TEXT,
      pinned INTEGER NOT NULL DEFAULT 0,
      archived INTEGER NOT NULL DEFAULT 0,
      share TEXT,
      automation_run_id TEXT,
      incognito INTEGER NOT NULL DEFAULT 0,
      project_id TEXT,
      agent_title_locked INTEGER NOT NULL DEFAULT 0,
      expires_at TEXT
    );
    CREATE INDEX IF NOT EXISTS chat_list_owner_sidebar
      ON chat_list(owner_id, incognito, automation_run_id, archived, pinned, last_message_sent);
    CREATE TABLE IF NOT EXISTS chat_activity (
      chat_id TEXT PRIMARY KEY REFERENCES chats(id) ON DELETE CASCADE,
      revision INTEGER NOT NULL DEFAULT 0,
      read_revision INTEGER NOT NULL DEFAULT 0
    );
    INSERT OR IGNORE INTO chat_activity(chat_id, revision, read_revision)
      SELECT id, CASE WHEN json_extract(data, '$.badge') = 'blue' THEN 1 ELSE 0 END, 0 FROM chats
      WHERE NOT EXISTS (SELECT 1 FROM chat_activity WHERE chat_activity.chat_id=chats.id);
    CREATE TABLE IF NOT EXISTS chat_sync_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      chat_id TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('created', 'updated', 'deleted')),
      chat_updated_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS chat_sync_events_owner_id
      ON chat_sync_events(owner_id, id);
  `);
  database.exec(`
    INSERT OR REPLACE INTO chat_list (
      id, owner_id, title, keywords, last_message_sent, created_at, updated_at,
      agent_id, model_id, run_status, run_updated_at, queue_message, queued_message_count,
      pending_question, pending_approval, badge, pinned, archived, share,
      automation_run_id, incognito, project_id, agent_title_locked, expires_at
    )
    SELECT
      chats.id,
      chats.owner_id,
      COALESCE(json_extract(chats.data, '$.title'), 'New chat'),
      json_extract(chats.data, '$.keywords'),
      json_extract(chats.data, '$.lastMessageSent'),
      chats.created_at,
      chats.updated_at,
      json_extract(chats.data, '$.agentId'),
      json_extract(chats.data, '$.modelId'),
      json_extract(chats.data, '$.runStatus'),
      json_extract(chats.data, '$.runUpdatedAt'),
      json_extract(chats.data, '$.queueMessage'),
      CASE WHEN json_type(chats.data, '$.queuedMessages') = 'array'
        THEN json_array_length(json_extract(chats.data, '$.queuedMessages')) ELSE 0 END,
      json_extract(chats.data, '$.pendingQuestion'),
      json_extract(chats.data, '$.pendingApproval'),
      json_extract(chats.data, '$.badge'),
      CASE WHEN json_extract(chats.data, '$.pinned') IN (1, 'true', '1') THEN 1 ELSE 0 END,
      CASE WHEN json_extract(chats.data, '$.archived') IN (1, 'true', '1') THEN 1 ELSE 0 END,
      json_extract(chats.data, '$.share'),
      json_extract(chats.data, '$.automationRunId'),
      CASE WHEN json_extract(chats.data, '$.incognito') IN (1, 'true', '1') THEN 1 ELSE 0 END,
      json_extract(chats.data, '$.projectId'),
      CASE
        WHEN json_extract(chats.data, '$.agentTitleLocked') IN (1, 'true', '1') THEN 1
        WHEN json_type(chats.data, '$.agentTitleLocked') IS NULL
          AND json_extract(chats.data, '$.titleSource') = 'user' THEN 1
        ELSE 0
      END,
      json_extract(chats.data, '$.expiresAt')
    FROM chats
    WHERE NOT EXISTS (SELECT 1 FROM chat_list WHERE chat_list.id = chats.id);
  `);
  // NULL marks legacy rows, and also rows created by an older worker during a
  // rolling deploy. Each row is projected once rather than rescanned on reads.
  database.exec(`
    UPDATE chat_list SET note_pins = (
      SELECT json_object(
        'pinnedNoteIds', json_extract(chats.data, '$.sessionState.pinnedNoteIds'),
        'unpinnedGlobalNoteIds', json_extract(chats.data, '$.sessionState.unpinnedGlobalNoteIds'))
      FROM chats WHERE chats.id = chat_list.id
    ) WHERE note_pins IS NULL;
  `);
  // Existing queues are backfilled once; sidebar reads never parse full transcripts.
  const queueCountMigration = "chat_list_queued_message_count_v1";
  if (!database.prepare("SELECT 1 FROM meta WHERE key = ?").get(queueCountMigration)) {
    database.exec("BEGIN IMMEDIATE");
    try {
      if (!database.prepare("SELECT 1 FROM meta WHERE key = ?").get(queueCountMigration)) {
        database.exec(`
          UPDATE chat_list SET queued_message_count = COALESCE((
            SELECT CASE WHEN json_type(chats.data, '$.queuedMessages') = 'array'
              THEN json_array_length(json_extract(chats.data, '$.queuedMessages')) ELSE 0 END
            FROM chats WHERE chats.id = chat_list.id
          ), 0);
        `);
        database.prepare("INSERT INTO meta(key, value) VALUES (?, '1')").run(queueCountMigration);
      }
      database.exec("COMMIT");
    } catch (error) {
      database.exec("ROLLBACK");
      throw error;
    }
  }
  // This is a legacy backfill, not a per-worker startup reconciliation.
  // New/missing rows are already populated above; ordinary writes use syncChatList.
  const titleLockMigration = "chat_list_agent_title_lock_v1";
  if (!database.prepare("SELECT 1 FROM meta WHERE key = ?").get(titleLockMigration)) {
    database.exec("BEGIN IMMEDIATE");
    try {
      // Another worker may have completed the migration while we waited.
      if (!database.prepare("SELECT 1 FROM meta WHERE key = ?").get(titleLockMigration)) {
        database.exec(`
          UPDATE chat_list
          SET agent_title_locked = 1
          WHERE agent_title_locked = 0
            AND EXISTS (
              SELECT 1 FROM chats
              WHERE chats.id = chat_list.id
                AND json_type(chats.data, '$.agentTitleLocked') IS NULL
                AND json_extract(chats.data, '$.titleSource') = 'user'
            );
        `);
        database.prepare("INSERT INTO meta(key, value) VALUES (?, '1')").run(titleLockMigration);
      }
      database.exec("COMMIT");
    } catch (error) {
      database.exec("ROLLBACK");
      throw error;
    }
  }
  database.prepare(
    "INSERT OR IGNORE INTO meta (key, value) VALUES ('provider_connections_schema', '1')",
  ).run();
  database.prepare(
    `INSERT OR IGNORE INTO user_model_permissions (user_id, model_id, created_at)
     SELECT id, '*', ? FROM users`,
  ).run(new Date().toISOString());
  database.prepare(
    "INSERT OR IGNORE INTO meta (key, value) VALUES ('shared_context_schema', '2')",
  ).run();
  const accessTimestamp = new Date().toISOString();
  database.prepare(
    `INSERT OR IGNORE INTO user_workspace_access
       (user_id, workspace_root, created_at, updated_at)
     SELECT id, ?, ?, ? FROM users`,
  ).run(config.agentCwd, accessTimestamp, accessTimestamp);
  database.exec("BEGIN IMMEDIATE");
  try {
    if (!database.prepare("SELECT 1 FROM meta WHERE key='app_roles_v1'").get()) {
      // Preserve the preceding release's one bootstrap owner, not every sudo/root mapping.
      if (legacyWithoutRoles) database.exec(`UPDATE users SET is_admin=1
        WHERE NOT EXISTS (SELECT 1 FROM users WHERE is_admin=1)
          AND id=(SELECT id FROM users ORDER BY created_at, rowid LIMIT 1)`);
      database.exec(`
        ALTER TABLE users ADD COLUMN privileged_mapping INTEGER NOT NULL DEFAULT 0 CHECK(privileged_mapping IN (0,1));
        UPDATE users SET privileged_mapping=is_admin;
        INSERT INTO meta VALUES ('app_roles_v1','1');
      `);
    }
    database.exec(`
      CREATE TABLE IF NOT EXISTS retired_usernames(username TEXT PRIMARY KEY COLLATE NOCASE);
      INSERT OR IGNORE INTO retired_usernames(username) VALUES ('anonymous'),('global');
      -- A legacy users table may predate the NOCASE unique constraint.
      CREATE TRIGGER IF NOT EXISTS protect_login_collision BEFORE INSERT ON users
        WHEN EXISTS(SELECT 1 FROM users WHERE username=NEW.username COLLATE NOCASE AND id<>NEW.id)
        BEGIN SELECT RAISE(ABORT,'Username is already taken.'); END;
      CREATE TRIGGER IF NOT EXISTS protect_rename_collision BEFORE UPDATE OF username ON users
        WHEN EXISTS(SELECT 1 FROM users WHERE username=NEW.username COLLATE NOCASE AND id<>NEW.id)
        BEGIN SELECT RAISE(ABORT,'Username is already taken.'); END;
      CREATE TRIGGER IF NOT EXISTS protect_retired_login BEFORE INSERT ON users
        WHEN EXISTS(SELECT 1 FROM retired_usernames WHERE username=NEW.username)
        BEGIN SELECT RAISE(ABORT,'Username is retired.'); END;
      CREATE TRIGGER IF NOT EXISTS protect_retired_rename BEFORE UPDATE OF username ON users
        WHEN EXISTS(SELECT 1 FROM retired_usernames WHERE username=NEW.username)
        BEGIN SELECT RAISE(ABORT,'Username is retired.'); END;
      CREATE TRIGGER IF NOT EXISTS retire_previous_login AFTER UPDATE OF username ON users
        WHEN OLD.username <> NEW.username COLLATE NOCASE
        BEGIN INSERT OR IGNORE INTO retired_usernames VALUES(OLD.username); END;
      CREATE TRIGGER IF NOT EXISTS retire_deleted_login AFTER DELETE ON users
        BEGIN INSERT OR IGNORE INTO retired_usernames VALUES(OLD.username); END;
      CREATE TABLE IF NOT EXISTS account_admin_audit(
        actor_id TEXT, subject_id TEXT NOT NULL, action TEXT NOT NULL,
        changes TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      COMMIT;
    `);
  } catch (error) {
    database.exec("ROLLBACK");
    database.close();
    database = undefined;
    throw error;
  }
  database.exec(NOTIFICATION_SCHEMA);
  ensureSubchatEdges(database);
  return database;
}

export function isSqliteBusyError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return /database is locked|SQLITE_BUSY|SQLITE_LOCKED/i.test(message);
}

export function isSqliteForeignKeyError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return /FOREIGN KEY constraint failed/i.test(message);
}

export function withSqliteRetry<T>(fn: () => T, attempts = 8): T {
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return fn();
    } catch (error) {
      lastError = error;
      if (!isSqliteBusyError(error) || attempt === attempts) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.min(250, 20 * attempt));
    }
  }
  throw lastError;
}

export function transaction<T>(fn: () => T): T {
  return withSqliteRetry(() => {
    const db = getDatabase();
    if (db.isTransaction) {
      const name = `sp_${randomUUID().replaceAll("-", "")}`;
      db.exec(`SAVEPOINT ${name}`);
      try {
        const result = fn();
        db.exec(`RELEASE ${name}`);
        return result;
      } catch (error) {
        try {
          db.exec(`ROLLBACK TO ${name}`);
          db.exec(`RELEASE ${name}`);
        } catch {
          // Savepoint may already be gone after a connection-level rollback.
        }
        throw error;
      }
    }
    db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      db.exec("COMMIT");
      return result;
    } catch (error) {
      try {
        db.exec("ROLLBACK");
      } catch {
        // The connection may already have rolled back after a busy lock.
      }
      throw error;
    }
  });
}

export function parseData<T>(row: unknown): T | null {
  if (!row || typeof row !== "object" || !("data" in row)) return null;
  try {
    return JSON.parse(String((row as { data: unknown }).data)) as T;
  } catch {
    return null;
  }
}

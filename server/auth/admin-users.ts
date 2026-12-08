import { pbkdf2Sync, randomBytes, randomUUID } from "node:crypto";
import { ensureAllModelAccess } from "@/server/providers/model-access";
import { getDatabase, transaction } from "@/server/db/sqlite";
import { config } from "@/server/runtime/config";
import {
  adminUserCount,
  isHostAdmin,
  ensureUserAccess,
  getUserAccess,
  inferOsUsernameForWorkspace,
  resolveManagedWorkspaceRoot,
} from "@/server/auth/user-access";

export type AdminUserRecord = {
  id: string;
  username: string;
  createdAt: string;
  isAdmin: boolean;
  workspaceRoot: string;
  osUsername?: string;
};

type UserRow = {
  id: string;
  username: string;
  createdAt: string;
  isAdmin: number;
};

function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  return `${salt}:${pbkdf2Sync(password, salt, 120_000, 32, "sha256").toString("hex")}`;
}

function toRecord(row: UserRow): AdminUserRecord {
  const access = getUserAccess(row.id);
  return {
    id: row.id,
    username: row.username,
    createdAt: row.createdAt,
    isAdmin: Number(row.isAdmin) === 1,
    workspaceRoot: access.workspaceRoot,
    ...(access.osUsername ? { osUsername: access.osUsername } : {}),
  };
}

function userRow(id: string) {
  return getDatabase().prepare(
    `SELECT id, username, created_at AS createdAt, is_admin AS isAdmin
     FROM users WHERE id = ?`,
  ).get(id) as UserRow | undefined;
}

export function listAdminUsers(): AdminUserRecord[] {
  const rows = getDatabase().prepare(
    `SELECT id, username, created_at AS createdAt, is_admin AS isAdmin
     FROM users ORDER BY created_at ASC`,
  ).all() as UserRow[];
  return rows.map(toRecord);
}

export function createManagedUser(input: {
  username: string;
  password: string;
  workspaceRoot?: string;
  isAdmin?: boolean;
  privilegedMapping?: boolean;
  actorUserId?: string;
  osUsername?: string;
}) {
  const clean = input.username.trim();
  if (!/^[a-zA-Z0-9_.-]{3,64}$/.test(clean) || input.password.length < 8) {
    throw new Error("Invalid username or password too short.");
  }
  const db = getDatabase();
  return transaction(() => {
    if (input.actorUserId !== undefined && !isHostAdmin(input.actorUserId)) throw new Error("Forbidden");
    const first = !db.prepare("SELECT 1 FROM users LIMIT 1").get();
    const isAdmin = Number(first || input.isAdmin === true);
    const user = { id: randomUUID(), username: clean, passwordHash: hashPassword(input.password),
      createdAt: new Date().toISOString() };
    const workspace = resolveManagedWorkspaceRoot(input.workspaceRoot || config.agentCwd);
    const osUsername = input.osUsername?.trim() || (first ? inferOsUsernameForWorkspace(workspace) : undefined);
    if (!first && input.privilegedMapping && !osUsername) throw new Error("Choose an OS user for a privileged mapping.");
    try {
      db.prepare(
        "INSERT INTO users (id, username, password_hash, created_at, is_admin, privileged_mapping) VALUES (?, ?, ?, ?, ?, ?)",
      ).run(user.id, user.username, user.passwordHash, user.createdAt, isAdmin, Number(first || input.privilegedMapping === true));
    } catch {
      throw new Error("Username is already taken.");
    }
    db.prepare("INSERT INTO account_admin_audit(actor_id,subject_id,action,changes) VALUES(?,?,?,?)").run(input.actorUserId ?? null,user.id,"create",JSON.stringify({username:clean,isAdmin:Boolean(isAdmin)}));
    ensureAllModelAccess(user.id);
    ensureUserAccess(user.id, workspace, osUsername || undefined);
    return toRecord(userRow(user.id)!);
  });
}

export function patchManagedUser(
  id: string,
  input: {
    workspaceRoot?: string;
    password?: string;
    isAdmin?: boolean;
    osUsername?: string | null;
    actorUserId?: string;
    username?: string;
  },
) {
  const db = getDatabase();
  return transaction(() => {
    if ((input.actorUserId !== undefined || input.isAdmin !== undefined || input.username !== undefined) && !isHostAdmin(input.actorUserId)) throw new Error("Forbidden");
    const current = userRow(id);
    if (!current) throw new Error("User not found.");
    const changes: Record<string, unknown> = {};
    if (input.username !== undefined) {
      if (typeof input.username !== "string" || !/^[a-zA-Z0-9_.-]{3,64}$/.test(input.username.trim())) throw new Error("Invalid username.");
      const name = input.username.trim();
      if (current.username !== name) {
        if (db.prepare("SELECT 1 FROM users WHERE username=? COLLATE NOCASE AND id<>? UNION ALL SELECT 1 FROM retired_usernames WHERE username=?").get(name,id,name)) throw new Error("Username is unavailable.");
        db.prepare("UPDATE users SET username=? WHERE id=?").run(name,id);
        changes.username = [current.username,name];
      }
    }
    if (typeof input.isAdmin === "boolean") {
      if (!input.isAdmin && Number(current.isAdmin) === 1 && adminUserCount() <= 1) {
        throw new Error("The last admin cannot be demoted.");
      }
      if (!input.isAdmin && input.actorUserId === id) throw new Error("You cannot demote your own account.");
      changes.isAdmin = [Boolean(current.isAdmin), input.isAdmin];
      db.prepare("UPDATE users SET is_admin = ? WHERE id = ?").run(input.isAdmin ? 1 : 0, id);
    }
    if (typeof input.password === "string") {
      if (input.password.length < 8) throw new Error("Password must contain at least 8 characters.");
      db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(hashPassword(input.password), id);
      db.prepare("DELETE FROM sessions WHERE user_id = ?").run(id);
    }
    if (typeof input.workspaceRoot === "string" || input.osUsername !== undefined) {
      const access = getUserAccess(id);
      const workspace = resolveManagedWorkspaceRoot(input.workspaceRoot ?? access.workspaceRoot);
      const osUsername = input.osUsername === undefined ? access.osUsername : input.osUsername?.trim() || undefined;
      ensureUserAccess(id, workspace, osUsername);
    }
    if (Object.keys(changes).length) db.prepare("INSERT INTO account_admin_audit(actor_id,subject_id,action,changes) VALUES(?,?,?,?)").run(input.actorUserId ?? null,id,"update",JSON.stringify(changes));
    return toRecord(userRow(id)!);
  });
}

export function deleteManagedUser(id: string, actorUserId: string) {
  if (id === actorUserId) throw new Error("You cannot delete your own account.");
  const db = getDatabase();
  transaction(() => {
    if (!isHostAdmin(actorUserId)) throw new Error("Forbidden");
    const current = userRow(id);
    if (!current) throw new Error("User not found.");
    if (Number(current.isAdmin) === 1 && adminUserCount() <= 1) throw new Error("The last admin cannot be deleted.");
    db.prepare("DELETE FROM users WHERE id = ?").run(id);
    db.prepare("INSERT INTO account_admin_audit(actor_id,subject_id,action,changes) VALUES(?,?,?,?)").run(actorUserId,id,"delete","{}");
  });
}

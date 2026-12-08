import { readFileSync } from "node:fs";
import { createUser } from "../server/auth/auth";
import { ensureUserAccess, getUserAccess } from "../server/auth/user-access";
import { getDatabase } from "../server/db/sqlite";

const username = process.argv[2]?.trim();
const workspaceRoot = process.argv[3]?.trim();
const password = readFileSync(0, "utf8").trimEnd();
if (!username || !workspaceRoot || !password) {
  throw new Error("Usage: provision-user <username> <workspace-root> (password on stdin)");
}

const existing = getDatabase().prepare("SELECT id FROM users WHERE username = ?").get(username) as { id?: string } | undefined;
const user = existing?.id
  ? { id: existing.id }
  : createUser(username, password);
const osUsername = getUserAccess(user.id).osUsername || username;
ensureUserAccess(user.id, workspaceRoot, osUsername);
console.log(`Provisioned ${username} with workspace access at ${workspaceRoot}.`);

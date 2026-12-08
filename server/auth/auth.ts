import { cookies } from "next/headers";
import {
  createHash,
  pbkdf2Sync,
  randomBytes,
  randomUUID,
} from "node:crypto";
import { getDatabase, transaction } from "@/server/db/sqlite";
import { safeEqual } from "@/server/auth/security";
import { provisionAccountAccess } from "@/server/auth/user-access";

export const CHAT_COOKIE = "ai_chat_auth";
export const CHAT_USER_COOKIE = "ai_chat_user";

type User = {
  id: string;
  username: string;
  passwordHash: string;
  createdAt: string;
};

type Session = {
  tokenHash: string;
  userId: string;
  expiresAt: string;
};

const sessionMaxAge = 60 * 60 * 24 * 30;

function hashPassword(password: string, salt = randomBytes(16).toString("hex")) {
  return `${salt}:${pbkdf2Sync(password, salt, 120_000, 32, "sha256").toString("hex")}`;
}

function verifyPassword(password: string, encoded: string) {
  const [salt, digest] = encoded.split(":");
  if (!salt || !digest) return false;
  const actual = pbkdf2Sync(password, salt, 120_000, 32, "sha256").toString("hex");
  return safeEqual(actual, digest);
}

function tokenHash(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

function users() {
  return getDatabase()
    .prepare("SELECT id, username, password_hash as passwordHash, created_at as createdAt FROM users")
    .all() as unknown as User[];
}

export function createUser(username: string, password: string) {
  const normalized = username.trim();
  if (!/^[a-zA-Z0-9_.-]{3,64}$/.test(normalized) || !password) throw new Error("Invalid username or missing password.");
  const user = {
    id: randomUUID(),
    username: normalized,
    passwordHash: hashPassword(password),
    createdAt: new Date().toISOString(),
  };
  transaction(() => {
    getDatabase().prepare(`INSERT INTO users (id, username, password_hash, created_at, is_admin)
      SELECT ?,?,?,?, NOT EXISTS(SELECT 1 FROM users)`).run(user.id,user.username,user.passwordHash,user.createdAt);
    provisionAccountAccess(user.id, user.username);
  });
  return user;
}

export function getChatPassword(): string {
  return process.env.CHAT_PASSWORD?.trim() || "";
}

export function passwordMatches(provided: string | null | undefined): boolean {
  const expected = getChatPassword();
  if (!expected || !provided) return false;
  return safeEqual(provided, expected);
}

export async function isAuthenticated(req?: Request): Promise<boolean> {
  return Boolean(await getAuthenticatedUser(req));
}

/** Synchronous request path also guards each live-note WebSocket send. */
export function getRequestAuthenticatedUser(req: Request): User | null {
  const legacyPassword = req.headers.get("x-chat-password");
  const legacyUser = req.headers.get("x-chat-username")?.trim();
  if (process.env.CHAT_LEGACY_HEADER_AUTH === "true" && legacyPassword && passwordMatches(legacyPassword)) {
    return legacyUser ? users().find(user => user.id?.trim() && user.username === legacyUser) ?? null : null;
  }
  const token = req.headers.get("cookie")?.split(";").map(part => part.trim()).find(part => part.startsWith(CHAT_COOKIE+"="))?.slice(CHAT_COOKIE.length+1);
  if(!token)return null;
  const session = getDatabase().prepare(
    "SELECT s.user_id as userId,s.expires_at as expiresAt,u.id,u.username,u.password_hash as passwordHash,u.created_at as createdAt FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=?"
  ).get(tokenHash(token)) as (Session & User) | undefined;
  return session?.id?.trim() && Date.parse(session.expiresAt)>Date.now() ? session : null;
}
export async function getAuthenticatedUser(req?: Request): Promise<User | null> {
  if(req)return getRequestAuthenticatedUser(req);
  const token=(await cookies())?.get(CHAT_COOKIE)?.value;
  return token ? getRequestAuthenticatedUser(new Request("http://session.local",{headers:{cookie:CHAT_COOKIE+"="+token}})) : null;
}


export function revokeRequestSession(req: Request) {
  const token = req.headers.get("cookie")?.split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(CHAT_COOKIE + "="))
    ?.slice(CHAT_COOKIE.length + 1);
  if (token) getDatabase().prepare("DELETE FROM sessions WHERE token_hash = ?").run(tokenHash(token));
}

export async function getAuthenticatedUserId(req?: Request): Promise<string | null> {
  return (await getAuthenticatedUser(req))?.id ?? null;
}

export function authenticateUser(username: string, password: string) {
  const user = users().find(
    (candidate) => candidate.username === username.trim() && verifyPassword(password, candidate.passwordHash),
  );
  if (!user) return null;
  return {user,...createUserSession(user.id)};
}

/** Session issuance after a verified password or WebAuthn assertion. */
export function createUserSession(userId:string) {
  if(!getDatabase().prepare("SELECT id FROM users WHERE id=?").get(userId))throw new Error("Account unavailable.");
  const token = randomBytes(32).toString("base64url");
  getDatabase().prepare(
    "INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)",
  ).run(
    tokenHash(token),
    userId,
    new Date(Date.now() + sessionMaxAge * 1000).toISOString(),
  );
  return { token, maxAge: sessionMaxAge };
}

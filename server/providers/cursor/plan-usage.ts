import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { getProviderConnectionSecret, listProviderConnections } from "@/server/providers/provider-connections";
import { parseCursorUsageBody, type UsageProvider, type UsageWindow } from "@/shared/domain/account/usage-display";
import { mayUseHostCredentials } from "@/server/providers/plan-usage-shared";

/* ---------------- Cursor ---------------- */

function decodeJwtSub(token: string): string | null {
  const parts = token.split(".");
  if (parts.length < 2) return null;
  try {
    const json = Buffer.from(parts[1].replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
    const payload = JSON.parse(json) as { sub?: unknown; exp?: unknown };
    return typeof payload.sub === "string" && payload.sub ? payload.sub : null;
  } catch {
    return null;
  }
}

function jwtExpiryIso(token: string): string | null {
  const parts = token.split(".");
  if (parts.length < 2) return null;
  try {
    const json = Buffer.from(parts[1].replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
    const payload = JSON.parse(json) as { exp?: unknown };
    const n = typeof payload.exp === "number" ? payload.exp : Number(payload.exp);
    if (!Number.isFinite(n) || n <= 0) return null;
    return new Date(n > 1e12 ? n : n * 1000).toISOString();
  } catch {
    return null;
  }
}

/** Every Cursor session token this host can see, newest source first.
 * The dashboard quota endpoint only accepts a browser/CLI session cookie;
 * `crsr_` API keys authenticate the REST API but carry no plan usage. */
function readCursorSessionTokens(): string[] {
  const tokens: string[] = [];
  const add = (value: unknown) => {
    if (typeof value !== "string" || !value.trim()) return;
    const token = value.trim();
    if (!tokens.includes(token)) tokens.push(token);
  };
  add(process.env.CURSOR_SESSION_TOKEN || process.env.WORKOS_CURSOR_SESSION_TOKEN);
  const home = homedir();
  for (const file of [
    path.join(home, ".config/cursor/auth.json"),
    path.join(home, ".cursor/auth.json"),
    path.join(home, "Library/Application Support/cursor/auth.json"),
    path.join(home, "AppData/Roaming/cursor/auth.json"),
  ]) {
    if (!existsSync(file)) continue;
    try {
      const parsed = JSON.parse(readFileSync(file, "utf8")) as { accessToken?: unknown };
      add(parsed.accessToken);
    } catch {
      /* try the next CLI credential file */
    }
  }
  for (const file of [
    path.join(home, ".config/Cursor/User/globalStorage/state.vscdb"),
    path.join(home, "Library/Application Support/Cursor/User/globalStorage/state.vscdb"),
    path.join(home, "AppData/Roaming/Cursor/User/globalStorage/state.vscdb"),
  ]) {
    if (!existsSync(file)) continue;
    try {
      const db = new DatabaseSync(`file:${file}?mode=ro`, { open: true });
      const row = db.prepare("SELECT value FROM ItemTable WHERE key = ?").get("cursorAuth/accessToken") as
        | { value?: string }
        | undefined;
      db.close();
      add(row?.value);
    } catch {
      /* try next path */
    }
  }
  return tokens;
}

async function cursorFetchJson(url: string, token: string): Promise<unknown> {
  const sub = decodeJwtSub(token);
  const cookie = sub ? `${sub}::${token}` : token;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetch(url, {
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${token}`,
        Cookie: `WorkosCursorSessionToken=${cookie}`,
      },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchCursorUsage(ownerId?: string): Promise<UsageProvider> {
  const base: UsageProvider = { key: "cursor", name: "Cursor", status: "live", windows: [], source: "dashboard" };
  const tokens: Array<{ token: string; connectionId?: string; apiKeyOnly?: boolean }> = [];
  if (ownerId) {
    for (const connection of listProviderConnections(ownerId, false).filter((item) => item.providerKey === "cursor")) {
      try {
        const secret = getProviderConnectionSecret(connection.id, ownerId)?.secret;
        if (secret?.trim() && !tokens.some((item) => item.token === secret.trim())) {
          tokens.push({ token: secret.trim(), connectionId: connection.id, apiKeyOnly: connection.authType === "api_key" });
        }
      } catch {
        /* try the next stored Cursor credential */
      }
    }
  }
  for (const session of mayUseHostCredentials(ownerId) ? readCursorSessionTokens() : []) {
    if (!tokens.some((item) => item.token === session)) tokens.push({ token: session });
  }

  if (!tokens.length) return { ...base, status: "no_auth" };

  let lastError = "no usage payload";
  const urls = [
    "https://cursor.com/api/usage-summary",
    "https://www.cursor.com/api/usage-summary",
  ];
  const ordered = [...tokens].sort((a, b) => Number(Boolean(a.apiKeyOnly)) - Number(Boolean(b.apiKeyOnly)));
  for (const credential of ordered) {
    if (credential.apiKeyOnly) continue;
    for (const url of urls) {
      try {
        const body = await cursorFetchJson(url, credential.token);
        const parsed = parseCursorUsageBody(body);
        if (parsed) {
          const sessionExpiresAt = jwtExpiryIso(credential.token);
          return {
            ...base,
            ...(credential.connectionId ? { connectionId: credential.connectionId } : {}),
            ...parsed,
            extra: {
              ...parsed.extra,
              ...(sessionExpiresAt ? { sessionExpiresAt } : {}),
            },
          };
        }
        lastError = "unsupported usage payload";
      } catch (error) {
        lastError = error instanceof Error ? error.message : "fetch failed";
      }
    }
  }
  const noAuth = /HTTP 401|HTTP 403/.test(lastError);
  if (tokens.every((credential) => credential.apiKeyOnly)) {
    return { ...base, status: "unsupported", error: "Cursor API keys provide model access, not dashboard quota." };
  }
  return { ...base, status: noAuth ? "no_auth" : "error", error: lastError };
}

import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { getProviderConnectionSecret, listProviderConnections, updateProviderConnection } from "@/server/providers/provider-connections";
import type { UsageProvider, UsageWindow } from "@/shared/domain/account/usage-display";
import { HOME, mayUseHostCredentials } from "@/server/providers/plan-usage-shared";

/* ---------------- Antigravity ---------------- */

function antigravityAccessToken(secret: string | undefined): string | null {
  if (!secret?.trim()) return null;
  try {
    const raw = JSON.parse(secret) as { token?: unknown };
    const token = typeof raw.token === "string"
      ? raw.token
      : raw.token && typeof raw.token === "object"
        ? (raw.token as { access_token?: unknown }).access_token
        : undefined;
    return typeof token === "string" && token.trim() ? token.trim() : null;
  } catch {
    return null;
  }
}

export function antigravityCredentialNeedsRefresh(secret: string | undefined, now = Date.now()) {
  if (!secret?.trim()) return false;
  try {
    const raw = JSON.parse(secret) as { token?: unknown };
    if (!raw.token || typeof raw.token !== "object") return false;
    const expiry = (raw.token as { expiry?: unknown }).expiry;
    if (typeof expiry !== "string") return false;
    const expiresAt = Date.parse(expiry);
    if (!Number.isFinite(expiresAt)) return false;
    // Refresh before it is actually unusable. This avoids a guaranteed 401 and
    // gives the CLI enough time to renew the OAuth token in the background.
    return expiresAt <= now + 60_000;
  } catch {
    return false;
  }
}

const ANTIGRAVITY_OAUTH_CLIENT_ID = process.env.ANTIGRAVITY_OAUTH_CLIENT_ID || "";
const ANTIGRAVITY_OAUTH_CLIENT_SECRET = process.env.ANTIGRAVITY_OAUTH_CLIENT_SECRET || "";

function antigravityTokenExpired(secret: string, skewMs = 60_000): boolean {
  try {
    const parsed = JSON.parse(secret) as { token?: { expiry?: unknown } };
    const expiry = parsed.token?.expiry;
    if (typeof expiry !== "string") return false;
    const ms = Date.parse(expiry);
    return Number.isFinite(ms) && ms - skewMs <= Date.now();
  } catch {
    return false;
  }
}

/** Exchange the stored refresh token for a fresh access token.
 * Antigravity tokens are issued to the Antigravity CLI OAuth client, so the
 * Gemini CLI client used elsewhere in Metis is rejected with unauthorized_client. */
async function refreshAntigravityToken(secret: string): Promise<string | null> {
  let parsed: { token?: Record<string, unknown> } & Record<string, unknown>;
  try {
    parsed = JSON.parse(secret) as { token?: Record<string, unknown> };
  } catch {
    return null;
  }
  const refreshToken = parsed.token?.refresh_token;
  if (typeof refreshToken !== "string" || !refreshToken.trim()) return null;
  if (!ANTIGRAVITY_OAUTH_CLIENT_ID || !ANTIGRAVITY_OAUTH_CLIENT_SECRET) return null;
  try {
    const res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: ANTIGRAVITY_OAUTH_CLIENT_ID,
        client_secret: ANTIGRAVITY_OAUTH_CLIENT_SECRET,
        refresh_token: refreshToken,
        grant_type: "refresh_token",
      }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { access_token?: unknown; expires_in?: unknown };
    if (typeof body.access_token !== "string" || !body.access_token.trim()) return null;
    const lifetime = typeof body.expires_in === "number" && Number.isFinite(body.expires_in)
      ? body.expires_in * 1000
      : 3_600_000;
    return JSON.stringify({
      ...parsed,
      token: {
        ...parsed.token,
        access_token: body.access_token,
        expiry: new Date(Date.now() + lifetime).toISOString(),
      },
    });
  } catch {
    return null;
  }
}

/** Ask the official Antigravity CLI to refresh its own token file without
 * starting a model turn. `agy models` performs authenticated model discovery,
 * which exercises the same automatic token refresh used by normal CLI runs. */
async function refreshAntigravityCredential(secret: string): Promise<string | null> {
  const command = process.env.AGY_CLI_PATH?.trim() || path.join(HOME, ".local", "bin", "agy");
  if (!existsSync(command)) return null;
  const home = mkdtempSync(path.join(tmpdir(), "metis-agy-usage-"));
  const tokenFile = path.join(home, ".gemini", "antigravity-cli", "antigravity-oauth-token");
  try {
    mkdirSync(path.dirname(tokenFile), { recursive: true, mode: 0o700 });
    writeFileSync(tokenFile, secret, { mode: 0o600 });
    await new Promise<void>((resolve) => {
      const child = execFile(
        command,
        ["models"],
        {
          env: {
            ...process.env,
            HOME: home,
            USERPROFILE: home,
            XDG_CONFIG_HOME: path.join(home, ".config"),
            XDG_CACHE_HOME: path.join(home, ".cache"),
          },
          timeout: 10_000,
          maxBuffer: 512_000,
        },
        () => resolve(),
      );
      // agy keeps an async pipe open waiting for stdin even for the non-
      // interactive `models` command. Explicit EOF lets it finish its OAuth
      // refresh instead of sitting until Node's timeout kills it.
      child.stdin?.end();
    });
    const refreshed = readFileSync(tokenFile, "utf8");
    return antigravityAccessToken(refreshed) ? refreshed : null;
  } catch {
    return null;
  } finally {
    try { rmSync(home, { recursive: true, force: true }); } catch { /* already gone */ }
  }
}

export async function fetchAntigravityUsage(ownerId?: string): Promise<UsageProvider> {
  const base: UsageProvider = { key: "antigravity", name: "Antigravity", status: "live", windows: [], source: "dashboard" };
  const credentials: Array<{ secret: string; connectionId?: string }> = [];
  const addCredential = (secret: string | undefined, connectionId?: string) => {
    if (!secret?.trim() || !antigravityAccessToken(secret)) return;
    if (credentials.some((item) => item.secret === secret)) return;
    credentials.push({ secret, ...(connectionId ? { connectionId } : {}) });
  };

  if (ownerId) {
    for (const connection of listProviderConnections(ownerId, false).filter((item) => item.providerKey === "antigravity")) {
      try {
        addCredential(getProviderConnectionSecret(connection.id, ownerId)?.secret, connection.id);
      } catch {
        /* try the next account-scoped connection */
      }
    }

  }

  if (mayUseHostCredentials(ownerId)) {
    try {
      addCredential(readFileSync(`${HOME}/.gemini/antigravity-cli/antigravity-oauth-token`, "utf8"));
    } catch {
      /* no local CLI token */
    }
  }

  if (!credentials.length) return { ...base, status: "no_auth", error: "no authenticated Antigravity connection" };

  const readQuota = async (token: string) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6_000);
    try {
      return await fetch(
        "https://cloudcode-pa.googleapis.com/v1internal:fetchAvailableModels",
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
            "User-Agent": "antigravity-usage/1.0",
          },
          body: "{}",
          signal: controller.signal,
        },
      );
    } finally {
      clearTimeout(timer);
    }
  };

  let lastError = "quota lookup failed";
  for (const credential of credentials) {
    try {
      let secret = credential.secret;
      const persist = (next: string) => {
        secret = next;
        if (ownerId && credential.connectionId) {
          updateProviderConnection(credential.connectionId, ownerId, { secret: next, enabled: true });
        }
      };
      if (antigravityTokenExpired(secret)) {
        const refreshed = await refreshAntigravityToken(secret);
        if (refreshed) persist(refreshed);
      }
      let token = antigravityAccessToken(secret)!;
      let res = await readQuota(token);
      if (res.status === 401 || res.status === 403) {
        const refreshed =
          (await refreshAntigravityToken(secret)) || (await refreshAntigravityCredential(secret));
        if (refreshed && refreshed !== secret) {
          persist(refreshed);
          token = antigravityAccessToken(secret)!;
          res = await readQuota(token);
        }
      }
      if (!res.ok) {
        lastError = `HTTP ${res.status}`;
        continue;
      }
      const body = (await res.json()) as {
        models?: Record<string, { quotaInfo?: { remainingFraction?: number; resetTime?: string } }>;
      };
      const models = body.models ?? {};
      let soonestReset: string | null = null;
      let mostUsedPercent: number | null = null;
      let constrainedModel: string | null = null;
      for (const [id, model] of Object.entries(models)) {
        const reset = model.quotaInfo?.resetTime ?? null;
        if (reset && (!soonestReset || reset < soonestReset)) soonestReset = reset;
        const remaining = model.quotaInfo?.remainingFraction;
        if (typeof remaining === "number" && Number.isFinite(remaining)) {
          const used = Math.round((1 - remaining) * 100);
          if (mostUsedPercent === null || used > mostUsedPercent) {
            mostUsedPercent = used;
            constrainedModel = id;
          }
        }
      }
      return {
        ...base,
        ...(credential.connectionId ? { connectionId: credential.connectionId } : {}),
        windows: [{ label: "quota", usedPercent: mostUsedPercent, resetsAt: soonestReset }],
        extra: { models: Object.keys(models).length, mostConstrained: constrainedModel },
      };
    } catch (error) {
      lastError = error instanceof Error ? error.message : "fetch failed";
    }
  }
  // Reaching this point means a credential exists. A rejected/expired token is
  // a refresh error, not "not connected". Reserve no_auth strictly for the
  // earlier zero-credential branch so the UI never lies about connection state.
  return { ...base, status: "error", error: lastError };
}

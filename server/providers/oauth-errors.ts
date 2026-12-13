/**
 * Pure classification of OAuth sign-in failures. The raw library errors are developer-facing
 * ("listen EADDRINUSE: address already in use 127.0.0.1:53692"); users get a sentence that says what
 * happened and what to do. No secrets, codes, URLs or response bodies ever enter a message or a log.
 */

/** Providers whose login library opens a fixed callback port on the Metis server itself. */
export const OAUTH_FIXED_CALLBACK_PORTS: Readonly<Record<string, number>> = Object.freeze({ "claude-code": 53692 });

/** How long a login waits for the pasted code/address before it gives up and frees its port. */
export const OAUTH_CODE_WAIT_MS = 5 * 60_000;

export type OAuthFailureCause =
  | "port-in-use" | "timeout" | "cancelled" | "state-mismatch" | "missing-code"
  | "exchange-failed" | "database-busy" | "unknown";

export type OAuthFailure = { cause: OAuthFailureCause; message: string; httpStatus?: number };

function rawMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return typeof error === "string" ? error : "";
}

function portFrom(raw: string, providerKey: string): number | undefined {
  const match = raw.match(/(?:127\.0\.0\.1|localhost|0\.0\.0\.0|\[::1?\]):(\d{2,5})\b/);
  return match ? Number(match[1]) : OAUTH_FIXED_CALLBACK_PORTS[providerKey];
}

export function classifyOAuthFailure(error: unknown, providerKey: string): OAuthFailure {
  const raw = rawMessage(error);
  const code = typeof (error as { code?: unknown } | null)?.code === "string" ? (error as { code: string }).code : "";

  if (code === "EADDRINUSE" || /EADDRINUSE|address already in use|requires localhost:\d+ to be available/i.test(raw)) {
    const port = portFrom(raw, providerKey);
    return {
      cause: "port-in-use",
      message: `Another sign-in is already using this server's callback port${port ? ` (${port})` : ""}. ` +
        "Wait up to 5 minutes or cancel the other sign-in, then try again. " +
        "If nobody else is signing in, ask your server operator to check which program uses that port.",
    };
  }
  if (/OAuth flow was cancelled/i.test(raw)) {
    return { cause: "cancelled", message: "The sign-in was cancelled." };
  }
  if (/OAuth code input timed out/i.test(raw)) {
    return {
      cause: "timeout",
      message: "The sign-in was not finished within 5 minutes. Start it again, sign in, then copy the full address " +
        "from your browser's address bar and paste it into the field.",
    };
  }
  if (/state mismatch/i.test(raw)) {
    return {
      cause: "state-mismatch",
      message: "That address belongs to a different sign-in attempt. Start a new sign-in and paste the address from that attempt.",
    };
  }
  if (/Missing authorization code|Missing OAuth state/i.test(raw)) {
    return {
      cause: "missing-code",
      message: "No sign-in code was found in what you pasted. Copy the full address from the address bar after signing in, " +
        "or paste the code shown by the provider.",
    };
  }
  if (/Token exchange|HTTP request failed/i.test(raw)) {
    const status = raw.match(/status=(\d{3})/)?.[1];
    return {
      cause: "exchange-failed",
      message: "The provider did not accept the sign-in. Start a new sign-in and paste the address within a few minutes.",
      ...(status ? { httpStatus: Number(status) } : {}),
    };
  }
  if (/database is locked|SQLITE_BUSY|SQLITE_LOCKED/i.test(raw)) {
    return {
      cause: "database-busy",
      message: "Metis could not save the sign-in because the database was busy. Try again in a moment.",
    };
  }
  return { cause: "unknown", message: (raw || "OAuth login failed.").slice(0, 300) };
}

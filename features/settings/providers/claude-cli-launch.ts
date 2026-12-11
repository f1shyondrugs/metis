import type { ProviderConnection } from "@/shared/contracts/provider-connections";

type PickerProvider = { key: string; name: string; authTypes: string[] };
export function addProviderChoices(providers: PickerProvider[]) {
  return providers.map(p => ({ value: p.key, label: p.name, providerLogo: p.key }));
}

export async function createLocalClaude(
  draft: Pick<ProviderConnection, "id" | "providerKey" | "authType" | "slug" | "label">,
  available: boolean, signal: AbortSignal, onUnavailable: (reason?: string) => void, request: typeof fetch = fetch,
) {
  if (draft.id || draft.providerKey !== "claude-code" || draft.authType !== "local" ||
      !available) throw new Error("Private sign-in unavailable");
  const { providerKey, authType, slug, label } = draft;
  signal.throwIfAborted();
  const res = await request("/api/providers", {
    method: "POST", signal, headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ providerKey, authType, slug: slug.trim(), label: label.trim() }),
  });
  if (!res.ok) {
    const failure = await res.json().catch(() => null);
    if (!signal.aborted && failure?.available === false) onUnavailable(failure.reason);
    throw new Error("Could not save this connection");
  }
  const { connection } = await res.json() as { connection?: ProviderConnection };
  if (!connection?.id || connection.providerKey !== providerKey || connection.authType !== authType) throw new Error("Invalid saved connection");
  return connection;
}

export type LaunchResult = { kind: "opened" } | { kind: "manual"; url: string } | { kind: "error"; message: string };

export const unavailable = "Private sign-in is unavailable. Ask your server operator to enable it.";

// The availability contract carries user-facing copy. Never surface transport errors or diagnostics.
export function enrollmentReason(reason?: string) {
  return typeof reason === "string" && reason.trim() && reason.length <= 240 &&
    !/[\\/@=:<>\r\n]|[A-Za-z0-9_-]{32,}/.test(reason) ? reason : unavailable;
}

class PortalError extends Error {}

const insecureOrigin = "Private sign-in requires HTTPS or localhost. Open Metis through an HTTPS address, or on localhost.";

// Status-specific copy for a failed sign-in request. A server-supplied reason is shown only when it
// passes the same filter as the availability contract; everything else falls back to fixed text.
function portalFailure(status: number, body: unknown): PortalError {
  const reason = body && typeof body === "object" ? (body as { error?: unknown }).error : undefined;
  const safe = typeof reason === "string" && enrollmentReason(reason) === reason ? reason : undefined;
  if (status === 409) return new PortalError("Private sign-in is busy. Close any open sign-in tab or wait a minute, then retry.");
  if (status === 401) return new PortalError("Your Metis session has expired. Reload the page and sign in again.");
  if (status === 404) return new PortalError("This connection no longer exists. Refresh providers and retry.");
  if (status === 403) return new PortalError(safe ?? insecureOrigin);
  if (status === 503) return new PortalError(safe ?? "Private sign-in is unavailable. Refresh providers and retry. If it persists, contact your server operator.");
  return new PortalError(status >= 500
    ? `The Metis server answered with HTTP ${status}. A reverse proxy in front of Metis may be blocking or timing out the request. Check the proxy and server logs.`
    : `The Metis server answered with HTTP ${status}. Refresh providers and retry.`);
}

function portalUrl(raw: unknown) {
  if (typeof raw !== "string") throw new Error();
  const url = new URL(raw);
  if (url.protocol !== "https:" || url.username || url.password) throw new Error();
  return url.href;
}

export async function launchClaudeCli(
  getId: () => Promise<string>, signal: AbortSignal,
  openTab: () => Window | null, appOrigin: string, request: typeof fetch = fetch,
): Promise<LaunchResult> {
  let tab: Window | null = null;
  const close = () => tab?.close();
  try {
    signal.throwIfAborted();
    try { tab = openTab(); } catch { /* Popup policy: offer the same URL manually. */ }
    if (tab) {
      tab.opener = null;
      const policy = tab.document.createElement("meta");
      policy.name = "referrer";
      policy.content = "no-referrer";
      tab.document.head.append(policy);
    }
    signal.addEventListener("abort", close, { once: true });
    const id = await getId();
    signal.throwIfAborted();
    const endpoint = `/api/providers/${encodeURIComponent(id)}/claude-cli-sign-in`;
    const read = async (method: string) => {
      let res: Response;
      try {
        res = await request(endpoint, { method, cache: "no-store", signal });
      } catch {
        signal.throwIfAborted();
        throw new PortalError("Could not reach the Metis server. Check your connection and the server address, then retry.");
      }
      if (!res.ok) throw portalFailure(res.status, await res.json().catch(() => null));
      const data = await res.json();
      signal.throwIfAborted();
      return data;
    };
    const mode = await read("GET");
    if (mode.available === false) return { kind: "error", message: enrollmentReason(mode.reason) };
    let url: string;
    if (mode.prepared === true) {
      // Only a fixed Metis-owned page may open on the app origin. No server-supplied path.
      const origin = new URL(appOrigin);
      if (origin.protocol !== "https:" && !(origin.protocol === "http:" && ["localhost","127.0.0.1","[::1]"].includes(origin.hostname))) throw new PortalError(insecureOrigin);
      const { ticket } = await read("POST");
      if (typeof ticket !== "string" || !/^[0-9a-f]{64}$/.test(ticket)) throw new Error();
      url = new URL(`/api/providers/${encodeURIComponent(id)}/claude-terminal#${ticket}`, origin.origin).href;
    } else {
      url = portalUrl((mode.managed === true ? await read("POST") : mode).url);
      if (new URL(url).origin === appOrigin) throw new Error();
    }
    signal.throwIfAborted();
    if (tab && !tab.closed) {
      try {
        tab.location.replace(url);
        tab = null; // The user owns the navigated terminal.
        return { kind: "opened" };
      } catch { /* Keep the same ticket for manual navigation. */ }
    }
    return { kind: "manual", url };
  } catch (error) {
    return { kind: "error", message: error instanceof PortalError ? error.message : "Could not open private sign-in. Please try again." };
  } finally {
    signal.removeEventListener("abort", close);
    close();
  }
}

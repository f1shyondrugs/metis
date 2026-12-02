import { clientConfig } from "@/shared/contracts/client-config";

export const CHAT_MESSAGE_LOAD_LIMIT = 10;

export const CHAT_MESSAGE_PRELOAD_MAX = CHAT_MESSAGE_LOAD_LIMIT;

export const UNREAD_CHATS_STORAGE_KEY = `${clientConfig.storagePrefix}_unread_chats`;

export function loadUnreadChatIds(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const parsed: unknown = JSON.parse(
      localStorage.getItem(UNREAD_CHATS_STORAGE_KEY) || "[]",
    );
    return Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === "string")
      : [];
  } catch {
    return [];
  }
}

export function saveUnreadChatIds(ids: string[]) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(UNREAD_CHATS_STORAGE_KEY, JSON.stringify(ids));
  } catch {
    // localStorage may be unavailable in private browsing contexts.
  }
}

export function chatHref(id: string | null): string {
  return id ? `/?c=${encodeURIComponent(id)}` : "/";
}

export const PROJECT_ROUTE_PREFIX = "project:";

export function projectRouteId(projectId: string): string {
  return `${PROJECT_ROUTE_PREFIX}${projectId}`;
}

export function parseProjectRouteId(routeId: string | null): string | null {
  if (!routeId?.startsWith(PROJECT_ROUTE_PREFIX)) return null;
  const id = routeId.slice(PROJECT_ROUTE_PREFIX.length).trim();
  return id || null;
}

export async function fetchReadWithRetry(
  input: RequestInfo | URL,
  init: RequestInit = {},
  maxAttempts = 3,
): Promise<Response> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    if (init.signal?.aborted) throw new DOMException("Aborted", "AbortError");
    try {
      const response = await fetch(input, init);
      // 5xx responses can be transient during a worker/database handoff. GETs
      // are safe to retry; 4xx responses are semantic and should surface once.
      if (response.status < 500 || attempt === maxAttempts) return response;
      try { await response.body?.cancel(); } catch { /* best effort */ }
    } catch (error) {
      if ((error as Error)?.name === "AbortError") throw error;
      lastError = error;
      if (attempt === maxAttempts) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, 100 * attempt));
  }
  throw lastError instanceof Error ? lastError : new Error("Read request failed");
}

export async function readJsonResponse<T>(response: Response): Promise<T> {
  const body = await response.text();
  const contentType = response.headers.get("content-type") || "";
  if (!String(contentType ?? "").toLowerCase().includes("application/json")) {
    throw new Error(
      response.status === 404
        ? "Browser API not found. Open Metis through its application server, not a static frontend server."
        : `Browser API returned an unexpected response (${response.status}).`,
    );
  }
  try {
    return JSON.parse(body) as T;
  } catch {
    throw new Error(`Browser API returned invalid JSON (${response.status}).`);
  }
}

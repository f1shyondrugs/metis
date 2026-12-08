import { config } from "@/server/runtime/config";
import { getGlobalModelSettings } from "@/server/db/db-store";
import { featureFlags } from "@/server/settings/feature-flags";
import { signBrowserUserAction } from "@/server/workspaces/browser-user-capability";
import { ProtectedLoginError } from "@/server/auth/protected-login-errors";
import { BROWSER_CAPACITY_CODE } from "@/server/workspaces/browser-capacity";

export class BrowserRequestUnavailable extends Error {
  constructor(public readonly code: "browser_inactive" | typeof BROWSER_CAPACITY_CODE, public readonly status: 409 | 429, message: string) {
    super(message);
  }
}

export type SharedBrowserAction = {
  action: string;
  requestId?: string;
  credentialId?: string;
  password?: string;
  replace?: boolean;
  tabId?: string;
  url?: string;
  selector?: string;
  usernameSelector?: string;
  emailSelector?: string;
  fields?:Array<"password"|"username"|"email">;
  text?: string;
  key?: string;
  value?: string;
  targetSelector?: string;
  filePath?: string;
  exact?: boolean;
  timeoutMs?: number;
  includeScreenshot?: boolean;
  quality?: number;
  includeSnapshot?: boolean;
  steps?: SharedBrowserAction[];
  frame?: string;
  source?: "agent" | "user";
  x?: number;
  y?: number;
  deltaY?: number;
  width?: number;
  height?: number;
};

export type SharedBrowserResult = {
  sessionId: string;
  secureInput?: { requestId: string; origin: string; expiresAt: string | null };
  secureInputFilled?: boolean;
  tabId: string;
  activeTabId: string;
  url: string;
  title: string;
  tabs: Array<{ id: string; url: string; title: string }>;
  screenshot?: string;
  snapshot?: string;
  viewport: { width: number; height: number };
  form?: { text: string; controls: Array<Record<string, unknown>> };
  batch?: Array<{ index: number; action: string; ok: boolean; error?: string }>;
};

export async function performSharedBrowserAction(
  userId: string,
  chatId: string,
  action: SharedBrowserAction,
) {
  if (!featureFlags(getGlobalModelSettings(userId)).browser) {
    throw new Error(
      "The Metis workspace browser is disabled in Preferences. Enable Browser to use browser_* tools; shell/curl/Playwright are not used as a fallback.",
    );
  }
  const configuredToken =
    process.env.AI_CHAT_INTERNAL_TOKEN?.trim() ||
    process.env.MCP_BEARER_TOKEN?.trim();
  if (!configuredToken) throw new Error("An internal browser bearer token is required");
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-AI-Chat-Internal": "1",
    "X-AI-Chat-Id": chatId,
    "X-AI-Chat-User-Id": userId,
  };
  headers.Authorization = `Bearer ${configuredToken}`;
  headers["X-Metis-Browser-App-Capability"] = signBrowserUserAction(userId, chatId, action);
  if (action.source === "user") headers["X-Metis-Browser-User-Capability"] = signBrowserUserAction(userId, chatId, action);

  const protectedPrepare=action.action==="secure_input_prepare"||action.action==="secure_input_prepare_named";
  let response: Response;
  try {
    response = await fetch(
      `http://127.0.0.1:${config.port}/__internal/browser-engine`,
      {
        method: "POST",
        headers,
        body: JSON.stringify(action),
        cache: "no-store",
        signal: AbortSignal.timeout(90_000),
      },
    );
  } catch (error) {
    if (protectedPrepare || action.tabId === "protected") throw new ProtectedLoginError("protected_service_unavailable");
    throw new Error(
      error instanceof Error && error.name === "TimeoutError"
        ? "Browser action timed out"
        : "Browser engine is unreachable",
    );
  }
  const rawData: unknown = await response.json().catch(() => ({}));
  const data = (rawData && typeof rawData === "object" ? rawData : {}) as
    | SharedBrowserResult
    | { error?: string; code?: unknown };
  if (!response.ok) {
    const code = "code" in data ? data.code : undefined;
    if ((response.status === 429 && code === BROWSER_CAPACITY_CODE) || (response.status === 409 && code === "browser_inactive")) {
      throw new BrowserRequestUnavailable(code, response.status, "error" in data && data.error ? data.error : "Browser is unavailable. Try again.");
    }
    if (protectedPrepare || "code" in data) {
      throw new ProtectedLoginError("code" in data ? data.code : undefined);
    }
    throw new Error(
      "error" in data && data.error
        ? data.error
        : `Browser action failed (${response.status})`,
    );
  }
  return data as SharedBrowserResult;
}



export type ProviderDefinition = {
  key: string;
  name: string;
  description: string;
  kind: string;
  authTypes: string[];
  defaultBaseUrl?: string;
  capabilities: Record<string, boolean>;
  models: Array<{ id: string; displayName: string; tags?: string[] }>;
  setupHint: string;
};

export type ProviderConnection = {
  id: string;
  providerKey: string;
  slug: string;
  label: string;
  authType: string;
  baseUrl?: string;
  config?: Record<string, unknown>;
  enabled: boolean;
  hasSecret: boolean;
  lastCheckedAt?: string;
  lastError?: string;
};

export function providerConnectionDraft(connection: ProviderConnection) {
  return {
    id: connection.id,
    providerKey: connection.providerKey,
    slug: connection.slug,
    label: connection.label,
    authType: connection.authType,
    baseUrl: connection.baseUrl || "",
    secret: "",
    project: typeof connection.config?.project === "string" ? connection.config.project : "",
    location: typeof connection.config?.location === "string" ? connection.config.location : "",
  };
}

export function preferredAuthType(provider: ProviderDefinition) {
  return provider.authTypes[0] || "api_key";
}

export type OAuthFlow = {
  id: string;
  connectionId: string;
  providerKey: string;
  status: "starting" | "awaiting_auth" | "awaiting_code" | "completed" | "error" | "cancelled";
  authUrl?: string;
  instructions?: string;
  userCode?: string;
  error?: string;
  manualInputRequired?: boolean;
};

export const API_KEY_URLS: Record<string, string> = {
  cursor: "https://cursor.com/dashboard/api",
  openai: "https://platform.openai.com/api-keys",
  anthropic: "https://console.anthropic.com/settings/keys",
  google: "https://aistudio.google.com/app/apikey",
  antigravity: "https://aistudio.google.com/app/apikey",
  xai: "https://console.x.ai/",
  openrouter: "https://openrouter.ai/keys",
};

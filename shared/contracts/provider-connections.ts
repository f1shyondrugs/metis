import type { ProviderAuthType } from "@/shared/model-picker/types";

/** Client-visible provider catalog entry returned by GET /api/providers. */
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

/** Client-visible provider connection (no owner or secret material). */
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

/** Request body accepted when creating or updating a provider connection. */
export type ProviderConnectionInput = {
  id?: string;
  providerKey: string;
  slug: string;
  label: string;
  authType: ProviderAuthType;
  baseUrl?: string;
  config?: Record<string, unknown>;
  secret?: string;
  clearSecret?: boolean;
  enabled?: boolean;
};

export type OAuthFlowStatus =
  | "starting"
  | "awaiting_auth"
  | "awaiting_code"
  | "completed"
  | "error"
  | "cancelled";

/** Client-visible OAuth flow status returned by /api/providers/oauth/*. */
export type OAuthFlow = {
  id: string;
  connectionId: string;
  providerKey: string;
  status: OAuthFlowStatus;
  authUrl?: string;
  instructions?: string;
  userCode?: string;
  error?: string;
  manualInputRequired?: boolean;
};

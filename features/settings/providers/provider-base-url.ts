/**
 * Client-side mirror of the base-URL rules in
 * `server/providers/provider-connections.ts` (`validateBaseUrl`). The server
 * remains the authority; this only gives an early, readable error in the
 * provider setup dialog.
 */

const BLOCKED_METADATA_HOSTS = new Set([
  "169.254.169.254",
  "metadata.google.internal",
  "metadata.google",
]);

export type ProviderBaseUrlResult =
  | { ok: true; value: string | undefined }
  | { ok: false; error: string };

/** Providers of kind "compatible" talk to a user-chosen HTTP endpoint. */
export function providerAcceptsCustomBaseUrl(provider: { kind?: string } | null | undefined): boolean {
  return provider?.kind === "compatible";
}

export function validateProviderBaseUrlInput(
  raw: string,
  options: { required?: boolean } = {},
): ProviderBaseUrlResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return options.required
      ? { ok: false, error: "Enter the base URL of your provider, for example https://host/v1." }
      : { ok: true, value: undefined };
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "Enter a full URL including http:// or https://." };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { ok: false, error: "Connection URL must use http or https." };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: "Connection URLs must not contain embedded credentials." };
  }
  if (BLOCKED_METADATA_HOSTS.has(parsed.hostname.toLowerCase())) {
    return { ok: false, error: "Cloud metadata endpoints are not allowed as provider URLs." };
  }
  return { ok: true, value: parsed.toString().replace(/\/$/, "") };
}

export type ProviderSetupPayloadInput = {
  providerKey: string;
  name: string;
  authTypes: string[];
  kind?: string;
  defaultBaseUrl?: string;
  baseUrlInput: string;
  secret: string;
};

export type ProviderSetupPayloadResult =
  | { ok: true; body: Record<string, unknown> }
  | { ok: false; error: string; field: "baseUrl" | "secret" };

/**
 * Builds the POST /api/providers body for the setup dialog's API-key path.
 * "Compatible" providers take a custom base URL and may omit the API key
 * (stored as an unauthenticated "local" connection when the provider allows it).
 */
export function buildProviderSetupPayload(input: ProviderSetupPayloadInput): ProviderSetupPayloadResult {
  const custom = providerAcceptsCustomBaseUrl(input);
  const secret = input.secret.trim();
  let baseUrl: string | undefined = input.defaultBaseUrl || undefined;
  if (custom) {
    const checked = validateProviderBaseUrlInput(input.baseUrlInput, { required: !input.defaultBaseUrl });
    if (!checked.ok) return { ok: false, error: checked.error, field: "baseUrl" };
    baseUrl = checked.value ?? baseUrl;
  }
  const keyOptional = custom && input.authTypes.includes("local");
  if (!secret && !keyOptional) {
    return { ok: false, error: "Enter your API key to continue.", field: "secret" };
  }
  return {
    ok: true,
    body: {
      providerKey: input.providerKey,
      slug: `${input.providerKey}-main`,
      label: input.name,
      authType: secret ? "api_key" : "local",
      ...(baseUrl ? { baseUrl } : {}),
      ...(secret ? { secret } : {}),
      enabled: true,
    },
  };
}

export function providerSetupKeyIsOptional(provider: { kind?: string; authTypes: string[] } | null | undefined): boolean {
  return !!provider && providerAcceptsCustomBaseUrl(provider) && provider.authTypes.includes("local");
}

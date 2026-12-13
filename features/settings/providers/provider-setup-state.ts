/**
 * Whether the account has a provider it can chat with, derived from the status payload.
 *
 * Keyed connections (API key, OAuth, account credentials) hold a saved secret. A connection without one,
 * such as the Claude Code CLI sign-in (the login lives in the CLI profile), a local endpoint or Google ADC,
 * counts once a check has succeeded and no error is outstanding. Until then it is "pending": the account
 * already has a connection that only needs finishing, which is different from having none.
 */
export type SetupProvider = { enabled: boolean; hasSecret: boolean; lastCheckedAt?: string | undefined; lastError?: string | undefined };

export type ProviderSetupState = "ready" | "pending" | "none";

export const providerIsReady = (provider: SetupProvider) =>
  provider.enabled && (provider.hasSecret || (Boolean(provider.lastCheckedAt) && !provider.lastError));

export function providerSetupState(
  status: { cursorSdkConfigured?: boolean; providers?: readonly SetupProvider[] | undefined } | null | undefined,
): ProviderSetupState {
  if (!status) return "none";
  const providers = status.providers ?? [];
  if (status.cursorSdkConfigured || providers.some(providerIsReady)) return "ready";
  return providers.some((provider) => provider.enabled) ? "pending" : "none";
}

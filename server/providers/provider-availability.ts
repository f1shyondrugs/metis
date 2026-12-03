// Pause only the native CLI adapters. Generic xAI and compatible endpoints
// are independent providers. Keep saved connection/profile data intact.
const pausedProviderKeys = new Set(["grok-build", "opencode"]);

export function isProviderPaused(providerKey: string): boolean {
  return pausedProviderKeys.has(providerKey);
}

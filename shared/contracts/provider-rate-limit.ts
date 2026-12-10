/** Only provider evidence with both an explicit limit and a future reset is resumable. */
export type ProviderRateLimit = {
  resetAt: string;
  detectedAt: string;
  source: "provider-field" | "retry-after" | "provider-message";
};

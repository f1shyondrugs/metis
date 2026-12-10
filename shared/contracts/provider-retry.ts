export type ProviderRetryPart = {
  type: "provider-retry";
  id: string;
  attempt: number;
  maxRetries: number;
  message: string;
  detail: string;
};

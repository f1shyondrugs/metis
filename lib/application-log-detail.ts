/**
 * Account-facing diagnostics are controlled text, not a redacted copy of a
 * stored exception. Exception messages can carry unlabelled secrets, raw
 * provider output, or content from an operation involving another scope.
 */
export type ApplicationLogDetail = { message: string; operation?: string; code?: string };

const apiOperations = new Map([
  ["/api/chats/[id]/fork", "Fork conversation"],
  ["/api/chats GET", "Load chats"],
  ["/api/chats POST", "Create chat"],
  ["/api/chats/events GET", "Read chat events"],
  ["/api/chat", "Send message"],
  ["/api/runs GET", "Load agent runs"],
  ["/api/runs POST", "Start agent run"],
  ["/api/runtime/events GET", "Read runtime events"],
  ["/api/projects GET", "Load projects"],
  ["/api/projects POST", "Create project"],
  ["/api/projects/[id] GET", "Load project"],
  ["/api/projects/[id] PATCH", "Update project"],
  ["/api/projects/[id]/agents GET", "Load project agents"],
  ["/api/projects/[id]/agents POST", "Add project agent"],
  ["issues", "Manage issues"],
]);

const diagnosticRules: ReadonlyArray<readonly [RegExp, ApplicationLogDetail]> = [
  [/\bSQLITE_(?:BUSY|LOCKED)\b|\bdatabase is locked\b/i, { message: "The database was busy. Try the action again in a moment.", code: "DATABASE_BUSY" }],
  [/\b(?:ETIMEDOUT|UND_ERR_CONNECT_TIMEOUT|TimeoutError)\b|\btimed out\b/i, { message: "The operation timed out.", code: "TIMEOUT" }],
  [/\b(?:ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN)\b|^failed to fetch\s*$|^networkerror when attempting to fetch resource\.?\s*$/i,
    { message: "A network connection failed. Check connectivity and try again.", code: "NETWORK_FAILURE" }],
  [/\b(?:status(?: code)?[ :=]+|http[ /]+)429\b|\brate limit exceeded\b/i, { message: "A request was rate-limited. Wait before retrying.", code: "RATE_LIMITED" }],
  [/\b(?:status(?: code)?[ :=]+|http[ /]+)413\b|^the conversation is too large to fork\s*$|^fork attachments exceed the copy limit\s*$/i, { message: "The request exceeded a size limit.", code: "SIZE_LIMIT" }],
  [/(?:^|\b)minified react error #185\b|^maximum update depth exceeded\b/i, { message: "The web interface entered a repeated update loop.", code: "REACT_185" }],
];

export function projectApplicationLogDetail(message: unknown, apiRoute: unknown): ApplicationLogDetail | undefined {
  const operation = typeof apiRoute === "string" ? apiOperations.get(apiRoute) : undefined;
  const diagnostic = typeof message === "string"
    ? diagnosticRules.find(([pattern]) => pattern.test(message))?.[1]
    : undefined;
  if (!operation && !diagnostic) return undefined;
  return {
    message: diagnostic?.message ?? "This action failed. A more specific diagnostic is not available.",
    ...(operation ? { operation } : {}),
    ...(diagnostic?.code ? { code: diagnostic.code } : {}),
  };
}

import { redactSensitiveData } from "@/server/agents/agent-trace";

const MAX_RESPONSE = 300;
const MAX_PARSE = 20_000;
const UNRECOGNISED = "Unrecognised error payload (not shown).";
const UNREADABLE = "Unreadable JSON error payload (not shown).";

export type ProviderHttpFailure = {
  status: number;
  /** Redacted, shortened provider response. Empty when the provider sent none. */
  response: string;
  message: string;
};

// Gateways in front of models (OpenRouter and friends) put the upstream reason into these fields only.
function responseReason(body: unknown): string {
  if (!body || typeof body !== "object") return "";
  const record = body as Record<string, unknown>;
  const error = record.error;
  if (typeof error === "string") return error;
  const detail = error && typeof error === "object" ? error as Record<string, unknown> : record;
  const metadata = detail.metadata as Record<string, unknown> | undefined;
  const text = [detail.message, detail.detail, metadata?.raw]
    .filter((value): value is string => typeof value === "string" && value.trim() !== "");
  const code = typeof detail.code === "string" || typeof detail.code === "number" ? String(detail.code) : "";
  if (!text.length) return "";
  return `${text.join(" | ")}${code ? ` (code ${code})` : ""}`;
}

// Model IDs such as "llama-4-maverick-17b-128e-instruct" are long but made of short words. Every other long
// run is treated as an opaque token.
function looksLikeName(run: string): boolean {
  const parts = run.split(/[-_]/);
  return parts.length >= 3
    && parts.some((part) => /^[a-z]{4,14}$/i.test(part))
    && parts.every((part) => /^(?:[A-Z]?[a-z]{0,14}|[A-Z]{1,8}|[a-z]{0,6}\d{1,4}[a-z]{0,3}|\d{5,8})$/.test(part));
}

// Only recognised error fields of a JSON body are shown, never the whole object: some servers echo the request.
export function redactProviderResponse(raw: string, secrets: readonly string[] = []): string {
  let reason = raw;
  if (/^\s*[[{]/.test(raw)) {
    try {
      reason = responseReason(JSON.parse(raw)) || UNRECOGNISED;
    } catch {
      reason = UNREADABLE;
    }
  }
  // The connection's own credential is removed literally, whatever its shape.
  for (const secret of secrets) if (secret.length >= 6) reason = reason.split(secret).join("[redacted]");
  const clean = (redactSensitiveData(reason.slice(0, MAX_PARSE), MAX_PARSE) as string)
    // Validation errors may quote the request; drop everything from the quoted request field on.
    .replace(/["']?\b(input|messages|prompt|content)["']?\s*:\s*[[{"'][\s\S]*$/i, "$1: [omitted]")
    .replace(/\b(authorization|x-api-key|api[-_ ]?key|cookie)(["']?\s*[:=]\s*)(?:(?:bearer|basic|token)\s+)?["']?[^\s"',;}]+/gi, "$1$2[redacted]")
    .replace(/(:\/\/)[^/\s@]+@/g, "$1[redacted]@")
    .replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ")
    .replace(/[A-Za-z0-9_-]{32,}/g, (run) => looksLikeName(run) ? run : "[redacted]")
    .replace(/\s{2,}/g, " ")
    .trim();
  return clean.length > MAX_RESPONSE ? `${clean.slice(0, MAX_RESPONSE - 1)}…` : clean;
}

/** Finds the HTTP failure inside a provider error, including wrapped causes. Null for non-HTTP errors. */
export function providerHttpFailure(
  error: unknown,
  providerName: string,
  secrets: readonly string[] = [],
): ProviderHttpFailure | null {
  const seen = new Set<unknown>();
  let value: unknown = error;
  while (value && typeof value === "object" && !seen.has(value) && seen.size < 8) {
    seen.add(value);
    const record = value as Record<string, unknown>;
    const status = Number(record.statusCode);
    if (Number.isInteger(status) && status >= 400 && status <= 599) {
      const response = typeof record.responseBody === "string"
        ? redactProviderResponse(record.responseBody.slice(0, MAX_PARSE), secrets)
        : "";
      // The SDK message is often only the status text, so a recognised response reason wins over it.
      const sdkReason = redactProviderResponse(error instanceof Error ? error.message : "", secrets);
      const recognised = response === UNRECOGNISED || response === UNREADABLE ? "" : response;
      const reason = recognised || sdkReason || response || "the provider sent no error details.";
      return { status, response, message: `${providerName} request failed (HTTP ${status}): ${reason}` };
    }
    value = record.cause ?? record.lastError;
  }
  return null;
}

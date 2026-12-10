import { providerProcessEnv } from "@/server/providers/process-env";

export function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function asString(value: unknown) {
  return typeof value === "string" ? value : "";
}

export function inheritedEnv(extra: Record<string, string | undefined> = {}) {
  return providerProcessEnv(extra);
}

export function parseToolInput(value?: string) {
  if (!value?.trim()) return {};
  try {
    return JSON.parse(value) as Record<string, unknown>;
  } catch {
    return { raw: value };
  }
}

export function streamErrorText(value: unknown) {
  if (value instanceof Error) return value.message;
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

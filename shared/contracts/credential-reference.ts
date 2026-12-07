/**
 * A whole-field routing reference, never a template. Account, destination and
 * secret resolution belong to the existing protected adapters.
 */
const uuid = "[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}";
const bound = new RegExp("^\\{\\{credentials\\.(browser|console)\\.(" + uuid + ")\\.(password|username|email)\\}\\}$");
const mcp = /^\{\{credentials\.mcp\.([a-z0-9][a-z0-9._-]{1,63})\.([A-Za-z_][A-Za-z0-9_]{0,127})\}\}$/;
export const credentialField = ["password", "username", "email"] as const;
export type CredentialFieldName = typeof credentialField[number];

export function vaultReference(adapter: "browser" | "console" | "mcp", entryId: string, field: string) {
  return `{{credentials.${adapter}.${entryId}.${field}}}`;
}

export function parseVaultReference(value: string) {
  const match = bound.exec(value);
  if (match && match[0] === value) {
    const [, adapter, entryId, field] = match;
    if (adapter === "console" && field !== "password") return null;
    return { adapter: adapter as "browser" | "console", entryId, field: field as CredentialFieldName };
  }
  const link = mcp.exec(value);
  return link && link[0] === value ? { adapter: "mcp" as const, entryId: link[1], field: link[2] } : null;
}

export function loginReferences(value: string[], adapter: "browser" | "console", expectedFields: readonly CredentialFieldName[]) {
  if (!value.length || value.length !== expectedFields.length) return null;
  let entryId: string | undefined;
  const fields = new Set<string>();
  for (const raw of value) {
    const ref = parseVaultReference(raw);
    if (!ref || ref.adapter !== adapter || entryId && ref.entryId !== entryId) return null;
    entryId = ref.entryId;
    fields.add(ref.field);
  }
  return entryId && fields.size === expectedFields.length && expectedFields.every(field => fields.has(field)) ? entryId : null;
}

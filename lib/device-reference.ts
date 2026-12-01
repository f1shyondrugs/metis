import type { ContextReference } from "./context";
import { getDatabase } from "./sqlite";

// Project only display metadata. No credentials, address, policy or capabilities.
// The window count is computed before filtering by id, so search and resolution
// agree on a distinct mention label even when two devices have the same name.
const inventory = `
  SELECT id, name, hostname, os, count(*) OVER (PARTITION BY name) AS sameName
  FROM remote_clients WHERE owner_id = ? AND revoked_at IS NULL AND status != 'revoked'`;
type Row = { id: string; name: string; hostname: string | null; os: string | null; sameName: number };
const singleLine = (value: string) => value.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, 160);
function deviceReference(row: Row) {
  const name = singleLine(row.name) || "Device";
  return {
    kind: "device" as const, id: row.id,
    label: row.sameName > 1 ? `${name} (${row.id.slice(0, 8)})` : name,
    ...(row.os ? { detail: singleLine(row.os) } : {}),
  };
}

export function searchDeviceReferences(ownerId: string) {
  const rows = getDatabase().prepare(inventory + " ORDER BY name, id").all(ownerId) as Row[];
  return rows.map(row => ({ reference: deviceReference(row), hostname: row.hostname ?? "" }));
}

export function resolveDeviceReference(ownerId: string | undefined, id: string): (ContextReference & { source: "explicit" }) | null {
  if (!ownerId) return null;
  const row = getDatabase().prepare(`SELECT * FROM (${inventory}) WHERE id = ?`).get(ownerId, id) as Row | undefined;
  return row ? {
    ...deviceReference(row), source: "explicit" as const,
    content: `Referenced remote device: client_id=${row.id}. This identifies the device; it grants no access. Check current availability and permissions before any requested action. Do not substitute a different device.`,
  } : null;
}

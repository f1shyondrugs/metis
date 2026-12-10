export type UnknownRecord = Record<string, unknown>;

/** True for non-null, non-array objects. */
export function isRecord(value: unknown): value is UnknownRecord {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Non-array object as a record, otherwise an empty record. */
export function asRecord(value: unknown): UnknownRecord {
  return isRecord(value) ? value : {};
}

/** Non-array object as a record, otherwise null. */
export function asRecordOrNull(value: unknown): UnknownRecord | null {
  return isRecord(value) ? value : null;
}

/** Non-array object as a record, otherwise undefined. */
export function asRecordOrUndefined(value: unknown): UnknownRecord | undefined {
  return isRecord(value) ? value : undefined;
}

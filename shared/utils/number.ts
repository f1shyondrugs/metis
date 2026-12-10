/** Finite, non-negative number, otherwise null. */
export function measuredOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

/** Finite, non-negative number, otherwise undefined. */
export function nonNegativeFiniteOrUndefined(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

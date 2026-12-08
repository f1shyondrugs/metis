/** Operator-only input. Never infer a backend from a failed login or request body. */
export function loginDeploymentMode(value = process.env.METIS_ORDINARY_BROWSER_MODE): "legacy" | "native-private" {
  if (!value || value === "legacy") return "legacy";
  if (value === "native-private") return value;
  throw Error("Unknown ordinary browser launch mode");
}
export function questionBackend(binding?: "native-private") {
  const backend = binding ?? "legacy";
  if (backend !== loginDeploymentMode()) throw Error("Original browser deployment unavailable");
  return backend;
}

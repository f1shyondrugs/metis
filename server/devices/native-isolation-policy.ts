import { CONTAINER_PROTECTED_LOGIN_MESSAGE, inContainerRuntime } from "../auth/protected-login-errors";

/** Operator opt-in, shared by the app and worker. Never supplied by a model. */
export function nativeIsolationEnabled(): boolean {
  return !inContainerRuntime() && process.env.METIS_NATIVE_ISOLATION === "1";
}

/** An operator chooses the host trust model; this never comes from a chat request. */
export function protectedLoginMode(): "isolated" | "trusted-root" | null {
  if (inContainerRuntime()) return null;
  if (nativeIsolationEnabled()) return "isolated";
  return process.env.METIS_PROTECTED_LOGIN_MODE === "trusted-root" ? "trusted-root" : null;
}

/** Credential services also support operators who deliberately retain root execution. */
export function requireProtectedLoginIsolation(): void {
  if (inContainerRuntime()) throw new Error(CONTAINER_PROTECTED_LOGIN_MESSAGE);
  if (process.platform !== "linux" || !protectedLoginMode()) {
    throw new Error("Protected logins require an explicitly enabled Linux credential deployment (isolated or trusted-root).");
  }
}

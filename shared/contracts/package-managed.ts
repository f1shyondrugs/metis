/**
 * Installations whose files belong to something outside Metis (a container image or a system
 * package) must not replace them with the in-app updater.
 *
 * `METIS_UPDATE_MANAGED_BY=pacman` is set by the units of the Arch package in packaging/aur.
 * Unlike `METIS_RUNTIME=docker` it only disables self-updates: native isolation, protected
 * logins and provider CLIs keep their normal behaviour.
 */
import { CONTAINER_UPDATE_COMMAND, CONTAINER_UPDATE_UNSUPPORTED, isContainerRuntime } from "./container-runtime";

export const PACKAGE_UPDATE_UNSUPPORTED = {
  code: "PACKAGE_UPDATE_UNSUPPORTED",
  message: "This server is managed by pacman. Update the metis-server package with pacman or your AUR helper instead of the in-app updater.",
} as const;

/** Why in-app updates are off for this installation, or null when they are allowed. */
export function externalUpdateBlock(env: Record<string, string | undefined> = process.env) {
  if (isContainerRuntime(env)) return { status: "container", command: CONTAINER_UPDATE_COMMAND, ...CONTAINER_UPDATE_UNSUPPORTED } as const;
  if (env.METIS_UPDATE_MANAGED_BY === "pacman") return { status: "package", command: undefined, ...PACKAGE_UPDATE_UNSUPPORTED } as const;
  return null;
}

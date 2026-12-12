/**
 * The Metis container image sets METIS_RUNTIME=docker. It is separate from the legacy METIS_DOCKER flag,
 * which belongs to the removed multi-service layout and rewrites service URLs.
 */
export function isContainerRuntime(env: Record<string, string | undefined> = process.env): boolean {
  return env.METIS_RUNTIME === "docker";
}

export const CONTAINER_UPDATE_COMMAND = "docker compose pull && docker compose up -d";

export const CONTAINER_UPDATE_UNSUPPORTED = {
  code: "CONTAINER_UPDATE_UNSUPPORTED",
  message: `In-app updates are not available in the Metis container. Update by pulling a new image: ${CONTAINER_UPDATE_COMMAND}`,
} as const;

export const CONTAINER_FEATURE_UNSUPPORTED = {
  code: "CONTAINER_FEATURE_UNSUPPORTED",
  isolation:
    "Native isolation is not supported in the Metis container. Use the native installer if you need it.",
  protectedLogin:
    "Protected logins, SSH/sudo logins and vault reuse are not supported in the Metis container. Use the native installer for them. Never enter credentials through ordinary chat or ask_user.",
  claudeCli:
    "Claude Code CLI sign-in is not supported in the Metis container, because it needs the native installer's isolated runtime.",
} as const;

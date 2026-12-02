import { isDockerEnv } from "./docker-urls.mjs";

/** Only native Linux operations that actually run as the mapped OS identity
 * may use the workspace as a starting directory rather than a path fence.
 * Development launchers and containers keep their explicit workspace scope. */
export function usesMappedLinuxFileAccess(identity, env = process.env) {
  const processUid = process.getuid?.();
  return process.platform === "linux" && Number.isInteger(identity?.uid) &&
    identity.uid >= 0 && Number.isInteger(identity?.gid) && identity.gid >= 0 &&
    (processUid === 0 || processUid === identity.uid) &&
    !isDockerEnv(env) && !env.METIS_DEVELOPMENT_BROKER && !env.METIS_DEVELOPMENT_EXEC;
}

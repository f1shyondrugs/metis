export function usesMappedLinuxFileAccess(
  identity: { uid?: number; gid?: number } | null | undefined,
  env?: NodeJS.ProcessEnv,
): boolean;

import { logError } from "./error-logs";

/** Records a refused request for a feature the container image does not offer. */
export function logContainerUnsupported(feature: string, code: string) {
  logError({ level: "warn", source: "api", message: `${code}: ${feature} is not available in the container runtime.`, context: { feature, code } });
}

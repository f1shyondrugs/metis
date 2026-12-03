import { getAppearanceSettings } from "../settings/appearance-settings";
import { createDefaultAppearanceState, getSelectedTheme } from "../../shared/ui/appearance-storage";
import { resolveThemeVariables } from "../../shared/ui/appearance-theme";

/** Only the selected, validated account theme crosses the device connection. */
export function getRemoteClientAppearance(ownerId: string) {
  const record = getAppearanceSettings(ownerId);
  const theme = getSelectedTheme(record.state ?? createDefaultAppearanceState());
  return { version: 1 as const, revision: record.revision, mode: theme.mode, variables: resolveThemeVariables(theme) };
}

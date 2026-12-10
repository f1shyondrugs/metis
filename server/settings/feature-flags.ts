import { config } from "@/server/runtime/config";
import type { GlobalModelSettings } from "@/server/db/types";

import { advancedFeatureDefault, getAdvancedOptions } from "@/server/settings/server-advanced-options";

export type FeatureFlags = {
  plans: boolean;
  notes: boolean;
  recovery: boolean;
  askUserTimeout: boolean;
  voiceInput: boolean;
  browser: boolean;
};

export function featureFlags(settings?: GlobalModelSettings): FeatureFlags {
  const { overrides } = getAdvancedOptions();
  return {
    plans: settings?.featureFlags?.plans ?? advancedFeatureDefault("plans", overrides).effective,
    notes: settings?.featureFlags?.notes ?? advancedFeatureDefault("notes", overrides).effective,
    recovery: settings?.featureFlags?.recovery ?? advancedFeatureDefault("recovery", overrides).effective,
    askUserTimeout: settings?.featureFlags?.askUserTimeout ?? advancedFeatureDefault("askUserTimeout", overrides).effective,
    voiceInput: settings?.featureFlags?.voiceInput ?? advancedFeatureDefault("voiceInput", overrides).effective,
    browser: settings?.featureFlags?.browser ?? advancedFeatureDefault("browser", overrides).effective,
  };
}

export function publicFeatureFlags(settings?: GlobalModelSettings) {
  return {
    ...featureFlags(settings),
    appName: config.appName,
  };
}


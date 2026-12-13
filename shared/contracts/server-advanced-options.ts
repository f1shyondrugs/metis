export const advancedOptionGroups = ["Browser and PDF", "Worker", "Provider timeouts", "Feature defaults"] as const;
type Group = typeof advancedOptionGroups[number];
type Numeric = {group: Group; label: string; kind: "number"; min: number; max: number; unit?: string; help?: string; minimumWhenEnabled?: number};
type Toggle = {group: Group; label: string; kind: "boolean"; help?: string};
export type AdvancedOption = Numeric | Toggle;

export const advancedOptions = {
  browserContexts: { group: "Browser and PDF", label: "Browser sessions", kind: "number", min: 1, max: 32, help: "Maximum simultaneous browser contexts." },
  browserTabs: { group: "Browser and PDF", label: "Browser tabs", kind: "number", min: 1, max: 256 },
  browserStarts: { group: "Browser and PDF", label: "Simultaneous browser and PDF starts", kind: "number", min: 1, max: 8 },
  pdfConcurrent: { group: "Browser and PDF", label: "PDF exports at once", kind: "number", min: 1, max: 4 },
  workerPollMs: { group: "Worker", label: "Queue check interval", kind: "number", min: 250, max: 5000, unit: "ms" },
  workerMemoryMb: { group: "Worker", label: "Memory reserved per starting job", kind: "number", min: 64, max: 32768, unit: "MiB", help: "This reservation does not relax host memory limits." },
  workerMemoryFreeFloorMb: { group: "Worker", label: "Minimum free host memory", kind: "number", min: 128, max: 32768, unit: "MiB", help: "Metis may use any other available host memory; this much always stays free for other programs. Default 1024 MiB." },
  workerMaxJobSeconds: { group: "Worker", label: "Maximum job duration", kind: "number", min: 0, max: 86400, unit: "s", minimumWhenEnabled: 60, help: "0 means no separate worker limit. Account and other limits still apply." },
  workerCrashRetries: { group: "Worker", label: "Retries after a worker crash", kind: "number", min: 0, max: 5 },
  providerIdleSeconds: { group: "Provider timeouts", label: "Streaming silence timeout", kind: "number", min: 60, max: 14400, unit: "s", help: "Also used for buffered providers when no buffered override is set." },
  providerBufferedSeconds: { group: "Provider timeouts", label: "Buffered provider silence timeout", kind: "number", min: 60, max: 14400, unit: "s" },
  providerToolSeconds: { group: "Provider timeouts", label: "Silence timeout while a tool runs", kind: "number", min: 60, max: 14400, unit: "s", help: "The active tool timeout is never lower than its provider's silence timeout." },
  plans: { group: "Feature defaults", label: "Plans", kind: "boolean" },
  notes: { group: "Feature defaults", label: "Notebooks", kind: "boolean" },
  recovery: { group: "Feature defaults", label: "Recovery", kind: "boolean" },
  askUserTimeout: { group: "Feature defaults", label: "Ask-user timeouts", kind: "boolean" },
  voiceInput: { group: "Feature defaults", label: "Voice input", kind: "boolean" },
  browser: { group: "Feature defaults", label: "Browser workspace", kind: "boolean" },
} as const satisfies Record<string, AdvancedOption>;

export type AdvancedOptionKey = keyof typeof advancedOptions;
export const advancedOptionKeys = Object.keys(advancedOptions) as AdvancedOptionKey[];
export type AdvancedOptionValue = number | boolean;
export type AdvancedOverrides = Partial<Record<AdvancedOptionKey, AdvancedOptionValue>>;
export type AdvancedOptionState = {
  effective: AdvancedOptionValue | null;
  source: "override" | "environment" | "default";
};
export type AdvancedSettingsSnapshot = {
  revision: number;
  overrides: AdvancedOverrides;
  settings: Record<AdvancedOptionKey, AdvancedOptionState>;
};

export function validAdvancedValue(key: AdvancedOptionKey, value: unknown): value is AdvancedOptionValue {
  const definition: AdvancedOption = advancedOptions[key];
  return definition.kind === "boolean" ? typeof value === "boolean" :
    typeof value === "number" && Number.isSafeInteger(value) && value >= definition.min &&
      value <= definition.max && (value === 0 || !definition.minimumWhenEnabled || value >= definition.minimumWhenEnabled);
}

export function validAdvancedOverrides(value: unknown): value is AdvancedOverrides {
  return !!value && typeof value === "object" && !Array.isArray(value) &&
    Object.entries(value).every(([key, item]) =>
      Object.hasOwn(advancedOptions, key) && validAdvancedValue(key as AdvancedOptionKey, item));
}

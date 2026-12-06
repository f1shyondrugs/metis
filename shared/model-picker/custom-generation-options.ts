// An internal selection entry, never a provider parameter name.
export const CUSTOM_GENERATION_OPTIONS_ID = "_metis_custom_generation";
export const MAX_CUSTOM_MODEL_JSON_LENGTH = 4096;

type GenerationValue = number | string | string[];
export type CustomGenerationOptions = Record<string, GenerationValue>;
type Validator = (value: unknown) => value is GenerationValue;

const numberIn = (min: number, max: number, integer = false): Validator =>
  (value): value is number => typeof value === "number" && Number.isFinite(value)
    && value >= min && value <= max && (!integer || Number.isInteger(value));
const isStop = (value: unknown): value is string | string[] => {
  const valid = (item: unknown) => typeof item === "string" && item.length > 0 && item.length <= 256;
  return valid(value) || (Array.isArray(value) && value.length > 0 && value.length <= 8 && value.every(valid));
};

// Compatible chat endpoints differ in the sampling keys they implement.
// Never pass transport, model identity, context limits, messages or tools here.
const compatibleFields = {
  temperature: numberIn(0, 2),
  top_p: numberIn(0, 1),
  presence_penalty: numberIn(-2, 2),
  frequency_penalty: numberIn(-2, 2),
  seed: numberIn(-2147483648, 2147483647, true),
  stop: isStop,
  top_k: numberIn(0, 1000, true),
  min_p: numberIn(0, 1),
  repeat_penalty: numberIn(0.01, 4),
  repetition_penalty: numberIn(0.01, 4),
} satisfies Record<string, Validator>;

export function customGenerationFields(providerId: string | undefined) {
  return providerId === "compatible" || providerId === "ollama" ? Object.keys(compatibleFields) : [];
}

export function validCustomGenerationValue(providerId: string | undefined, key: string, value: unknown): value is GenerationValue {
  return customGenerationFields(providerId).includes(key)
    && (compatibleFields as Record<string, Validator>)[key](value);
}

export function parseCustomGenerationEntry(raw: unknown, providerId: string | undefined): CustomGenerationOptions | undefined {
  if (typeof raw !== "string" || raw.length > MAX_CUSTOM_MODEL_JSON_LENGTH) return;
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object" || Array.isArray(value)) return;
    const entries = Object.entries(value);
    if (!entries.length || entries.some(([key, item]) => !validCustomGenerationValue(providerId, key, item))) return;
    return Object.fromEntries(entries) as CustomGenerationOptions;
  } catch {
    return;
  }
}

export function customGenerationOptionsFromParams(params: ReadonlyArray<{id: string; value: string}> | undefined, providerId: string | undefined) {
  const extras = params?.filter(param => param?.id === CUSTOM_GENERATION_OPTIONS_ID) ?? [];
  if (extras.length !== 1) return;
  return parseCustomGenerationEntry(extras[0].value, providerId);
}

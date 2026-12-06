import {
  canonicalParamId, modelParametersForModel, normalizeParameterValue, sanitizeModelParams,
  type ModelParameterModel, type ModelParamSelection,
} from "./model-params";
import {
  CUSTOM_GENERATION_OPTIONS_ID, MAX_CUSTOM_MODEL_JSON_LENGTH, customGenerationOptionsFromParams,
  validCustomGenerationValue, type CustomGenerationOptions,
} from "./custom-generation-options";

type Result = { params: ModelParamSelection[]; error?: never } | { error: string; params?: never };

export function applyCustomModelOptions(model: ModelParameterModel, previous: ModelParamSelection[], raw: string): Result {
  if (raw.length > MAX_CUSTOM_MODEL_JSON_LENGTH) return { error: "Model options JSON is too large." };
  let input: unknown;
  try { input = JSON.parse(raw); } catch { return { error: "Enter valid JSON." }; }
  if (!input || typeof input !== "object" || Array.isArray(input)) return { error: "Enter a JSON object with option names as keys." };

  const definitions = new Map(modelParametersForModel(model).map(option => [option.id, option]));
  const next = new Map(sanitizeModelParams(model, previous)
    .filter(option => option.id !== CUSTOM_GENERATION_OPTIONS_ID).map(option => [option.id, option]));
  const custom: CustomGenerationOptions = {};
  const used = new Set<string>();
  for (const [key, value] of Object.entries(input)) {
    const id = canonicalParamId(key);
    if (used.has(id)) return { error: `“${key}” duplicates another model option.` };
    used.add(id);
    const definition = definitions.get(id);
    if (definition) {
      const normalized = typeof value === "string" || typeof value === "number" || typeof value === "boolean"
        ? normalizeParameterValue(definition, String(value)) : undefined;
      if (normalized === undefined) return { error: `Invalid value for “${key}” on this model.` };
      next.set(id, { id, value: normalized });
    } else {
      if (!validCustomGenerationValue(model.providerId, key, value)) {
        return { error: `“${key}” is not a supported option or has an invalid value.` };
      }
      custom[key] = value;
    }
  }
  if (Object.keys(custom).length) {
    next.set(CUSTOM_GENERATION_OPTIONS_ID, { id: CUSTOM_GENERATION_OPTIONS_ID, value: JSON.stringify(custom) });
  }
  return { params: sanitizeModelParams(model, [...next.values()]) };
}

export function customModelOptionsEditorText(model: ModelParameterModel, params: ModelParamSelection[]) {
  const values = sanitizeModelParams(model, params).filter(entry => entry.id !== CUSTOM_GENERATION_OPTIONS_ID);
  const known = values.map(({id, value}) => [id, value === "true" || value === "false" ? value === "true" : value]);
  return JSON.stringify({ ...Object.fromEntries(known), ...customGenerationOptionsFromParams(params, model.providerId) }, null, 2);
}

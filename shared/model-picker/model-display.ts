import type { ModelInfo, ModelParamSelection } from "@/shared/model-picker/model-types";
import { formatContextWindow, contextWindowForSelection } from "@/shared/model-picker/context-window";

export function modelDisplayName(model: ModelInfo) {
  return model.displayName;
}

export function contextSelectionLabel(model: ModelInfo, params: ModelParamSelection[]) {
  const parameter = model.parameters?.find((entry) => entry.id === "context");
  if (!parameter) return undefined;
  const value = params.find((entry) => entry.id === "context")?.value
    || model.defaultParams?.find((entry) => entry.id === "context")?.value;
  if (parameter.customNumber && value) return formatContextWindow(contextWindowForSelection(model, params));
  return parameter.values.find((entry) => entry.value === value)?.displayName || value;
}

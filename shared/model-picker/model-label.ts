import type { ContextDisplayBudget } from "@/shared/model-picker/chat-context-usage";
import type { ModelInfo, ModelParamSelection, ModelParameter } from "@/shared/model-picker/model-types";
import { contextWindowForModel, contextWindowForSelection, formatContextWindow } from "@/shared/model-picker/context-window";

function paramSelection(
  model: ModelInfo,
  params: ModelParamSelection[],
  id: string,
): { param: ModelParameter; value: string } | null {
  const param = model.parameters?.find((p) => p.id === id);
  if (!param) return null;
  const value =
    params.find((p) => p.id === id)?.value ??
    model.defaultParams?.find((p) => p.id === id)?.value ??
    "";
  if (!value) return null;
  return { param, value };
}

function displayLabel(param: ModelParameter, value: string): string {
  const match = param.values.find((v) => v.value === value);
  return (match?.displayName || value).replace(/\u200b/g, "").trim();
}

/** The thinking level and Fast mode of the current selection, only when they are active. */
export function modelPresenceOptions(
  model: ModelInfo,
  params: ModelParamSelection[],
): { thinking: string; fast: boolean } {
  const effort =
    paramSelection(model, params, "effort") ||
    paramSelection(model, params, "reasoning");
  let thinking = "";
  if (effort && effort.value !== "false" && effort.value !== "none") {
    thinking = effort.value === "true" ? "Thinking" : displayLabel(effort.param, effort.value);
    // Providers that only report raw levels ("high") still read as a label.
    if (thinking === effort.value) thinking = thinking.charAt(0).toUpperCase() + thinking.slice(1);
  }
  const fast =
    paramSelection(model, params, "speed")?.value === "fast" ||
    paramSelection(model, params, "fast")?.value === "true";
  return { thinking, fast };
}

/**
 * Secondary attrs after the model name:
 * `<context> <effort|reasoning> <Fast if on>`
 */
export function modelAttrSummary(
  model: ModelInfo,
  params: ModelParamSelection[],
  contextBudget?: ContextDisplayBudget,
): string {
  const parts: string[] = [];

  const context = paramSelection(model, params, "context");
  if (contextBudget?.kind === "reported") {
    parts.push(formatContextWindow(contextBudget.total));
  } else if (contextBudget?.kind !== "estimated" && !(contextBudget?.kind === "unknown" && !context)) {
    if (context) parts.push(context.param.customNumber
      ? formatContextWindow(contextWindowForSelection(model, params))
      : displayLabel(context.param, context.value));
    else {
      const windowLabel = formatContextWindow(contextWindowForModel(model));
      if (windowLabel) parts.push(windowLabel);
    }
  }

  const effort =
    paramSelection(model, params, "effort") ||
    paramSelection(model, params, "reasoning");
  if (
    effort &&
    effort.value !== "false" &&
    effort.value !== "none"
  ) {
    parts.push(displayLabel(effort.param, effort.value));
  }

  const speed = paramSelection(model, params, "speed");
  if (speed && speed.value !== "default") {
    parts.push(displayLabel(speed.param, speed.value));
  } else {
    const fast = paramSelection(model, params, "fast");
    if (fast?.value === "true") parts.push("Fast");
  }

  return parts.join(" ");
}

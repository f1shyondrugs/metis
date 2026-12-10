type CodexReasoningEffort = "minimal" | "low" | "medium" | "high" | "xhigh" | "max" | "ultra" | "persistent";

const CODEX_REASONING_EFFORTS = new Set<CodexReasoningEffort>([
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
  "ultra",
  "persistent",
]);

export function codexReasoningEffortForSelection(
  modelId: string,
  params?: ReadonlyArray<{ id: string; value: string }> | null,
): CodexReasoningEffort | undefined {
  if (!/^(?:gpt[-_.]?(?:5|6)|codex)/i.test(modelId.trim())) return undefined;
  const value = params?.find(
    (param) => param.id === "effort" || param.id === "reasoning",
  )?.value;
  return value && CODEX_REASONING_EFFORTS.has(value as CodexReasoningEffort)
    ? (value as CodexReasoningEffort)
    : undefined;
}

export function codexServiceTierForSelection(
  params?: ReadonlyArray<{ id: string; value: string }> | null,
): string | undefined {
  const selected = params?.find((param) => param.id === "speed" || param.id === "fast");
  if (!selected) return undefined;
  if (selected.id === "fast") {
    if (selected.value === "true") return "fast";
    if (selected.value === "false") return "default";
  }
  const value = selected.value.trim();
  return /^[a-z0-9_-]{1,64}$/i.test(value) ? value : undefined;
}

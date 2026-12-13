"use client";
import { useMemo } from "react";
import type { Msg } from "@/shared/contracts/chat-client";
import { modelAccountGroups, modelAccountKey, modelAccountLabel } from "@/shared/model-picker/model-account-groups";
import { modelForSelection, unavailableClaudeSelectionLabel } from "@/shared/model-picker/model-selection";
import type { ModelInfo, ModelParamSelection } from "@/shared/model-picker/model-types";
import { usePlanUsageSnapshot, usageForSelectedProvider } from "@/features/chat/composer/quota-gauges";
import { contextPressure, contextWindowForSelection, estimateContextTokens } from "@/shared/model-picker/context-window";
import { claudeResolvedModelId, contextDisplayBudget, selectContextSample, type ChatContextUsage } from "@/shared/model-picker/chat-context-usage";
import { modelAttrSummary } from "@/shared/model-picker/model-label";
import { parseModelKey } from "@/shared/model-picker/types";
import { deriveMessageTokens } from "@/features/chat/transcript/message-projection";
import { modelDisplayName, contextSelectionLabel } from "@/shared/model-picker/model-display";
import { useRefreshSelectedPlanUsage } from "@/features/chat/composer/use-chat-model-effects";
import type { ConfiguredModelProvider } from "@/features/chat/session/chat-preference-contract";

type SelectedModelContextInputs = {
  authed: boolean | null;
  busy: boolean;
  activeChatId: string | null;
  messages: Msg[];
  models: ModelInfo[];
  configuredModelProviders: ConfiguredModelProvider[];
  modelsLoaded: boolean;
  modelId: string;
  modelParams: ModelParamSelection[];
  projectModel: unknown;
  chatModelChain: { chain: { name: string } | null };
  durableContext: { chatId: string; revision: number; usage: ChatContextUsage } | undefined;
};

export function useSelectedModelContext({
  authed, busy, activeChatId, messages, models, configuredModelProviders, modelsLoaded, modelId, modelParams,
  projectModel, chatModelChain, durableContext,
}: SelectedModelContextInputs) {
  const availableProviders = modelAccountGroups(models, configuredModelProviders);
  const selectedKey = parseModelKey(modelId);
  const selectedProvider = availableProviders.find((provider) => provider.value === modelAccountKey({ id: modelId }));
  const selectedConnection = selectedKey.connectionId
    ? configuredModelProviders.find((provider) => provider.id === selectedKey.connectionId)
    : undefined;
  const listedSelection = modelForSelection(models, modelId);
  const unavailableLabel = unavailableClaudeSelectionLabel({
    loaded: modelsLoaded, running: busy, locked: Boolean(projectModel || chatModelChain.chain),
    listed: Boolean(listedSelection), connection: selectedConnection,
  });
  const selectedModel =
    listedSelection ||
    (() => {
      const displayName = selectedKey.modelId || modelId || "Select a model";
      return {
        id: modelId,
        displayName,
        providerId: selectedKey.providerKey,
        providerName: selectedProvider?.label,
        connectionId: selectedKey.connectionId,
        connectionLabel: selectedConnection?.label,
      } satisfies ModelInfo;
    })();
  const selectedAccountLabel = modelAccountLabel(selectedModel, availableProviders);
  const selectedModelLabel = unavailableLabel ?? ((!projectModel && chatModelChain.chain ? chatModelChain.chain.name + " · " : "") + modelDisplayName(selectedModel) + (selectedAccountLabel ? " · " + selectedAccountLabel : ""));
  const selectedContextWindow = contextWindowForSelection(selectedModel, modelParams);
  const contextUsage = durableContext?.chatId === activeChatId ? durableContext.usage : undefined;
  const latestUsage = selectContextSample(contextUsage, {
    ...selectedKey,
    connectionId: selectedKey.connectionId ?? selectedModel.connectionId,
    contextWindow: selectedContextWindow,
    resolvedModelId: claudeResolvedModelId(selectedModel.displayName),
  });
  const draftContextTokens = useMemo(() => activeChatId ? 0 : messages.reduce(
    (total, message) => total + deriveMessageTokens(message, [message.role, message.content, message.tools], () =>
      estimateContextTokens({ role: message.role, content: message.content, tools: message.tools || [] })),
    0,
  ), [activeChatId, messages]);
  // A Claude Code session keeps its own context; a whole-transcript estimate
  // is not what Claude holds. Show no count until Claude reports one.
  const nativeContextUnknown = Boolean(activeChatId) && !latestUsage
    && (selectedModel.providerId ?? selectedKey.providerKey) === "claude-code";
  const contextReady = (!activeChatId || contextUsage !== undefined) && !nativeContextUnknown;
  const contextUsed = latestUsage?.used ?? contextUsage?.estimatedTokens ?? draftContextTokens;
  const contextBudget = contextDisplayBudget(selectedModel, modelParams, latestUsage);
  const contextEstimated = latestUsage?.estimated ?? true;
  const contextSelection = contextSelectionLabel(selectedModel, modelParams);
  const contextCompacting = busy && (contextEstimated || contextUsed <= contextBudget.total) && contextPressure(contextUsed, contextBudget.total).compactRecommended;
  const { snapshot: planUsageSnapshot, refresh: refreshPlanUsage } = usePlanUsageSnapshot(Boolean(authed));
  const selectedUsage = usageForSelectedProvider(planUsageSnapshot, {
    providerId: selectedModel.providerId,
    providerName: selectedModel.providerName,
    connectionLabel: selectedModel.connectionLabel,
    connectionId: selectedKey.connectionId || selectedModel.connectionId,
    modelId: selectedKey.modelId || selectedModel.id,
  });
  const usageSelectionKey = `${selectedModel.providerId || ""}|${selectedKey.connectionId || ""}|${selectedKey.modelId || ""}`;
  useRefreshSelectedPlanUsage(() => ({
    authed, refreshPlanUsage,
  }), [authed, usageSelectionKey, busy, refreshPlanUsage]);
  const selectedUsageProviderName =
    selectedModel.connectionLabel ||
    selectedModel.providerName ||
    selectedProvider?.label ||
    selectedKey.providerKey;
  const selectedAttrs = unavailableLabel ? "" : modelAttrSummary(selectedModel, modelParams, contextBudget);
  return {
    availableProviders, selectedModel, selectedModelLabel, latestUsage, contextReady, contextUsed, contextBudget,
    contextEstimated, contextSelection, contextCompacting, planUsageSnapshot, refreshPlanUsage, selectedUsage,
    selectedUsageProviderName, selectedAttrs,
  };
}

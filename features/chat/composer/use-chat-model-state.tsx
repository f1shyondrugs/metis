"use client";
import { useRef, useState } from "react";
import { createChatModelSettingsQueue } from "@/features/chat/session/chat-model-settings";
import type { ModelInfo, ModelParamSelection } from "@/shared/model-picker/model-types";
import { DEFAULT_RUNTIME_MODE, type RuntimeMode } from "@/shared/contracts/runtime-mode";
import type { AgentMode } from "@/server/db/store";
import { ConfiguredModelProvider } from "@/features/chat/session/chat-preference-contract";

export function useChatModelState() {
  const [modelId, setModelId] = useState("");
  const [modes, setModes] = useState<AgentMode[]>([]);
  const [modeId, setModeId] = useState("agent");
  const [runtimeMode, setRuntimeMode] = useState<RuntimeMode>(DEFAULT_RUNTIME_MODE);
  const [defaultModelId, setDefaultModelId] = useState("");
  const [defaultModelParams, setDefaultModelParams] = useState<ModelParamSelection[]>([]);
  const [modelParamsByModel, setModelParamsByModel] = useState<Record<string, ModelParamSelection[]>>({});
  const [lastModelByProvider, setLastModelByProvider] = useState<Record<string, string>>({});
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [configuredModelProviders, setConfiguredModelProviders] = useState<ConfiguredModelProvider[]>([]);
  const [modelsLoaded, setModelsLoaded] = useState(false);
  const [providerSetupOpen, setProviderSetupOpen] = useState(false);
  const [modelSearch, setModelSearch] = useState("");
  const [modelSearchOpen, setModelSearchOpen] = useState(false);
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const [mobileModelMenuOpen, setMobileModelMenuOpen] = useState(false);
  const [modelParams, setModelParams] = useState<ModelParamSelection[]>([]);
  const [customModelInputs, setCustomModelInputs] = useState<Record<string, string>>({});
  const [favoriteModelKeys, setFavoriteModelKeys] = useState<string[]>([]);
  const [modelProviderFilter, setModelProviderFilter] = useState("all");
  const [chainSelectionBusy, setChainSelectionBusy] = useState(false);
  const chainSelectionBusyRef = useRef(false);
  const [subagentModelEnabled, setSubagentModelEnabled] = useState(false);
  const [subagentModelId, setSubagentModelId] = useState("");
  const [subagentModelParams, setSubagentModelParams] = useState<ModelParamSelection[]>([]);
  const modelSearchRef = useRef<HTMLInputElement>(null);
  const chatModelSettingsRef = useRef<ReturnType<typeof createChatModelSettingsQueue> | null>(null);
  const modelSelectionRequestRef = useRef<{
    version: number;
    chatId: string | null;
    chatVersion: number;
    pending: boolean;
    confirmed: { modelId: string; modelParams: ModelParamSelection[] };
  } | null>(null);
  return {
    modelId, setModelId, modes, setModes, modeId, setModeId, runtimeMode, setRuntimeMode,
    defaultModelId, setDefaultModelId, defaultModelParams, setDefaultModelParams, modelParamsByModel,
    setModelParamsByModel, lastModelByProvider, setLastModelByProvider, models, setModels,
    configuredModelProviders, setConfiguredModelProviders, modelsLoaded, setModelsLoaded,
    providerSetupOpen, setProviderSetupOpen, modelSearch, setModelSearch, modelSearchOpen,
    setModelSearchOpen, modelMenuOpen, setModelMenuOpen, mobileModelMenuOpen, setMobileModelMenuOpen,
    modelParams, setModelParams, customModelInputs, setCustomModelInputs, favoriteModelKeys,
    setFavoriteModelKeys, modelProviderFilter, setModelProviderFilter, chainSelectionBusy,
    setChainSelectionBusy, chainSelectionBusyRef, subagentModelEnabled, setSubagentModelEnabled,
    subagentModelId, setSubagentModelId, subagentModelParams, setSubagentModelParams, modelSearchRef,
    chatModelSettingsRef, modelSelectionRequestRef,
  };
}

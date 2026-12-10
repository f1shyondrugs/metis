"use client";
import { useCallback } from "react";
import { toast } from "sonner";
import { modelForSelection } from "@/shared/model-picker/model-selection";
import type { ModelInfo, ModelParamSelection } from "@/shared/model-picker/model-types";
import { MODEL_STORAGE_KEY, PARAMS_STORAGE_KEY } from "@/shared/model-picker/client-model-selection";
import type { AgentMode } from "@/server/db/types";
import { ConfiguredModelProvider } from "@/features/chat/session/chat-preference-contract";
import { MODE_STORAGE_KEY } from "@/features/chat/session/chat-preference-contract";

type UseLoadChatModesBindings = {
  setModes: React.Dispatch<React.SetStateAction<import("@/server/db/types").AgentMode[]>>;
  activeChatIdRef: React.RefObject<string | null>;
  setModeId: React.Dispatch<React.SetStateAction<string>>;
};
export function useLoadChatModes(read: () => UseLoadChatModesBindings, dependencies: React.DependencyList) {
  const loadModes = useCallback(async () => {
    const {
      setModes, activeChatIdRef, setModeId,
    } = read();
    const res = await fetch("/api/modes", { cache: "no-store" });
    if (!res.ok) return;
    const data = (await res.json()) as { modes?: AgentMode[] };
    const available = data.modes || [];
    setModes(available);
    if (!activeChatIdRef.current) {
      const saved = typeof window !== "undefined" ? localStorage.getItem(MODE_STORAGE_KEY) : null;
      if (saved && available.some((mode) => mode.id === saved)) setModeId(saved);
    }
  }, dependencies);
  return loadModes;
}

type UseLoadChatModelsBindings = {
  setModels: React.Dispatch<React.SetStateAction<import("@/shared/model-picker/model-types").ModelInfo[]>>;
  setConfiguredModelProviders: React.Dispatch<React.SetStateAction<import("@/features/chat/session/chat-preference-contract").ConfiguredModelProvider[]>>;
  setModelsLoaded: React.Dispatch<React.SetStateAction<boolean>>;
  setDefaultModelId: React.Dispatch<React.SetStateAction<string>>;
  activeChatIdRef: React.RefObject<string | null>;
  setModelId: React.Dispatch<React.SetStateAction<string>>;
  setDefaultModelParams: React.Dispatch<React.SetStateAction<import("@/shared/model-picker/model-types").ModelParamSelection[]>>;
  setModelParams: React.Dispatch<React.SetStateAction<import("@/shared/model-picker/model-types").ModelParamSelection[]>>;
};
export function useLoadChatModels(read: () => UseLoadChatModelsBindings, dependencies: React.DependencyList) {
  const loadModels = useCallback(async () => {
    const {
      setModels, setConfiguredModelProviders, setModelsLoaded, setDefaultModelId, activeChatIdRef,
      setModelId, setDefaultModelParams, setModelParams,
    } = read();
    try {
      const res = await fetch("/api/models", { cache: "no-store" });
      if (!res.ok) throw new Error("Failed to load models");
      const data = (await res.json()) as {
      models: ModelInfo[];
      defaultModelId?: string;
      providers?: ConfiguredModelProvider[];
      };
      setModels(data.models);
      setConfiguredModelProviders(data.providers || []);
      setModelsLoaded(true);

    const savedModel =
      typeof window !== "undefined"
        ? localStorage.getItem(MODEL_STORAGE_KEY)
        : null;
    const nextModelId =
      (savedModel && modelForSelection(data.models, savedModel)
        ? savedModel
        : null) ||
      data.models[0]?.id ||
      "";

    const firstAvailableModelId = data.models[0]?.id || "";
    setDefaultModelId((current) => current || firstAvailableModelId);
    if (!activeChatIdRef.current) {
      setModelId(nextModelId);
      if (nextModelId) localStorage.setItem(MODEL_STORAGE_KEY, nextModelId);
    }
    const meta = modelForSelection(data.models, nextModelId);
    let savedParams: ModelParamSelection[] | null = null;
    try {
      const raw = localStorage.getItem(PARAMS_STORAGE_KEY);
      if (raw) savedParams = JSON.parse(raw) as ModelParamSelection[];
    } catch {
      savedParams = null;
    }
    const allowed = new Set((meta?.parameters ?? []).map((p) => p.id));
    const filtered = (savedParams ?? []).filter((p) => allowed.has(p.id));
    const nextParams = filtered.length > 0 ? filtered : meta?.defaultParams ?? [];
    setDefaultModelParams((current) => current.length ? current : nextParams);
      if (!activeChatIdRef.current) setModelParams(nextParams);
    } catch (error) {
      setModelsLoaded(true);
      toast.error(error instanceof Error ? error.message : "Failed to load models");
    }
  }, dependencies);
  return loadModels;
}

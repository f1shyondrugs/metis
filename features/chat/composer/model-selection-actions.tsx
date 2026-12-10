"use client";
import { CUSTOM_GENERATION_OPTIONS_ID } from "@/shared/model-picker/custom-generation-options";
import type { ChatSessionSnapshotState } from "@/features/chat/session/chat-session-snapshot-state";
import type { ModelChain } from "@/server/providers/model-chain-types";
import { toast } from "sonner";
import { type ChatModelSettingsSelection } from "@/features/chat/session/chat-model-settings";
import { modelForSelection } from "@/shared/model-picker/model-selection";
import type { ModelParamSelection } from "@/shared/model-picker/model-types";
import { writeClientChatSnapshot } from "@/features/chat/session/client-chat-cache";
import { MODEL_STORAGE_KEY, PARAMS_STORAGE_KEY } from "@/shared/model-picker/client-model-selection";
import { parseModelKey } from "@/shared/model-picker/types";


type createChatModelActionsBindings = {
  chatCacheRef: React.RefObject<Map<string, import("@/shared/contracts/chat-client").ChatSnapshot>>;
  chatCacheScope: string;
  activeChatIdRef: React.RefObject<string | null>;
  stateRef: React.RefObject<ChatSessionSnapshotState>;
  setModelId: React.Dispatch<React.SetStateAction<string>>;
  setModelParams: React.Dispatch<React.SetStateAction<import("@/shared/model-picker/model-types").ModelParamSelection[]>>;
  chatModelSettingsRef: React.RefObject<{ revision: (chatId: string) => number; pending: (chatId: string) => boolean; acceptsSnapshot: (chatId: string, readRevision: number) => boolean; dispose(): void; resolve(chatId: string, saved: import("@/features/chat/session/chat-model-settings").ChatModelSettingsSelection, readRevision?: number | undefined): import("@/features/chat/session/chat-model-settings").ChatModelSettingsSelection; save(chatId: string, next: import("@/features/chat/session/chat-model-settings").ChatModelSettingsSelection, baseline: import("@/features/chat/session/chat-model-settings").ChatModelSettingsSelection): Promise<import("@/features/chat/session/chat-model-settings").ChatModelSettingsResult>; } | null>;
  setAgentId: React.Dispatch<React.SetStateAction<string | undefined>>;
  refreshActiveChatFromServer: (chatId: string) => Promise<void>;
  projectModel: import("@/shared/domain/projects/project-model").ProjectModelSelection | null;
  chatModelChain: { chain: import("@/server/providers/model-chain-types").ModelChain | null; error: string; refresh: () => void; };
  loadingChatId: string | null;
  modelId: string;
  modelParamsByModel: Record<string, import("@/shared/model-picker/model-types").ModelParamSelection[]>;
  favoriteModelKeys: string[];
  setFavoriteModelKeys: React.Dispatch<React.SetStateAction<string[]>>;
  subagentModelId: string;
  models: import("@/shared/model-picker/model-types").ModelInfo[];
  setSubagentModelEnabled: React.Dispatch<React.SetStateAction<boolean>>;
  setSubagentModelId: React.Dispatch<React.SetStateAction<string>>;
  setSubagentModelParams: React.Dispatch<React.SetStateAction<import("@/shared/model-picker/model-types").ModelParamSelection[]>>;
  setModelParamsByModel: React.Dispatch<React.SetStateAction<Record<string, import("@/shared/model-picker/model-types").ModelParamSelection[]>>>;
  lastModelByProvider: Record<string, string>;
  setLastModelByProvider: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  setDefaultModelId: React.Dispatch<React.SetStateAction<string>>;
  setDefaultModelParams: React.Dispatch<React.SetStateAction<import("@/shared/model-picker/model-types").ModelParamSelection[]>>;
  defaultModelId: string;
  chainSelectionBusyRef: React.RefObject<boolean>;
  setChainSelectionBusy: React.Dispatch<React.SetStateAction<boolean>>;
  ensureChatId: () => Promise<string | null>;
  chatLoadRequestRef: React.RefObject<number>;
  modelSelectionRequestRef: React.RefObject<{ version: number; chatId: string | null; chatVersion: number; pending: boolean; confirmed: { modelId: string; modelParams: import("@/shared/model-picker/model-types").ModelParamSelection[]; }; } | null>;
  modelParams: import("@/shared/model-picker/model-types").ModelParamSelection[];
};
export function createChatModelActions({
  chatCacheRef, chatCacheScope, activeChatIdRef, stateRef, setModelId, setModelParams,
  chatModelSettingsRef, setAgentId, refreshActiveChatFromServer, projectModel, chatModelChain,
  loadingChatId, modelId, modelParamsByModel, favoriteModelKeys, setFavoriteModelKeys, subagentModelId,
  models, setSubagentModelEnabled, setSubagentModelId, setSubagentModelParams, setModelParamsByModel,
  lastModelByProvider, setLastModelByProvider, setDefaultModelId, setDefaultModelParams, defaultModelId,
  chainSelectionBusyRef, setChainSelectionBusy, ensureChatId, chatLoadRequestRef,
  modelSelectionRequestRef, modelParams,
}: createChatModelActionsBindings) {

  function applyChatModelSelection(chatId: string, selection: ChatModelSettingsSelection) {
    const snapshot = chatCacheRef.current.get(chatId);
    if (snapshot) {
      const next = { ...snapshot, modelId: selection.modelId, modelParams: selection.modelParams.map(param => ({ ...param })) };
      chatCacheRef.current.set(chatId, next);
      if (!next.incognito) void writeClientChatSnapshot(chatCacheScope, chatId, next);
    }
    if (activeChatIdRef.current !== chatId) return;
    stateRef.current.modelId = selection.modelId;
    stateRef.current.modelParams = selection.modelParams;
    setModelId(selection.modelId);
    setModelParams(selection.modelParams);
  }

  async function saveChatModelSelection(chatId: string, next: ChatModelSettingsSelection, baseline: ChatModelSettingsSelection) {
    const saving = chatModelSettingsRef.current!.save(chatId, next, baseline);
    applyChatModelSelection(chatId, next);
    setAgentId(undefined);
    const result = await saving;
    if (!result.current) return;
    applyChatModelSelection(chatId, result.selection);
    if (result.error) toast.error(result.error.message);
    // A remote write may have landed while this browser was saving.
    if (activeChatIdRef.current === chatId) void refreshActiveChatFromServer(chatId);
  }

  function applyModelParams(next: ModelParamSelection[], scope?: "chat") {
    if (projectModel || chatModelChain.chain || loadingChatId) return;
    const chatId = activeChatIdRef.current;
    if (chatId) {
      const current = stateRef.current;
      void saveChatModelSelection(chatId, { modelId: current.modelId, modelParams: next }, { modelId: current.modelId, modelParams: current.modelParams });
      return;
    }
    setModelParams(next);
    stateRef.current.modelParams = next;
    if (scope !== "chat") {
      const defaults = next.filter(param => param.id !== CUSTOM_GENERATION_OPTIONS_ID);
      if (modelId) persistModelParamsByModel({ ...modelParamsByModel, [modelId]: defaults });
      localStorage.setItem(PARAMS_STORAGE_KEY, JSON.stringify(defaults));
    }
    setAgentId(undefined);
  }

  function toggleFavoriteModel(modelKey: string) {
    const next = favoriteModelKeys.includes(modelKey)
      ? favoriteModelKeys.filter((key) => key !== modelKey)
      : [...favoriteModelKeys, modelKey].slice(-100);
    setFavoriteModelKeys(next);
    void fetch("/api/preferences", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ favoriteModelKeys: next }),
    });
  }

  function updateSubagentModelEnabled(enabled: boolean) {
    const nextId = subagentModelId || models[0]?.id || "";
    setSubagentModelEnabled(enabled);
    if (enabled && nextId) {
      const nextParams = rememberedParamsForModel(nextId);
      setSubagentModelId(nextId);
      setSubagentModelParams(nextParams);
      if (!Object.prototype.hasOwnProperty.call(modelParamsByModel, nextId)) {
        persistModelParamsByModel({ ...modelParamsByModel, [nextId]: nextParams });
      }
    }
    void fetch("/api/preferences", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        subagentModelEnabled: enabled,
        ...(enabled && nextId ? { subagentModelId: nextId } : {}),
      }),
    });
  }

  function updateSubagentModelId(nextId: string) {
    setSubagentModelId(nextId);
    setSubagentModelParams(rememberedParamsForModel(nextId));
    void fetch("/api/preferences", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ subagentModelId: nextId }),
    });
  }

  function persistModelParamsByModel(next: Record<string, ModelParamSelection[]>) {
    setModelParamsByModel(next);
    void fetch("/api/preferences", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ modelParamsByModel: next }),
    });
  }

  function rememberedParamsForModel(
    id: string,
    fallback: ModelParamSelection[] = modelForSelection(models, id)?.defaultParams ?? [],
  ) {
    if (Object.prototype.hasOwnProperty.call(modelParamsByModel, id)) {
      return modelParamsByModel[id] || [];
    }
    if (typeof window !== "undefined" && localStorage.getItem(MODEL_STORAGE_KEY) === id) {
      try {
        const saved = JSON.parse(localStorage.getItem(PARAMS_STORAGE_KEY) || "null");
        if (Array.isArray(saved)) return saved as ModelParamSelection[];
      } catch {
        // Fall back to the model's declared defaults if local storage is malformed.
      }
    }
    return fallback;
  }

  function updateDefaultModel(nextId: string) {
    if (!nextId) return;
    const nextParams = rememberedParamsForModel(nextId);
    const nextMap = { ...modelParamsByModel, [nextId]: nextParams };
    const providerId = parseModelKey(nextId).providerKey;
    const parsedAccount = parseModelKey(nextId);
    const accountKey = parsedAccount.connectionId ? providerId + ":" + parsedAccount.connectionId : providerId;
    const nextLastModelByProvider = { ...lastModelByProvider, [providerId]: nextId, [accountKey]: nextId };
    setLastModelByProvider(nextLastModelByProvider);
    setDefaultModelId(nextId);
    setDefaultModelParams(nextParams);
    persistModelParamsByModel(nextMap);
    if (!activeChatIdRef.current) {
      setModelId(nextId);
      setModelParams(nextParams);
      localStorage.setItem(MODEL_STORAGE_KEY, nextId);
      localStorage.setItem(PARAMS_STORAGE_KEY, JSON.stringify(nextParams));
    }
    void fetch("/api/preferences", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        modelId: nextId,
        modelParams: nextParams,
        lastModelByProvider: nextLastModelByProvider,
      }),
    });
  }

  function updateDefaultModelParams(next: ModelParamSelection[]) {
    const nextMap = defaultModelId
      ? { ...modelParamsByModel, [defaultModelId]: next }
      : modelParamsByModel;
    setDefaultModelParams(next);
    if (subagentModelId === defaultModelId) setSubagentModelParams(next);
    persistModelParamsByModel(nextMap);
    if (!activeChatIdRef.current) {
      setModelParams(next);
      localStorage.setItem(PARAMS_STORAGE_KEY, JSON.stringify(next));
    }
    void fetch("/api/preferences", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        modelParams: next,
      }),
    });
  }

  function updateSubagentModelParams(next: ModelParamSelection[]) {
    setSubagentModelParams(next);
    if (!subagentModelId) return;
    persistModelParamsByModel({ ...modelParamsByModel, [subagentModelId]: next });
  }

  async function selectChain(chain: ModelChain) {
    if (projectModel || loadingChatId || chainSelectionBusyRef.current) return;
    chainSelectionBusyRef.current = true; setChainSelectionBusy(true);
    try {
      const chatId = await ensureChatId();
      if (!chatId) return;
      const step = chain.steps[0];
      await saveChatModelSelection(chatId, { ...step, modelChainId: chain.id }, { modelId: stateRef.current.modelId, modelParams: stateRef.current.modelParams });
      chatModelChain.refresh();
    } catch (error) { toast.error(error instanceof Error ? error.message : "Could not select model chain."); }
    finally { chainSelectionBusyRef.current = false; setChainSelectionBusy(false); }
  }

  async function selectModel(nextId: string) {
    if (projectModel || loadingChatId || chainSelectionBusyRef.current) return;
    if (!nextId || nextId === modelId && !chatModelChain.chain) return;
    const selectedChatId = activeChatIdRef.current;
    if (selectedChatId) {
      const current = stateRef.current;
      await saveChatModelSelection(selectedChatId,
        { modelId: nextId, modelParams: modelForSelection(models, nextId)?.defaultParams ?? [], ...(chatModelChain.chain ? { modelChainId: null } : {}) },
        { modelId: current.modelId, modelParams: current.modelParams });
      chatModelChain.refresh();
      return;
    }
    const chatId = activeChatIdRef.current;
    const chatVersion = chatLoadRequestRef.current;
    const previous = modelSelectionRequestRef.current;
    const request = {
      version: (previous?.version ?? 0) + 1,
      chatId,
      chatVersion,
      pending: true,
      confirmed: previous?.pending && previous.chatId === chatId && previous.chatVersion === chatVersion
        ? previous.confirmed
        : { modelId, modelParams },
    };
    modelSelectionRequestRef.current = request;
    const isCurrent = () => modelSelectionRequestRef.current?.version === request.version
      && activeChatIdRef.current === chatId && chatLoadRequestRef.current === chatVersion;
    const applySelection = (id: string, params: ModelParamSelection[]) => {
      setModelId(id);
      setModelParams(params);
      localStorage.setItem(MODEL_STORAGE_KEY, id);
      localStorage.setItem(PARAMS_STORAGE_KEY, JSON.stringify(params));
    };
    const nextMap = { ...modelParamsByModel };
    if (modelId) nextMap[modelId] = modelParams;
    const nextParams = Object.prototype.hasOwnProperty.call(nextMap, nextId)
      ? nextMap[nextId] || []
      : modelForSelection(models, nextId)?.defaultParams ?? [];
    nextMap[nextId] = nextParams;
    const providerId = parseModelKey(nextId).providerKey;
    const parsedAccount = parseModelKey(nextId);
    const accountKey = parsedAccount.connectionId ? providerId + ":" + parsedAccount.connectionId : providerId;
    const nextLastModelByProvider = { ...lastModelByProvider, [providerId]: nextId, [accountKey]: nextId };
    applySelection(nextId, nextParams);
    try {
      let confirmedId = nextId;
      let confirmedParams = nextParams;
      if (chatId) {
        const response = await fetch(`/api/chats/${chatId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ modelId: nextId, modelParams: nextParams }),
        });
        if (!response.ok) throw new Error("Could not save model selection");
        const data = await response.json();
        if (!isCurrent()) return;
        if (typeof data.chat?.modelId !== "string" || !data.chat.modelId || !Array.isArray(data.chat.modelParams)) {
          throw new Error("Invalid model selection response");
        }
        confirmedId = data.chat.modelId;
        confirmedParams = data.chat.modelParams;
      }
      if (!isCurrent()) return;
      request.confirmed = { modelId: confirmedId, modelParams: confirmedParams };
      request.pending = false;
      applySelection(confirmedId, confirmedParams);
      nextMap[confirmedId] = confirmedParams;
      const confirmedAccount = parseModelKey(confirmedId);
      nextLastModelByProvider[confirmedAccount.providerKey] = confirmedId;
      nextLastModelByProvider[confirmedAccount.connectionId ? confirmedAccount.providerKey + ":" + confirmedAccount.connectionId : confirmedAccount.providerKey] = confirmedId;
      setModelParamsByModel(nextMap);
      setLastModelByProvider(nextLastModelByProvider);
      void fetch("/api/preferences", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          modelParamsByModel: nextMap,
          lastModelByProvider: nextLastModelByProvider,
        }),
      }).then((response) => {
        if (!response.ok) throw new Error("Could not save model preferences");
      }).catch(() => {
        if (isCurrent()) toast.error("Could not save model preferences");
      });
    } catch (error) {
      if (!isCurrent()) return;
      request.pending = false;
      applySelection(request.confirmed.modelId, request.confirmed.modelParams);
      toast.error(error instanceof Error ? error.message : "Could not save model selection");
    }
  }
  return { applyChatModelSelection, saveChatModelSelection, applyModelParams, toggleFavoriteModel, updateSubagentModelEnabled, updateSubagentModelId, persistModelParamsByModel, rememberedParamsForModel, updateDefaultModel, updateDefaultModelParams, updateSubagentModelParams, selectChain, selectModel };
}

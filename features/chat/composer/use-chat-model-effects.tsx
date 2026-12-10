"use client";
import type { ChatSessionSnapshotState } from "@/features/chat/session/chat-session-snapshot-state";
import { modelAccountKey } from "@/shared/model-picker/model-account-groups";
import { normalizeComposerDraftReferences } from "@/shared/references/composer-references";
import { useEffect } from "react";
import { modelForSelection } from "@/shared/model-picker/model-selection";
import type { ModelParamSelection } from "@/shared/model-picker/model-types";
import { parseModelKey } from "@/shared/model-picker/types";
import type { ReferenceItem } from "@/shared/contracts/chat-client";


type UseEnforceProjectModelBindings = {
  projectModel: import("@/shared/domain/projects/project-model").ProjectModelSelection | null;
  setModelId: React.Dispatch<React.SetStateAction<string>>;
  setModelParams: React.Dispatch<React.SetStateAction<import("@/shared/model-picker/model-types").ModelParamSelection[]>>;
};
export function useEnforceProjectModel(read: () => UseEnforceProjectModelBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      projectModel, setModelId, setModelParams,
    } = read();
    if (!projectModel) return;
    setModelId(projectModel.modelId);
    setModelParams(projectModel.modelParams);
  }, dependencies);
}

type UseRememberProviderSelectionBindings = {
  modelId: string;
  setLastModelByProvider: React.Dispatch<React.SetStateAction<Record<string, string>>>;
};
export function useRememberProviderSelection(read: () => UseRememberProviderSelectionBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      modelId, setLastModelByProvider,
    } = read();
    if (!modelId) return;
    const providerId = parseModelKey(modelId).providerKey;
    setLastModelByProvider((current) =>
      current[providerId] === modelId
        ? current
        : { ...current, [providerId]: modelId },
    );
  }, dependencies);
}

type UseHydrateChatPreferencesBindings = {
  authed: boolean | null;
  models: import("@/shared/model-picker/model-types").ModelInfo[];
  setModelParamsByModel: React.Dispatch<React.SetStateAction<Record<string, import("@/shared/model-picker/model-types").ModelParamSelection[]>>>;
  setLastModelByProvider: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  setSubagentModelEnabled: React.Dispatch<React.SetStateAction<boolean>>;
  setSubagentModelId: React.Dispatch<React.SetStateAction<string>>;
  setSubagentModelParams: React.Dispatch<React.SetStateAction<import("@/shared/model-picker/model-types").ModelParamSelection[]>>;
  setFavoriteModelKeys: React.Dispatch<React.SetStateAction<string[]>>;
  setBrowserRealtime: React.Dispatch<React.SetStateAction<boolean>>;
  setBrowserEnabled: React.Dispatch<React.SetStateAction<boolean>>;
  setCompressionEnabled: React.Dispatch<React.SetStateAction<boolean>>;
  setCompressionMode: React.Dispatch<React.SetStateAction<"lite" | "standard" | "aggressive" | "ultra" | "rtk" | "stacked">>;
  setCompressionToolResults: React.Dispatch<React.SetStateAction<boolean>>;
  setCompressionChatHistory: React.Dispatch<React.SetStateAction<boolean>>;
  setBrowserFps: React.Dispatch<React.SetStateAction<number>>;
  setVoiceInputEnabled: React.Dispatch<React.SetStateAction<boolean>>;
  setVoiceMaxDurationSeconds: React.Dispatch<React.SetStateAction<number>>;
  setVoiceProvider: React.Dispatch<React.SetStateAction<"local" | "browser" | "openai" | "custom">>;
  setVoiceModelId: React.Dispatch<React.SetStateAction<string>>;
  setVoiceRealtime: React.Dispatch<React.SetStateAction<boolean>>;
  setVoiceEndpoint: React.Dispatch<React.SetStateAction<string>>;
  setVoiceConnectionId: React.Dispatch<React.SetStateAction<string>>;
  setBrowserDefaultViewport: React.Dispatch<React.SetStateAction<{ width: number; height: number; }>>;
  draftInputLoadedRef: React.RefObject<boolean>;
  newChatDraftRef: React.RefObject<{ draftInput: string; draftReferences: import("@/shared/contracts/chat-client").ReferenceItem[]; }>;
  activeChatIdRef: React.RefObject<string | null>;
  stateRef: React.RefObject<ChatSessionSnapshotState>;
  draftInputRef: React.RefObject<string>;
  setInput: React.Dispatch<React.SetStateAction<string>>;
  setReferences: (next: import("@/shared/contracts/chat-client").ReferenceItem[] | ((current: import("@/shared/contracts/chat-client").ReferenceItem[]) => import("@/shared/contracts/chat-client").ReferenceItem[])) => void;
};
export function useHydrateChatPreferences(read: () => UseHydrateChatPreferencesBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      authed, models, setModelParamsByModel, setLastModelByProvider, setSubagentModelEnabled,
      setSubagentModelId, setSubagentModelParams, setFavoriteModelKeys, setBrowserRealtime,
      setBrowserEnabled, setCompressionEnabled, setCompressionMode, setCompressionToolResults,
      setCompressionChatHistory, setBrowserFps, setVoiceInputEnabled, setVoiceMaxDurationSeconds,
      setVoiceProvider, setVoiceModelId, setVoiceRealtime, setVoiceEndpoint, setVoiceConnectionId,
      setBrowserDefaultViewport, draftInputLoadedRef, newChatDraftRef, activeChatIdRef, stateRef,
      draftInputRef, setInput, setReferences,
    } = read();
    if (!authed || !models.length) return;
    let cancelled = false;
    void fetch("/api/preferences", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: {
        settings?: {
          modelId?: string;
          modelParams?: ModelParamSelection[];
          modelParamsByModel?: Record<string, ModelParamSelection[]>;
          lastModelByProvider?: Record<string, string>;
          subagentModelEnabled?: boolean;
          subagentModelId?: string;
          draftInput?: string;
          draftReferences?: ReferenceItem[];
          favoriteModelKeys?: string[];
          modelAliases?: Record<string, string>;
          browserRealtime?: boolean;
          featureFlags?: { browser?: boolean };
          browserFps?: number;
          browserViewportWidth?: number;
          browserViewportHeight?: number;
          compression?: {
            enabled?: boolean;
            mode?: "lite" | "standard" | "aggressive" | "ultra" | "rtk" | "stacked";
            compressToolResults?: boolean;
            compressChatHistory?: boolean;
          };
          voiceInput?: {
            enabled?: boolean;
            maxDurationSeconds?: number;
            provider?: "openai" | "local" | "custom" | "browser";
            modelId?: string;
            realtime?: boolean;
            endpoint?: string;
            connectionId?: string;
          };
        };
      } | null) => {
        if (cancelled || !data?.settings) return;
        const settings = data.settings;
        const paramsByModel = settings.modelParamsByModel || {};
        setModelParamsByModel(paramsByModel);
        // The server's legacy modelId is no longer a New Chat default. Keep the
        // locally persisted latest selection authoritative instead.
        const rememberedByProvider = Object.fromEntries(
          Object.entries(settings.lastModelByProvider || {}).filter(([providerId, rememberedModelId]) => {
            if (!providerId || !rememberedModelId) return false;
            const parsed = parseModelKey(rememberedModelId);
            return parsed.providerKey === providerId || modelAccountKey({ id: rememberedModelId }) === providerId;
          }),
        );
        setLastModelByProvider((current) => ({
          ...rememberedByProvider,
          ...current,
        }));
        setSubagentModelEnabled(Boolean(settings.subagentModelEnabled));
        if (settings.subagentModelId && modelForSelection(models, settings.subagentModelId)) {
          setSubagentModelId(settings.subagentModelId);
          setSubagentModelParams(
            Object.prototype.hasOwnProperty.call(paramsByModel, settings.subagentModelId)
              ? paramsByModel[settings.subagentModelId] || []
              : modelForSelection(models, settings.subagentModelId)?.defaultParams || [],
          );
        }
        if (Array.isArray(settings.favoriteModelKeys)) {
          setFavoriteModelKeys(settings.favoriteModelKeys);
        }
        if (typeof settings.browserRealtime === "boolean") {
          setBrowserRealtime(settings.browserRealtime);
        }
        if (typeof settings.featureFlags?.browser === "boolean") {
          setBrowserEnabled(settings.featureFlags.browser);
        }
        if (settings.compression) {
          setCompressionEnabled(Boolean(settings.compression.enabled));
          if (settings.compression.mode) setCompressionMode(settings.compression.mode);
          if (typeof settings.compression.compressToolResults === "boolean") setCompressionToolResults(settings.compression.compressToolResults);
          if (typeof settings.compression.compressChatHistory === "boolean") setCompressionChatHistory(settings.compression.compressChatHistory);
        }
        if (typeof settings.browserFps === "number") {
          setBrowserFps(Math.max(1, Math.min(30, Math.round(settings.browserFps))));
        }
        if (typeof settings.voiceInput?.enabled === "boolean") {
          setVoiceInputEnabled(settings.voiceInput.enabled);
        }
        if (typeof settings.voiceInput?.maxDurationSeconds === "number") {
          setVoiceMaxDurationSeconds(Math.max(1, Math.min(3600, Math.round(settings.voiceInput.maxDurationSeconds))));
        }
        if (settings.voiceInput?.provider) setVoiceProvider(settings.voiceInput.provider);
        if (typeof settings.voiceInput?.modelId === "string") setVoiceModelId(settings.voiceInput.modelId);
        if (typeof settings.voiceInput?.realtime === "boolean") setVoiceRealtime(settings.voiceInput.realtime);
        if (typeof settings.voiceInput?.endpoint === "string") setVoiceEndpoint(settings.voiceInput.endpoint);
        if (typeof settings.voiceInput?.connectionId === "string") setVoiceConnectionId(settings.voiceInput.connectionId);
        const defaultWidth = typeof settings.browserViewportWidth === "number"
          ? Math.max(320, Math.min(2560, Math.round(settings.browserViewportWidth)))
          : 1280;
        const defaultHeight = typeof settings.browserViewportHeight === "number"
          ? Math.max(240, Math.min(1600, Math.round(settings.browserViewportHeight)))
          : 800;
        setBrowserDefaultViewport({ width: defaultWidth, height: defaultHeight });
        if (!draftInputLoadedRef.current) {
          const draftInput = typeof settings.draftInput === "string" ? settings.draftInput : "";
          const draftReferences = normalizeComposerDraftReferences(settings.draftReferences);
          draftInputLoadedRef.current = true;
          newChatDraftRef.current = { draftInput, draftReferences };
          if (!activeChatIdRef.current && !stateRef.current.incognito && !draftInputRef.current) {
            draftInputRef.current = draftInput;
            setInput(draftInput);
            setReferences(draftReferences);
          }
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, dependencies);
}

type UsePersistNewDraftInputBindings = {
  authed: boolean | null;
  activeChatId: string | null;
  incognito: boolean;
  draftInputLoadedRef: React.RefObject<boolean>;
  saveNewChatDraft: (draftInput: string, references: import("@/shared/contracts/chat-client").ReferenceItem[]) => void;
  input: string;
  references: import("@/shared/contracts/chat-client").ReferenceItem[];
};
export function usePersistNewDraftInput(read: () => UsePersistNewDraftInputBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      authed, activeChatId, incognito, draftInputLoadedRef, saveNewChatDraft, input, references,
    } = read();
    if (!authed || activeChatId || incognito || !draftInputLoadedRef.current) return;
    const timer = window.setTimeout(() => saveNewChatDraft(input, references), 250);
    return () => window.clearTimeout(timer);
  }, dependencies);
}

type UseFocusModelMenuBindings = {
  modelMenuOpen: boolean;
  mobileModelMenuOpen: boolean;
  modelSearchOpen: boolean;
  modelSearchRef: React.RefObject<HTMLInputElement | null>;
};
export function useFocusModelMenu(read: () => UseFocusModelMenuBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      modelMenuOpen, mobileModelMenuOpen, modelSearchOpen, modelSearchRef,
    } = read();
    if (!modelMenuOpen && !mobileModelMenuOpen) return;
    const timer = window.setTimeout(() => {
      if (modelSearchOpen) modelSearchRef.current?.focus();
      const activeModel = document.querySelector<HTMLElement>(
        '[data-model-menu="selector"] [data-model-selected="true"]',
      );
      activeModel?.scrollIntoView({ block: "nearest" });
    }, 0);
    return () => window.clearTimeout(timer);
  }, dependencies);
}

type UseRefreshSelectedPlanUsageBindings = {
  authed: boolean | null;
  refreshPlanUsage: (force?: boolean) => Promise<void>;
};
export function useRefreshSelectedPlanUsage(read: () => UseRefreshSelectedPlanUsageBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      authed, refreshPlanUsage,
    } = read();
    if (!authed) return;
    void refreshPlanUsage(true);
  }, dependencies);
}

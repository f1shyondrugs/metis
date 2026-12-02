"use client";

import type { ChatSessionSnapshotState } from "@/features/chat/session/chat-session-snapshot-state";
import { readChatPage, projectChatPage, storedChatPageModelId } from "@/features/chat/session/chat-page-reader";
import { restoreQuestionDraft } from "@/features/chat/transcript/question-contract";
import { useCallback } from "react";
import { toast } from "sonner";
import { modelForSelection } from "@/shared/model-picker/model-selection";
import type { ModelParamSelection } from "@/shared/model-picker/model-types";
import { shouldAcceptRemoteComposerInput } from "@/features/chat/composer/composer-send";
import { readClientChatSnapshot, writeClientChatSnapshot } from "@/features/chat/session/client-chat-cache";
import { MODEL_STORAGE_KEY, PARAMS_STORAGE_KEY } from "@/shared/model-picker/client-model-selection";
import { normalizeRuntimeMode } from "@/shared/contracts/runtime-mode";
import { WORKSPACE_MAX_WIDTH, WORKSPACE_MIN_WIDTH } from "@/features/workspace/workspace-layout";
import type { ChatPage, ChatSnapshot } from "@/shared/contracts/chat-client";
import { mergeMessages, mapApiMessages } from "@/features/chat/transcript/message-projection";
import { normalizeBrowserContext, isMobileChatViewport, normalizeWorkspaceTab, normalizeTerminalTabs, normalizeWorkDirectory } from "@/features/workspace/workspace-session";
import { RUNTIME_MODE_STORAGE_KEY } from "@/features/chat/session/chat-preference-contract";

type UseOpenChatDraftBindings = {
  voiceInsertionRef: React.RefObject<import("@/features/chat/composer/voice-dictionary-correction").ComposerVoiceInsertion | null>;
  setAccountView: React.Dispatch<React.SetStateAction<import("@/features/account/account-panel").AccountView | null>>;
  suppressNotesRouteRef: React.RefObject<boolean>;
  setNotesOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setFocusedNoteId: React.Dispatch<React.SetStateAction<string | null>>;
  setAutomationsOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setProjectHomeId: React.Dispatch<React.SetStateAction<string | null>>;
  setDraftProjectId: React.Dispatch<React.SetStateAction<string | null>>;
  draftProjectIdRef: React.RefObject<string | null>;
  activeChatIdRef: React.RefObject<string | null>;
  persistActiveSnapshot: () => void;
  composerPersistChatRef: React.RefObject<string | null>;
  composerDirtyUntilRef: React.RefObject<number>;
  inputUpdatedAtRef: React.RefObject<string>;
  setBusySynced: (value: boolean) => void;
  runtimeRef: React.RefObject<Map<string, import("@/shared/contracts/chat-client").ChatRuntime>>;
  setAttentionChatIds: React.Dispatch<React.SetStateAction<string[]>>;
  navigateChat: (id: string | null, replace?: boolean) => void;
  chatLoadAbortRef: React.RefObject<AbortController | null>;
  chatLoadRequestRef: React.RefObject<number>;
  setLoadingChatId: React.Dispatch<React.SetStateAction<string | null>>;
  pendingQuestionIdRef: React.RefObject<string | null>;
  setPendingQuestion: React.Dispatch<React.SetStateAction<import("@/features/chat/transcript/question-contract").PendingChatQuestion | null>>;
  setQuestionAnswers: React.Dispatch<React.SetStateAction<string[]>>;
  setQuestionCustom: React.Dispatch<React.SetStateAction<string[]>>;
  setQuestionCustomActive: React.Dispatch<React.SetStateAction<boolean[]>>;
  setActiveChatId: React.Dispatch<React.SetStateAction<string | null>>;
  activeChatIncognito: boolean;
  setActiveChatIncognito: React.Dispatch<React.SetStateAction<boolean>>;
  setIncognito: React.Dispatch<React.SetStateAction<boolean>>;
  setChatTitle: React.Dispatch<React.SetStateAction<string>>;
  setModeId: React.Dispatch<React.SetStateAction<string>>;
  setChatGoal: React.Dispatch<React.SetStateAction<string>>;
  setChatGoalReferences: React.Dispatch<React.SetStateAction<import("@/shared/contracts/chat-client").ReferenceItem[]>>;
  setAgentId: React.Dispatch<React.SetStateAction<string | undefined>>;
  models: import("@/shared/model-picker/model-types").ModelInfo[];
  stateRef: React.RefObject<ChatSessionSnapshotState>;
  modelParamsByModel: Record<string, import("@/shared/model-picker/model-types").ModelParamSelection[]>;
  persistModelParamsByModel: (next: Record<string, import("@/shared/model-picker/model-types").ModelParamSelection[]>) => void;
  setModelId: React.Dispatch<React.SetStateAction<string>>;
  setModelParams: React.Dispatch<React.SetStateAction<import("@/shared/model-picker/model-types").ModelParamSelection[]>>;
  setBrowserTabs: React.Dispatch<React.SetStateAction<import("@/shared/contracts/chat-client").BrowserTab[]>>;
  setActiveBrowserTabId: React.Dispatch<React.SetStateAction<string>>;
  setBrowserUrl: React.Dispatch<React.SetStateAction<string>>;
  setBrowserInput: React.Dispatch<React.SetStateAction<string>>;
  setMessages: React.Dispatch<React.SetStateAction<import("@/shared/contracts/chat-client").Msg[]>>;
  newChatDraftRef: React.RefObject<{ draftInput: string; draftReferences: import("@/shared/contracts/chat-client").ReferenceItem[]; }>;
  draftInputRef: React.RefObject<string>;
  setInput: React.Dispatch<React.SetStateAction<string>>;
  setComposerSyncNonce: React.Dispatch<React.SetStateAction<number>>;
  setReferenceMenu: React.Dispatch<React.SetStateAction<{ query: string; kind: "canvas" | "plan" | "terminal" | "browser" | "memory" | "chat" | "file" | "note" | "issue" | "calendar-event" | "automation" | "skill" | null; search?: string | undefined; start: number; end: number; } | null>>;
  setReferences: (next: import("@/shared/contracts/chat-client").ReferenceItem[] | ((current: import("@/shared/contracts/chat-client").ReferenceItem[]) => import("@/shared/contracts/chat-client").ReferenceItem[])) => void;
  setMessageOffset: React.Dispatch<React.SetStateAction<number>>;
  setHasEarlierMessages: React.Dispatch<React.SetStateAction<boolean>>;
  setQueuedState: React.Dispatch<React.SetStateAction<import("@/features/chat/queue/queue-client").ChatQueueState<import("@/shared/contracts/chat-client").QueuedMessage>>>;
  setWorkspaces: React.Dispatch<React.SetStateAction<import("@/server/db/store").WorkspaceItem[]>>;
  setActiveWorkspaceId: React.Dispatch<React.SetStateAction<string | null>>;
  setWorkspaceOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setLiveStatus: React.Dispatch<React.SetStateAction<string>>;
  setPaneKey: React.Dispatch<React.SetStateAction<number>>;
};
export function useOpenChatDraft(read: () => UseOpenChatDraftBindings, dependencies: React.DependencyList) {
  const openDraft = useCallback((opts?: { skipNav?: boolean; projectId?: string | null }) => {
    const {
      voiceInsertionRef, setAccountView, suppressNotesRouteRef, setNotesOpen, setFocusedNoteId,
      setAutomationsOpen, setProjectHomeId, setDraftProjectId, draftProjectIdRef, activeChatIdRef,
      persistActiveSnapshot, composerPersistChatRef, composerDirtyUntilRef, inputUpdatedAtRef,
      setBusySynced, runtimeRef, setAttentionChatIds, navigateChat, chatLoadAbortRef,
      chatLoadRequestRef, setLoadingChatId, pendingQuestionIdRef, setPendingQuestion,
      setQuestionAnswers, setQuestionCustom, setQuestionCustomActive, setActiveChatId,
      activeChatIncognito, setActiveChatIncognito, setIncognito, setChatTitle, setModeId, setChatGoal,
      setChatGoalReferences, setAgentId, models, stateRef, modelParamsByModel,
      persistModelParamsByModel, setModelId, setModelParams, setBrowserTabs, setActiveBrowserTabId,
      setBrowserUrl, setBrowserInput, setMessages, newChatDraftRef, draftInputRef, setInput,
      setComposerSyncNonce, setReferenceMenu, setReferences, setMessageOffset, setHasEarlierMessages,
      setQueuedState, setWorkspaces, setActiveWorkspaceId, setWorkspaceOpen, setLiveStatus, setPaneKey,
    } = read();
      voiceInsertionRef.current = null;
      if (!opts?.skipNav) setAccountView(null);
      suppressNotesRouteRef.current = true;
      setNotesOpen(false);
      setFocusedNoteId(null);
      setAutomationsOpen(false);
      setProjectHomeId(null);
      if (opts && "projectId" in opts) {
        const nextProjectId = opts.projectId || null;
        setDraftProjectId(nextProjectId);
        draftProjectIdRef.current = nextProjectId;
      } else if (!opts?.skipNav) {
        setDraftProjectId(null);
        draftProjectIdRef.current = null;
      }
      const previousChatId = activeChatIdRef.current;
      persistActiveSnapshot();
      composerPersistChatRef.current = null;
      composerDirtyUntilRef.current = 0;
      inputUpdatedAtRef.current = "";
      setBusySynced(Boolean(previousChatId && runtimeRef.current.has(previousChatId)));
      setAttentionChatIds((current) => current.filter((id) => id !== previousChatId));
      activeChatIdRef.current = null;
      if (!opts?.skipNav) navigateChat(null);
      chatLoadAbortRef.current?.abort();
      chatLoadAbortRef.current = null;
      chatLoadRequestRef.current += 1;
      setLoadingChatId(null);
      pendingQuestionIdRef.current = null;
      setPendingQuestion(null);
      setQuestionAnswers([]);
      setQuestionCustom([]);
      setQuestionCustomActive([]);

      setActiveChatId(null);
      activeChatIdRef.current = null;
      if (activeChatIncognito && previousChatId) {
        void fetch("/api/browser", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "close", chatId: previousChatId }),
        }).catch(() => undefined);
        void fetch(`/api/chats/${previousChatId}`, { method: "DELETE" });
      }
      setActiveChatIncognito(false);
      setIncognito(false);
      setBusySynced(false);
      setChatTitle("New chat");
      setModeId("agent");
      setChatGoal("");
      setChatGoalReferences([]);
      setAgentId(undefined);
      const lastEquippedModelId =
        typeof window !== "undefined" ? localStorage.getItem(MODEL_STORAGE_KEY) : null;
      const nextNewChatModelId =
        (lastEquippedModelId && modelForSelection(models, lastEquippedModelId)
          ? lastEquippedModelId
          : null) ||
        stateRef.current.modelId ||
        models[0]?.id ||
        "";
      const nextNewChatParams =
        stateRef.current.modelId === nextNewChatModelId && stateRef.current.modelParams.length
          ? stateRef.current.modelParams
          : Object.prototype.hasOwnProperty.call(modelParamsByModel, nextNewChatModelId)
            ? modelParamsByModel[nextNewChatModelId] || []
            : modelForSelection(models, nextNewChatModelId)?.defaultParams ?? [];
      if (nextNewChatModelId && nextNewChatParams.length) {
        const nextParamMap = { ...modelParamsByModel, [nextNewChatModelId]: nextNewChatParams };
        persistModelParamsByModel(nextParamMap);
        localStorage.setItem(PARAMS_STORAGE_KEY, JSON.stringify(nextNewChatParams));
      }
      setModelId(nextNewChatModelId);
      setModelParams(nextNewChatParams);
      const browser = normalizeBrowserContext(
        previousChatId
          ? {
              tabs: stateRef.current.browserTabs,
              activeTabId: stateRef.current.activeBrowserTabId,
              sessionKey: previousChatId,
              updatedAt: new Date().toISOString(),
            }
          : undefined,
        previousChatId || "draft",
      );
      setBrowserTabs(browser.tabs);
      setActiveBrowserTabId(browser.activeTabId);
      const activeTab = browser.tabs.find((tab) => tab.id === browser.activeTabId);
      setBrowserUrl(activeTab?.url || "");
      setBrowserInput(activeTab?.url || "");
      setMessages([]);
      const { draftInput, draftReferences } = newChatDraftRef.current;
      draftInputRef.current = draftInput;
      stateRef.current.input = draftInput;
      setInput(draftInput);
      setComposerSyncNonce((current) => current + 1);
      setReferenceMenu(null);
      setReferences(draftReferences);
      setMessageOffset(0);
      setHasEarlierMessages(false);
      setQueuedState({ chatId: null, messages: [] });
      setWorkspaces([]);
      setActiveWorkspaceId(null);
      setWorkspaceOpen(false);
      setLiveStatus("");
      setPaneKey((k) => k + 1);
    }, dependencies);
  return openDraft;
}

type UseLoadChatBindings = {
  setActiveSubagent: React.Dispatch<React.SetStateAction<import("@/features/chat/transcript/active-tool-state").ActiveSubagent | null>>;
  setAccountView: React.Dispatch<React.SetStateAction<import("@/features/account/account-panel").AccountView | null>>;
  textareaRef: React.RefObject<HTMLTextAreaElement | null>;
  setComposerFocused: React.Dispatch<React.SetStateAction<boolean>>;
  setMobileKeyboardInset: React.Dispatch<React.SetStateAction<number>>;
  mobileKeyboardBaselineRef: React.RefObject<number>;
  setWorkspaceFullscreen: React.Dispatch<React.SetStateAction<boolean>>;
  setWorkspaceOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setNotesOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setAutomationsOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setProjectHomeId: React.Dispatch<React.SetStateAction<string | null>>;
  activeChatIdRef: React.RefObject<string | null>;
  stateRef: React.RefObject<ChatSessionSnapshotState>;
  draftInputLoadedRef: React.RefObject<boolean>;
  saveNewChatDraft: (draftInput: string, references: import("@/shared/contracts/chat-client").ReferenceItem[]) => void;
  referencesRef: React.RefObject<import("@/shared/contracts/chat-client").ReferenceItem[]>;
  persistActiveSnapshot: () => void;
  setReferences: (next: import("@/shared/contracts/chat-client").ReferenceItem[] | ((current: import("@/shared/contracts/chat-client").ReferenceItem[]) => import("@/shared/contracts/chat-client").ReferenceItem[])) => void;
  composerPersistChatRef: React.RefObject<string | null>;
  composerDirtyUntilRef: React.RefObject<number>;
  inputUpdatedAtRef: React.RefObject<string>;
  setQueuedState: React.Dispatch<React.SetStateAction<import("@/features/chat/queue/queue-client").ChatQueueState<import("@/shared/contracts/chat-client").QueuedMessage>>>;
  setLoadingChatId: React.Dispatch<React.SetStateAction<string | null>>;
  setActiveChatId: React.Dispatch<React.SetStateAction<string | null>>;
  chatLoadAbortRef: React.RefObject<AbortController | null>;
  chatLoadRequestRef: React.RefObject<number>;
  chatRefreshEtagRef: React.RefObject<Map<string, string>>;
  chatModelSettingsRef: React.RefObject<{ revision: (chatId: string) => number; pending: (chatId: string) => boolean; acceptsSnapshot: (chatId: string, readRevision: number) => boolean; dispose(): void; resolve(chatId: string, saved: import("@/features/chat/session/chat-model-settings").ChatModelSettingsSelection, readRevision?: number | undefined): import("@/features/chat/session/chat-model-settings").ChatModelSettingsSelection; save(chatId: string, next: import("@/features/chat/session/chat-model-settings").ChatModelSettingsSelection, baseline: import("@/features/chat/session/chat-model-settings").ChatModelSettingsSelection): Promise<import("@/features/chat/session/chat-model-settings").ChatModelSettingsResult>; } | null>;
  liveModelSnapshotRef: React.RefObject<number>;
  activeChatIncognito: boolean;
  setActiveChatIncognito: React.Dispatch<React.SetStateAction<boolean>>;
  setIncognito: React.Dispatch<React.SetStateAction<boolean>>;
  stickToBottomRef: React.RefObject<boolean>;
  userDetachedFromBottomRef: React.RefObject<boolean>;
  enteringChatRef: React.RefObject<boolean>;
  navigateChat: (id: string | null, replace?: boolean) => void;
  clearUnread: (id: string, revision?: number | undefined) => void;
  chatCacheRef: React.RefObject<Map<string, import("@/shared/contracts/chat-client").ChatSnapshot>>;
  chatCacheScope: string;
  loadedChatIdsRef: React.RefObject<Set<string>>;
  setBrowserError: React.Dispatch<React.SetStateAction<string>>;
  browserInputDirtyRef: React.RefObject<boolean>;
  setBrowserTabs: React.Dispatch<React.SetStateAction<import("@/shared/contracts/chat-client").BrowserTab[]>>;
  setActiveBrowserTabId: React.Dispatch<React.SetStateAction<string>>;
  setBrowserUrl: React.Dispatch<React.SetStateAction<string>>;
  setBrowserInput: React.Dispatch<React.SetStateAction<string>>;
  setMessages: React.Dispatch<React.SetStateAction<import("@/shared/contracts/chat-client").Msg[]>>;
  setMessageOffset: React.Dispatch<React.SetStateAction<number>>;
  setHasEarlierMessages: React.Dispatch<React.SetStateAction<boolean>>;
  setLoadingEarlierMessages: React.Dispatch<React.SetStateAction<boolean>>;
  pendingQuestionIdRef: React.RefObject<string | null>;
  setPendingQuestion: React.Dispatch<React.SetStateAction<import("@/features/chat/transcript/question-contract").PendingChatQuestion | null>>;
  setPendingApproval: React.Dispatch<React.SetStateAction<import("@/features/chat/approvals/approval-panel").PendingApprovalView | null>>;
  setLiveStatus: React.Dispatch<React.SetStateAction<string>>;
  setActiveWorkspaceId: React.Dispatch<React.SetStateAction<string | null>>;
  setWorkspaces: React.Dispatch<React.SetStateAction<import("@/server/db/store").WorkspaceItem[]>>;
  setChatTitle: React.Dispatch<React.SetStateAction<string>>;
  setBusySynced: (value: boolean) => void;
  runtimeRef: React.RefObject<Map<string, import("@/shared/contracts/chat-client").ChatRuntime>>;
  setQuestionAnswers: React.Dispatch<React.SetStateAction<string[]>>;
  setQuestionCustom: React.Dispatch<React.SetStateAction<string[]>>;
  setQuestionCustomActive: React.Dispatch<React.SetStateAction<boolean[]>>;
  applySnapshot: (id: string, snap: import("@/shared/contracts/chat-client").ChatSnapshot, source?: "cache" | "server") => void;
  acceptServerSnapshot: (id: string, updatedAt?: string | undefined, skipUnchanged?: boolean) => boolean;
  applyContextUsage: (chatId: string, page: import("@/shared/contracts/chat-client").ChatPage) => void;
  renderedActivityRef: React.RefObject<Map<string, number>>;
  setAgentId: React.Dispatch<React.SetStateAction<string | undefined>>;
  setModelId: React.Dispatch<React.SetStateAction<string>>;
  setModelParams: React.Dispatch<React.SetStateAction<import("@/shared/model-picker/model-types").ModelParamSelection[]>>;
  applyChatMessageCheckpoint: (chatId: string, incoming: import("@/shared/contracts/chat-client").Msg[], isCurrent: () => boolean, replaceIdle?: boolean) => void;
  applyServerQueuedMessagesRef: React.RefObject<(chatId: string, messages: import("@/shared/contracts/chat-client").PersistedQueuedMessage[], removedIds?: string[] | undefined) => void>;
  observeQueuedVoiceCorrections: (chatId: string, messages: readonly { id: string; role: string; }[], isPrivate?: boolean | undefined) => void;
  workspaceDraftSaver: { edit(chatId: string, workspace: import("@/server/db/store").WorkspaceItem, patch: import("@/features/workspace/workspace-drafts").WorkspaceDraftPatch): void; merge(chatId: string, server: import("@/server/db/store").WorkspaceItem, local?: import("@/server/db/store").WorkspaceItem | undefined): import("@/server/db/store").WorkspaceItem; discard(chatId: string, workspaceId: string): void; clear(): void; };
  setChatGoal: React.Dispatch<React.SetStateAction<string>>;
  setChatGoalReferences: React.Dispatch<React.SetStateAction<import("@/shared/contracts/chat-client").ReferenceItem[]>>;
  setModeId: React.Dispatch<React.SetStateAction<string>>;
  setRuntimeMode: React.Dispatch<React.SetStateAction<"approval-required" | "auto-accept-edits" | "auto" | "full-access">>;
  setWorkspaceTab: React.Dispatch<React.SetStateAction<NonNullable<"canvas" | "plan" | "terminal" | "files" | "browser" | "desktops" | "monitor" | "team" | "memory" | "notes" | undefined>>>;
  setWorkspaceWidth: React.Dispatch<React.SetStateAction<number>>;
  workspaceDefaultCwd: string;
  setTerminalTabs: React.Dispatch<React.SetStateAction<import("@/shared/contracts/chat-client").TerminalTab[]>>;
  setActiveTerminalTabId: React.Dispatch<React.SetStateAction<string | null>>;
  setRemoteTerminalCwd: React.Dispatch<React.SetStateAction<string>>;
  setRemoteFileCwd: React.Dispatch<React.SetStateAction<string>>;
  draftInputRef: React.RefObject<string>;
  setInput: React.Dispatch<React.SetStateAction<string>>;
};
export function useLoadChat(read: () => UseLoadChatBindings, dependencies: React.DependencyList) {
  const loadChat = useCallback(async (id: string, opts?: { skipNav?: boolean; forceReload?: boolean }) => {
    const {
      setActiveSubagent, setAccountView, textareaRef, setComposerFocused, setMobileKeyboardInset,
      mobileKeyboardBaselineRef, setWorkspaceFullscreen, setWorkspaceOpen, setNotesOpen,
      setAutomationsOpen, setProjectHomeId, activeChatIdRef, stateRef, draftInputLoadedRef,
      saveNewChatDraft, referencesRef, persistActiveSnapshot, setReferences, composerPersistChatRef,
      composerDirtyUntilRef, inputUpdatedAtRef, setQueuedState, setLoadingChatId, setActiveChatId,
      chatLoadAbortRef, chatLoadRequestRef, chatRefreshEtagRef, chatModelSettingsRef,
      liveModelSnapshotRef, activeChatIncognito, setActiveChatIncognito, setIncognito, stickToBottomRef,
      userDetachedFromBottomRef, enteringChatRef, navigateChat, clearUnread, chatCacheRef,
      chatCacheScope, loadedChatIdsRef, setBrowserError, browserInputDirtyRef, setBrowserTabs,
      setActiveBrowserTabId, setBrowserUrl, setBrowserInput, setMessages, setMessageOffset,
      setHasEarlierMessages, setLoadingEarlierMessages, pendingQuestionIdRef, setPendingQuestion,
      setPendingApproval, setLiveStatus, setActiveWorkspaceId, setWorkspaces, setChatTitle,
      setBusySynced, runtimeRef, setQuestionAnswers, setQuestionCustom, setQuestionCustomActive,
      applySnapshot, acceptServerSnapshot, applyContextUsage, renderedActivityRef, setAgentId,
      setModelId, setModelParams, applyChatMessageCheckpoint, applyServerQueuedMessagesRef,
      observeQueuedVoiceCorrections, workspaceDraftSaver, setChatGoal, setChatGoalReferences, setModeId,
      setRuntimeMode, setWorkspaceTab, setWorkspaceWidth, workspaceDefaultCwd, setTerminalTabs,
      setActiveTerminalTabId, setRemoteTerminalCwd, setRemoteFileCwd, draftInputRef, setInput,
    } = read();
      setActiveSubagent(null);
      if (!opts?.skipNav) setAccountView(null);
      if (window.matchMedia("(max-width: 767px), (pointer: coarse)").matches) {
        textareaRef.current?.blur();
        setComposerFocused(false);
        setMobileKeyboardInset(0);
        mobileKeyboardBaselineRef.current = 0;
      }
      if (isMobileChatViewport()) {
        setWorkspaceFullscreen(false);
        setWorkspaceOpen(false);
      }
      setNotesOpen(false);
      setAutomationsOpen(false);
      setProjectHomeId(null);
      const alreadyActive = activeChatIdRef.current === id;
      const previousChatId = activeChatIdRef.current;
      if (!alreadyActive) {
        if (!previousChatId && !stateRef.current.incognito && draftInputLoadedRef.current) {
          saveNewChatDraft(stateRef.current.input, referencesRef.current);
        }
        persistActiveSnapshot();
        setReferences([]);
        composerPersistChatRef.current = null;
        composerDirtyUntilRef.current = 0;
        inputUpdatedAtRef.current = "";
        setQueuedState({ chatId: null, messages: [] });
        setLoadingChatId(id);
        setActiveChatId(id);
      }
      activeChatIdRef.current = id;
      chatLoadAbortRef.current?.abort();
      const controller = new AbortController();
      chatLoadAbortRef.current = controller;
      const requestId = ++chatLoadRequestRef.current;
      chatRefreshEtagRef.current.delete(id);
      const modelReadRevision = chatModelSettingsRef.current!.revision(id);
      const liveModelRevision = liveModelSnapshotRef.current;
      const resolveLoadedModel = (modelId: string, params?: ModelParamSelection[]) => {
        // Navigation and live refresh have separate requests. Do not roll the
        // picker back if live refresh already applied options during this load.
        if (liveModelRevision !== liveModelSnapshotRef.current) {
          return { modelId: stateRef.current.modelId, modelParams: stateRef.current.modelParams };
        }
        return chatModelSettingsRef.current!.resolve(id, { modelId, modelParams: Array.isArray(params) ? params : [] }, modelReadRevision);
      };
      if (!alreadyActive && activeChatIncognito && previousChatId) {
        await fetch("/api/browser", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "close", chatId: previousChatId }),
        }).catch(() => undefined);
        await fetch(`/api/chats/${previousChatId}`, { method: "DELETE" }).catch(() => undefined);
        setActiveChatIncognito(false);
        setIncognito(false);
      }
      if (activeChatIdRef.current !== id || chatLoadRequestRef.current !== requestId) return false;
      stickToBottomRef.current = true;
      userDetachedFromBottomRef.current = false;
      enteringChatRef.current = true;
      if (!opts?.skipNav) navigateChat(id);
      clearUnread(id);
      let cached = chatCacheRef.current.get(id);
      if (!cached && !opts?.forceReload && !activeChatIncognito) {
        const diskCached = await Promise.race([
          readClientChatSnapshot<ChatSnapshot>(chatCacheScope, id),
          new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 75)),
        ]);
        if (
          diskCached?.messages?.length &&
          activeChatIdRef.current === id &&
          chatLoadRequestRef.current === requestId
        ) {
          const selection = resolveLoadedModel(diskCached.modelId, diskCached.modelParams);
          cached = { ...diskCached, ...selection };
          chatCacheRef.current.set(id, cached);
        }
      }
      if (activeChatIdRef.current !== id || chatLoadRequestRef.current !== requestId) return false;
      const hasUsableCachedMessages = Boolean(cached?.messages.length);
      if (
        alreadyActive &&
        loadedChatIdsRef.current.has(id) &&
        hasUsableCachedMessages &&
        !opts?.forceReload
      ) {
        setLoadingChatId(null);
        return true;
      }

      setLoadingChatId(id);
      setBrowserError("");
      browserInputDirtyRef.current = false;
      setBrowserTabs([{ id: "browser-1", title: "New tab", url: "" }]);
      setActiveBrowserTabId("browser-1");
      setBrowserUrl("");
      setBrowserInput("");
      setActiveChatId(id);
      activeChatIdRef.current = id;
      setMessages([]);
      setMessageOffset(0);
      setHasEarlierMessages(false);
      setLoadingEarlierMessages(false);
      pendingQuestionIdRef.current = null;
      setPendingQuestion(null);
      setPendingApproval(null);
      setLiveStatus("");
      setActiveWorkspaceId(null);
      setWorkspaces([]);
      setChatTitle("Loading…");
      setBusySynced(Boolean(runtimeRef.current.get(id)));
      setPendingQuestion(null);
      setQuestionAnswers([]);
      setQuestionCustom([]);
      setQuestionCustomActive([]);

      const useChatCache = true;
      if (
        cached &&
        cached.messages.length > 0 &&
        cached.incognito !== undefined &&
        useChatCache &&
        !opts?.forceReload
      ) {
        if (chatLoadRequestRef.current !== requestId) return false;
        applySnapshot(id, cached, "cache");
        setLoadingChatId(null);
        // Soft revalidate in background without clearing UI
        void (async () => {
          try {
            const res = await readChatPage(id, { signal: controller.signal });
            if (
              !res.ok ||
              activeChatIdRef.current !== id ||
              chatLoadRequestRef.current !== requestId
            ) return;
            const data = (await res.json()) as ChatPage;
            if (activeChatIdRef.current !== id || chatLoadRequestRef.current !== requestId) return;
            if (!acceptServerSnapshot(id, data.chat.updatedAt)) return;
            applyContextUsage(id, data);
            const mid = storedChatPageModelId(data);
            if (data.chat.activityRevision !== undefined) renderedActivityRef.current.set(id, data.chat.activityRevision);
            const serverMessages = mapApiMessages(data.chat.messages, data.chat.runStatus);
            const live = runtimeRef.current.get(id);
            const next = projectChatPage(data, resolveLoadedModel(mid, data.chat.modelParams), {
              chatId: id,
              messages: live
                ? mergeMessages(stateRef.current.messages, serverMessages, live.assistantMessageId)
                : mergeMessages(cached.messages, serverMessages),
              sessionFallback: cached.sessionState,
              messageOffset: cached.messageOffset,
            });
            chatCacheRef.current.set(id, next);
            void writeClientChatSnapshot(chatCacheScope, id, next);
            if (
              activeChatIdRef.current !== id ||
              chatLoadRequestRef.current !== requestId
            ) return;
            setActiveChatIncognito(Boolean(next.incognito));
            setIncognito(Boolean(next.incognito));
            setChatTitle(next.chatTitle);
            setAgentId(next.agentId);
            if (!runtimeRef.current.has(id)) {
              stateRef.current.modelId = next.modelId;
              stateRef.current.modelParams = next.modelParams;
              setModelId(next.modelId);
              setModelParams(next.modelParams);
            }
            applyChatMessageCheckpoint(id, serverMessages, () =>
              activeChatIdRef.current === id && chatLoadRequestRef.current === requestId, true,
            );
            applyServerQueuedMessagesRef.current(id, next.queuedMessages, next.removedQueuedMessageIds);
            observeQueuedVoiceCorrections(id, serverMessages, next.incognito);
            setWorkspaces(current => {
              if (activeChatIdRef.current !== id || chatLoadRequestRef.current !== requestId) return current;
              const byId = new Map(current.map(item => [item.id, item]));
              return next.workspaces.map(item => workspaceDraftSaver.merge(id, item, byId.get(item.id)));
            });
            setBrowserTabs(next.browserContext.tabs);
            setActiveBrowserTabId(next.browserContext.activeTabId);
            const activeTab = next.browserContext.tabs.find(
              (tab) => tab.id === next.browserContext.activeTabId,
            );
            setBrowserUrl(activeTab?.url || "");
            setBrowserInput(activeTab?.url || "");
            const session = next.sessionState || {};
            setChatGoal(session.goal || "");
            setChatGoalReferences(session.goalReferences || []);
            setModeId(session.modeId || "agent");
            const serverRuntimeMode = normalizeRuntimeMode(next.runtimeMode);
            setRuntimeMode(serverRuntimeMode);
            localStorage.setItem(RUNTIME_MODE_STORAGE_KEY, serverRuntimeMode);
            setPendingApproval(next.pendingApproval ?? null);
            setActiveWorkspaceId(
              session.activeWorkspaceId && next.workspaces.some((item) => item.id === session.activeWorkspaceId)
                ? session.activeWorkspaceId
                : next.workspaces[0]?.id ?? null,
            );
            setWorkspaceTab(normalizeWorkspaceTab(session.workspaceTab));
            if (!isMobileChatViewport()) setWorkspaceOpen(Boolean(session.workspaceOpen));
            setWorkspaceWidth(
              typeof session.workspaceWidth === "number"
                ? Math.min(WORKSPACE_MAX_WIDTH, Math.max(WORKSPACE_MIN_WIDTH, session.workspaceWidth))
                : 380,
            );
            const loadedTerminalTabs = normalizeTerminalTabs(session, workspaceDefaultCwd);
            const loadedActiveTerminalTabId =
              session.activeTerminalTabId && loadedTerminalTabs.some((tab) => tab.id === session.activeTerminalTabId)
                ? session.activeTerminalTabId
                : loadedTerminalTabs[0].id;
            setTerminalTabs(loadedTerminalTabs);
            setActiveTerminalTabId(loadedActiveTerminalTabId);
            setRemoteTerminalCwd(loadedTerminalTabs.find((tab) => tab.id === loadedActiveTerminalTabId)?.cwd || workspaceDefaultCwd);
            setRemoteFileCwd(normalizeWorkDirectory(session.fileCwd || session.remoteCwd, workspaceDefaultCwd));
            const remoteInput = session.input;
            if (
              (!inputUpdatedAtRef.current && composerPersistChatRef.current !== id) ||
              shouldAcceptRemoteComposerInput({
                dirtyUntil: composerDirtyUntilRef.current,
                localUpdatedAt: inputUpdatedAtRef.current,
                remoteUpdatedAt: session.inputUpdatedAt,
                remoteInput,
              })
            ) {
              const draftInput = typeof remoteInput === "string" ? remoteInput : "";
              draftInputRef.current = draftInput;
              stateRef.current.input = draftInput;
              setInput(draftInput);
              setReferences(next.incognito ? [] : session.draftReferences ?? []);
              inputUpdatedAtRef.current = session.inputUpdatedAt || "";
              if (composerPersistChatRef.current !== id) composerDirtyUntilRef.current = 0;
              const extra = session.extraFields || {};
              const questionDraft = restoreQuestionDraft(next.pendingQuestion, extra);
              setQuestionAnswers(questionDraft.answers);
              setQuestionCustom(questionDraft.custom);
              setQuestionCustomActive(questionDraft.customActive);
            }
            composerPersistChatRef.current = id;
            pendingQuestionIdRef.current = next.pendingQuestion?.questionId ?? null;
            setPendingQuestion(next.pendingQuestion ?? null);
            setBusySynced(
              next.runStatus === "running" ||
                next.runStatus === "waiting_input" ||
                (next.runStatus === "paused" && Boolean(next.queueMessage)) ||
                next.runStatus === "waiting_for_user" ||
                Boolean(next.pendingQuestion || next.pendingApproval),
            );
          } catch {
            /* ignore */
          }
        })();
        return true;
      }

      try {
        const res = await readChatPage(id, { signal: controller.signal });
        if (chatLoadRequestRef.current !== requestId) return false;
        if (!res.ok) {
          toast.error("Could not open chat");
          navigateChat(null, true);
          return false;
        }
        const data = (await res.json()) as ChatPage;
        if (chatLoadRequestRef.current !== requestId) return false;
        if (!acceptServerSnapshot(id, data.chat.updatedAt)) return false;
        applyContextUsage(id, data);
        const mid = storedChatPageModelId(data);
        const serverMessages = mapApiMessages(data.chat.messages, data.chat.runStatus);
        const snap = projectChatPage(data, resolveLoadedModel(mid, data.chat.modelParams), {
          chatId: id,
          messages: serverMessages,
        });
        chatCacheRef.current.set(data.chat.id, snap);
        if (!snap.incognito) void writeClientChatSnapshot(chatCacheScope, data.chat.id, snap);
        applySnapshot(data.chat.id, snap);
        setLoadingChatId(null);
        return true;
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return false;
        toast.error("Could not open chat");
        return false;
      } finally {
        if (chatLoadRequestRef.current === requestId) {
          setLoadingChatId(null);
        }
      }
    }, dependencies);
  return loadChat;
}

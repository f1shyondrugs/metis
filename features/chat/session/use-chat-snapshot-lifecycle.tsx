"use client";

import type { ChatSessionSnapshotState } from "@/features/chat/session/chat-session-snapshot-state";
import { readChatPage } from "@/features/chat/session/chat-page-reader";
import { normalizeComposerDraftReferences } from "@/shared/references/composer-references";
import { restoreQuestionDraft } from "@/features/chat/transcript/question-contract";
import { useCallback } from "react";
import { chatProgramEventsChanged } from "@/features/chat/run/chat-program-events";
import { mergeQueuedFollowUps, shouldAcceptRemoteComposerInput } from "@/features/chat/composer/composer-send";
import { hydrateQueuedFollowUp, serializeQueuedFollowUps } from "@/features/chat/queue/queue-client";
import { normalizeRuntimeMode } from "@/shared/contracts/runtime-mode";
import { WORKSPACE_MAX_WIDTH, WORKSPACE_MIN_WIDTH } from "@/features/workspace/workspace-layout";
import type { ChatPage, ChatSnapshot } from "@/shared/contracts/chat-client";
import { mapApiMessages } from "@/features/chat/transcript/message-projection";
import { CHAT_MESSAGE_PRELOAD_MAX } from "@/features/chat/session/chat-navigation";
import { normalizeBrowserContext, normalizeWorkspaceTab, workspaceOpenFromSession, normalizeTerminalTabs, normalizeWorkDirectory, workspacesFromChat } from "@/features/workspace/workspace-session";
import { MODE_STORAGE_KEY } from "@/features/chat/session/chat-preference-contract";
import { RUNTIME_MODE_STORAGE_KEY } from "@/features/chat/session/chat-preference-contract";

type UsePersistActiveSnapshotBindings = {
  activeChatIdRef: React.RefObject<string | null>;
  activeChatIncognito: boolean;
  stateRef: React.RefObject<ChatSessionSnapshotState>;
  referencesRef: React.RefObject<import("@/shared/contracts/chat-client").ReferenceItem[]>;
  chatCacheRef: React.RefObject<Map<string, import("@/shared/contracts/chat-client").ChatSnapshot>>;
  removedIdsFor: (chatId: string) => Set<string>;
  inputUpdatedAtRef: React.RefObject<string>;
  composerPersistChatRef: React.RefObject<string | null>;
};
export function usePersistActiveSnapshot(read: () => UsePersistActiveSnapshotBindings, dependencies: React.DependencyList) {
  const persistActiveSnapshot = useCallback(() => {
    const {
      activeChatIdRef, activeChatIncognito, stateRef, referencesRef, chatCacheRef, removedIdsFor,
      inputUpdatedAtRef, composerPersistChatRef,
    } = read();
    const id = activeChatIdRef.current;
    if (!id || activeChatIncognito) return;
    const s = stateRef.current;
    if (s.chatId !== id || s.queueChatId !== id || s.loadingChatId) return;
    const draftReferences = normalizeComposerDraftReferences(referencesRef.current);
    const cachedMessages = s.messages.slice(-CHAT_MESSAGE_PRELOAD_MAX).map((m) => ({
      ...m,
      streaming: false,
      thinkingDone: m.thinking ? true : m.thinkingDone,
    }));
    chatCacheRef.current.set(id, {
      messages: cachedMessages,
      chatTitle: s.chatTitle,
      incognito: false,
      agentId: s.agentId,
      modelId: s.modelId,
      modelParams: s.modelParams,
      removedQueuedMessageIds: [...removedIdsFor(id)],
      queuedMessages: serializeQueuedFollowUps(s.queuedMessages, "snapshot"),
      workspaces: s.workspaces,
      browserContext: normalizeBrowserContext(
        {
          tabs: s.browserTabs,
          activeTabId: s.activeBrowserTabId,
          sessionKey: id,
          updatedAt: new Date().toISOString(),
        },
        id,
      ),
      sessionState: {
        input: s.input,
        draftReferences,
        inputUpdatedAt: inputUpdatedAtRef.current || undefined,
        terminalCwd: s.remoteTerminalCwd,
        fileCwd: s.remoteFileCwd,
        terminalTabs: s.terminalTabs,
        activeTerminalTabId: s.activeTerminalTabId || undefined,
        workspaceTab: s.workspaceTab,
        activeWorkspaceId: s.activeWorkspaceId,
        workspaceOpen: s.workspaceOpen,
        workspaceWidth: s.workspaceWidth,
        modeId: s.modeId,
      },
      messageOffset: 0,
      hasEarlierMessages: s.hasEarlierMessages || s.messages.length > cachedMessages.length,
    });
    void fetch(`/api/chats/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        queuedMessages: serializeQueuedFollowUps(s.queuedMessages, "snapshot"),
        browserContext: {
          tabs: s.browserTabs,
          activeTabId: s.activeBrowserTabId,
          sessionKey: id,
          updatedAt: new Date().toISOString(),
        },
        sessionState: {
          ...(composerPersistChatRef.current === id
            ? {
                input: s.input,
                draftReferences,
                inputUpdatedAt: inputUpdatedAtRef.current || undefined,
              }
            : {}),
          terminalCwd: s.remoteTerminalCwd,
          fileCwd: s.remoteFileCwd,
          terminalTabs: s.terminalTabs,
          activeTerminalTabId: s.activeTerminalTabId || undefined,
          workspaceTab: s.workspaceTab,
          activeWorkspaceId: s.activeWorkspaceId,
          workspaceOpen: s.workspaceOpen,
          workspaceWidth: s.workspaceWidth,
          modeId: s.modeId,
        },
      }),
    });
  }, dependencies);
  return persistActiveSnapshot;
}

type UseApplyChatSnapshotBindings = {
  acceptServerSnapshot: (id: string, updatedAt?: string | undefined, skipUnchanged?: boolean) => boolean;
  loadedChatIdsRef: React.RefObject<Set<string>>;
  renderedActivityRef: React.RefObject<Map<string, number>>;
  setChatGoal: React.Dispatch<React.SetStateAction<string>>;
  setChatGoalReferences: React.Dispatch<React.SetStateAction<import("@/shared/contracts/chat-client").ReferenceItem[]>>;
  clearUnread: (id: string, revision?: number | undefined) => void;
  seenChatUpdatedAtRef: React.RefObject<Map<string, string>>;
  setAttentionChatIds: React.Dispatch<React.SetStateAction<string[]>>;
  setActiveChatId: React.Dispatch<React.SetStateAction<string | null>>;
  activeChatIdRef: React.RefObject<string | null>;
  setChatTitle: React.Dispatch<React.SetStateAction<string>>;
  setActiveChatIncognito: React.Dispatch<React.SetStateAction<boolean>>;
  setIncognito: React.Dispatch<React.SetStateAction<boolean>>;
  setAgentId: React.Dispatch<React.SetStateAction<string | undefined>>;
  chatModelSettingsRef: React.RefObject<{ revision: (chatId: string) => number; pending: (chatId: string) => boolean; acceptsSnapshot: (chatId: string, readRevision: number) => boolean; dispose(): void; resolve(chatId: string, saved: import("@/features/chat/session/chat-model-settings").ChatModelSettingsSelection, readRevision?: number | undefined): import("@/features/chat/session/chat-model-settings").ChatModelSettingsSelection; save(chatId: string, next: import("@/features/chat/session/chat-model-settings").ChatModelSettingsSelection, baseline: import("@/features/chat/session/chat-model-settings").ChatModelSettingsSelection): Promise<import("@/features/chat/session/chat-model-settings").ChatModelSettingsResult>; } | null>;
  stateRef: React.RefObject<ChatSessionSnapshotState>;
  setModelId: React.Dispatch<React.SetStateAction<string>>;
  setModeId: React.Dispatch<React.SetStateAction<string>>;
  setRuntimeMode: React.Dispatch<React.SetStateAction<"approval-required" | "auto-accept-edits" | "auto" | "full-access">>;
  setPendingApproval: React.Dispatch<React.SetStateAction<import("@/features/chat/approvals/approval-panel").PendingApprovalView | null>>;
  setModelParams: React.Dispatch<React.SetStateAction<import("@/shared/model-picker/model-types").ModelParamSelection[]>>;
  setWorkspaces: React.Dispatch<React.SetStateAction<import("@/server/db/store").WorkspaceItem[]>>;
  workspaceDraftSaver: { edit(chatId: string, workspace: import("@/server/db/store").WorkspaceItem, patch: import("@/features/workspace/workspace-drafts").WorkspaceDraftPatch): void; merge(chatId: string, server: import("@/server/db/store").WorkspaceItem, local?: import("@/server/db/store").WorkspaceItem | undefined): import("@/server/db/store").WorkspaceItem; discard(chatId: string, workspaceId: string): void; clear(): void; };
  setActiveWorkspaceId: React.Dispatch<React.SetStateAction<string | null>>;
  setWorkspaceTab: React.Dispatch<React.SetStateAction<NonNullable<"canvas" | "plan" | "terminal" | "files" | "browser" | "desktops" | "monitor" | "team" | "memory" | "notes" | undefined>>>;
  setWorkspaceOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setWorkspaceWidth: React.Dispatch<React.SetStateAction<number>>;
  workspaceDefaultCwd: string;
  setTerminalTabs: React.Dispatch<React.SetStateAction<import("@/shared/contracts/chat-client").TerminalTab[]>>;
  setActiveTerminalTabId: React.Dispatch<React.SetStateAction<string | null>>;
  setRemoteTerminalCwd: React.Dispatch<React.SetStateAction<string>>;
  setRemoteFileCwd: React.Dispatch<React.SetStateAction<string>>;
  inputUpdatedAtRef: React.RefObject<string>;
  composerPersistChatRef: React.RefObject<string | null>;
  composerDirtyUntilRef: React.RefObject<number>;
  draftInputRef: React.RefObject<string>;
  setInput: React.Dispatch<React.SetStateAction<string>>;
  setReferences: (next: import("@/shared/contracts/chat-client").ReferenceItem[] | ((current: import("@/shared/contracts/chat-client").ReferenceItem[]) => import("@/shared/contracts/chat-client").ReferenceItem[])) => void;
  setComposerSyncNonce: React.Dispatch<React.SetStateAction<number>>;
  setReferenceMenu: React.Dispatch<React.SetStateAction<{ query: string; kind: "canvas" | "plan" | "terminal" | "browser" | "memory" | "chat" | "file" | "note" | "issue" | "calendar-event" | "automation" | "skill" | null; search?: string | undefined; start: number; end: number; } | null>>;
  setMessages: React.Dispatch<React.SetStateAction<import("@/shared/contracts/chat-client").Msg[]>>;
  setMessageOffset: React.Dispatch<React.SetStateAction<number>>;
  setHasEarlierMessages: React.Dispatch<React.SetStateAction<boolean>>;
  removedIdsFor: (chatId: string) => Set<string>;
  observeQueuedVoiceCorrections: (chatId: string, messages: readonly { id: string; role: string; }[], isPrivate?: boolean | undefined) => void;
  setQueuedState: React.Dispatch<React.SetStateAction<import("@/features/chat/queue/queue-client").ChatQueueState<import("@/shared/contracts/chat-client").QueuedMessage>>>;
  removedQueueIdsRef: React.RefObject<Map<string, Set<string>>>;
  setBrowserTabs: React.Dispatch<React.SetStateAction<import("@/shared/contracts/chat-client").BrowserTab[]>>;
  setActiveBrowserTabId: React.Dispatch<React.SetStateAction<string>>;
  setBrowserUrl: React.Dispatch<React.SetStateAction<string>>;
  setBrowserInput: React.Dispatch<React.SetStateAction<string>>;
  setLiveStatus: React.Dispatch<React.SetStateAction<string>>;
  setBusySynced: (value: boolean) => void;
  runtimeRef: React.RefObject<Map<string, import("@/shared/contracts/chat-client").ChatRuntime>>;
  pendingQuestionIdRef: React.RefObject<string | null>;
  setPendingQuestion: React.Dispatch<React.SetStateAction<import("@/features/chat/transcript/question-contract").PendingChatQuestion | null>>;
  setQuestionAnswers: React.Dispatch<React.SetStateAction<string[]>>;
  setQuestionCustom: React.Dispatch<React.SetStateAction<string[]>>;
  setQuestionCustomActive: React.Dispatch<React.SetStateAction<boolean[]>>;
  setQuestionError: React.Dispatch<React.SetStateAction<string | null>>;
  setQuestionFieldErrors: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  setPaneKey: React.Dispatch<React.SetStateAction<number>>;
};
export function useApplyChatSnapshot(read: () => UseApplyChatSnapshotBindings, dependencies: React.DependencyList) {
  const applySnapshot = useCallback((id: string, snap: ChatSnapshot, source: "cache" | "server" = "server") => {
    const {
      acceptServerSnapshot, loadedChatIdsRef, renderedActivityRef, setChatGoal, setChatGoalReferences,
      clearUnread, seenChatUpdatedAtRef, setAttentionChatIds, setActiveChatId, activeChatIdRef,
      setChatTitle, setActiveChatIncognito, setIncognito, setAgentId, chatModelSettingsRef, stateRef,
      setModelId, setModeId, setRuntimeMode, setPendingApproval, setModelParams, setWorkspaces,
      workspaceDraftSaver, setActiveWorkspaceId, setWorkspaceTab, setWorkspaceOpen, setWorkspaceWidth,
      workspaceDefaultCwd, setTerminalTabs, setActiveTerminalTabId, setRemoteTerminalCwd,
      setRemoteFileCwd, inputUpdatedAtRef, composerPersistChatRef, composerDirtyUntilRef, draftInputRef,
      setInput, setReferences, setComposerSyncNonce, setReferenceMenu, setMessages, setMessageOffset,
      setHasEarlierMessages, removedIdsFor, observeQueuedVoiceCorrections, setQueuedState,
      removedQueueIdsRef, setBrowserTabs, setActiveBrowserTabId, setBrowserUrl, setBrowserInput,
      setLiveStatus, setBusySynced, runtimeRef, pendingQuestionIdRef, setPendingQuestion,
      setQuestionAnswers, setQuestionCustom, setQuestionCustomActive, setQuestionError,
      setQuestionFieldErrors, setPaneKey,
    } = read();
    if (!acceptServerSnapshot(id, snap.updatedAt)) return;
    loadedChatIdsRef.current.add(id);
    if (snap.activityRevision !== undefined) renderedActivityRef.current.set(id, snap.activityRevision);
    const browser = normalizeBrowserContext(snap.browserContext, id);
    const session = snap.sessionState || {};
    setChatGoal(session.goal || "");
    setChatGoalReferences(session.goalReferences || []);
    clearUnread(id);
    if (snap.updatedAt) seenChatUpdatedAtRef.current.set(id, snap.updatedAt);
    if (!snap.pendingQuestion) {
      setAttentionChatIds((current) => current.filter((chatId) => chatId !== id));
    }
    setActiveChatId(id);
    activeChatIdRef.current = id;
    setChatTitle(snap.chatTitle);
    setActiveChatIncognito(Boolean(snap.incognito));
    setIncognito(Boolean(snap.incognito));
    setAgentId(snap.agentId);
    const savedSelection = chatModelSettingsRef.current!.resolve(id, { modelId: snap.modelId, modelParams: snap.modelParams ?? [] });
    stateRef.current.modelId = savedSelection.modelId;
    stateRef.current.modelParams = savedSelection.modelParams;
    setModelId(savedSelection.modelId);
    const savedModeId = session.modeId || "agent";
    setModeId(savedModeId);
    if (typeof window !== "undefined") localStorage.setItem(MODE_STORAGE_KEY, savedModeId);
    const savedRuntimeMode = normalizeRuntimeMode(snap.runtimeMode);
    setRuntimeMode(savedRuntimeMode);
    if (typeof window !== "undefined") localStorage.setItem(RUNTIME_MODE_STORAGE_KEY, savedRuntimeMode);
    setPendingApproval(snap.pendingApproval ?? null);
    setModelParams(savedSelection.modelParams);
    setWorkspaces((snap.workspaces ?? []).map(item => workspaceDraftSaver.merge(id, item)));
    setActiveWorkspaceId(
      session.activeWorkspaceId && snap.workspaces?.some((item) => item.id === session.activeWorkspaceId)
        ? session.activeWorkspaceId
        : snap.workspaces?.[0]?.id ?? null,
    );
    setWorkspaceTab(normalizeWorkspaceTab(session.workspaceTab));
    setWorkspaceOpen(workspaceOpenFromSession(session.workspaceOpen));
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
    const remoteInput = typeof session.input === "string" ? session.input : "";
    const allowRemoteComposer =
      source === "cache" ||
      (!inputUpdatedAtRef.current && composerPersistChatRef.current !== id) ||
      shouldAcceptRemoteComposerInput({
        dirtyUntil: composerDirtyUntilRef.current,
        localUpdatedAt: inputUpdatedAtRef.current,
        remoteUpdatedAt: session.inputUpdatedAt,
        remoteInput,
      });
    if (allowRemoteComposer) {
      draftInputRef.current = remoteInput;
      stateRef.current.input = remoteInput;
      setInput(remoteInput);
      setReferences(snap.incognito ? [] : session.draftReferences ?? []);
      if (composerPersistChatRef.current !== id) {
        setComposerSyncNonce((current) => current + 1);
      }
      inputUpdatedAtRef.current = session.inputUpdatedAt || "";
      if (source === "server" && composerPersistChatRef.current !== id) {
        composerDirtyUntilRef.current = 0;
      }
    }
    if (source === "server") composerPersistChatRef.current = id;
    const extra = session.extraFields || {};
    setReferenceMenu(null);
    setMessages(snap.messages);
    setMessageOffset(snap.messageOffset);
    setHasEarlierMessages(snap.hasEarlierMessages);
    for (const messageId of snap.removedQueuedMessageIds ?? []) removedIdsFor(id).add(messageId);
    if (source === "server") observeQueuedVoiceCorrections(id, snap.messages, snap.incognito);
    // Cached history can render immediately; its queue must wait for the server.
    setQueuedState(source === "cache" ? { chatId: null, messages: [] } : { chatId: id, messages:
      mergeQueuedFollowUps(
        [],
        (snap.queuedMessages ?? []).map(hydrateQueuedFollowUp),
        { removedIds: removedQueueIdsRef.current.get(id), consumedIds: snap.messages.filter((message) => message.role === "user").map((message) => message.id) },
      ),
    });
    setBrowserTabs(browser.tabs);
    setActiveBrowserTabId(browser.activeTabId);
    const activeTab = browser.tabs.find((tab) => tab.id === browser.activeTabId);
    setBrowserUrl(activeTab?.url || "");
    setBrowserInput(activeTab?.url || "");
    setLiveStatus("");
    if (snap.queueMessage) setLiveStatus(snap.queueMessage);
    setBusySynced(
      Boolean(
        runtimeRef.current.has(id) ||
          snap.runStatus === "running" ||
          snap.runStatus === "waiting_for_user" ||
          snap.runStatus === "waiting_input" ||
          (snap.runStatus === "paused" && Boolean(snap.queueMessage)) ||
          snap.pendingQuestion,
      ),
    );
    pendingQuestionIdRef.current = snap.pendingQuestion?.questionId ?? null;
    setPendingQuestion(snap.pendingQuestion ?? null);
    const questionDraft = restoreQuestionDraft(snap.pendingQuestion, extra);
    setQuestionAnswers(questionDraft.answers);
    setQuestionCustom(questionDraft.custom);
    setQuestionCustomActive(questionDraft.customActive);
    setQuestionError(null);
    setQuestionFieldErrors({});
    setPaneKey((k) => k + 1);
  }, dependencies);
  return applySnapshot;
}

type UseRefreshActiveChatBindings = {
  chatModelSettingsRef: React.RefObject<{ revision: (chatId: string) => number; pending: (chatId: string) => boolean; acceptsSnapshot: (chatId: string, readRevision: number) => boolean; dispose(): void; resolve(chatId: string, saved: import("@/features/chat/session/chat-model-settings").ChatModelSettingsSelection, readRevision?: number | undefined): import("@/features/chat/session/chat-model-settings").ChatModelSettingsSelection; save(chatId: string, next: import("@/features/chat/session/chat-model-settings").ChatModelSettingsSelection, baseline: import("@/features/chat/session/chat-model-settings").ChatModelSettingsSelection): Promise<import("@/features/chat/session/chat-model-settings").ChatModelSettingsResult>; } | null>;
  chatLoadRequestRef: React.RefObject<number>;
  activeChatIdRef: React.RefObject<string | null>;
  chatRefreshQueueRef: React.RefObject<ReturnType<typeof import("@/features/chat/queue/chat-refresh-queue").createChatRefreshQueue>>;
  chatRefreshEtagRef: React.RefObject<Map<string, string>>;
  stateRef: React.RefObject<ChatSessionSnapshotState>;
  acceptServerSnapshot: (id: string, updatedAt?: string | undefined, skipUnchanged?: boolean) => boolean;
  applyContextUsage: (chatId: string, page: import("@/shared/contracts/chat-client").ChatPage) => void;
  runtimeRef: React.RefObject<Map<string, import("@/shared/contracts/chat-client").ChatRuntime>>;
  liveModelSnapshotRef: React.RefObject<number>;
  setModelId: React.Dispatch<React.SetStateAction<string>>;
  setModelParams: React.Dispatch<React.SetStateAction<import("@/shared/model-picker/model-types").ModelParamSelection[]>>;
  renderedActivityRef: React.RefObject<Map<string, number>>;
  setChatTitle: React.Dispatch<React.SetStateAction<string>>;
  applyChatMessageCheckpoint: (chatId: string, incoming: import("@/shared/contracts/chat-client").Msg[], isCurrent: () => boolean, replaceIdle?: boolean) => void;
  applyServerQueuedMessagesRef: React.RefObject<(chatId: string, messages: import("@/shared/contracts/chat-client").PersistedQueuedMessage[], removedIds?: string[] | undefined) => void>;
  observeQueuedVoiceCorrections: (chatId: string, messages: readonly { id: string; role: string; }[], isPrivate?: boolean | undefined) => void;
  setChatGoal: React.Dispatch<React.SetStateAction<string>>;
  setChatGoalReferences: React.Dispatch<React.SetStateAction<import("@/shared/contracts/chat-client").ReferenceItem[]>>;
  setModeId: React.Dispatch<React.SetStateAction<string>>;
  setRuntimeMode: React.Dispatch<React.SetStateAction<"approval-required" | "auto-accept-edits" | "auto" | "full-access">>;
  setWorkspaces: React.Dispatch<React.SetStateAction<import("@/server/db/store").WorkspaceItem[]>>;
  workspaceDraftSaver: { edit(chatId: string, workspace: import("@/server/db/store").WorkspaceItem, patch: import("@/features/workspace/workspace-drafts").WorkspaceDraftPatch): void; merge(chatId: string, server: import("@/server/db/store").WorkspaceItem, local?: import("@/server/db/store").WorkspaceItem | undefined): import("@/server/db/store").WorkspaceItem; discard(chatId: string, workspaceId: string): void; clear(): void; };
  setActiveWorkspaceId: React.Dispatch<React.SetStateAction<string | null>>;
  pendingQuestionIdRef: React.RefObject<string | null>;
  setPendingQuestion: React.Dispatch<React.SetStateAction<import("@/features/chat/transcript/question-contract").PendingChatQuestion | null>>;
  setPendingApproval: React.Dispatch<React.SetStateAction<import("@/features/chat/approvals/approval-panel").PendingApprovalView | null>>;
  setQuestionAnswers: React.Dispatch<React.SetStateAction<string[]>>;
  setQuestionCustom: React.Dispatch<React.SetStateAction<string[]>>;
  setQuestionCustomActive: React.Dispatch<React.SetStateAction<boolean[]>>;
  setBusySynced: (value: boolean) => void;
  setLiveStatus: React.Dispatch<React.SetStateAction<string>>;
  notifiedQuestionRef: React.RefObject<string | null>;
  notifyAttentionRef: React.RefObject<(chatId: string, questionId: string, body: string) => void>;
};
export function useRefreshActiveChat(read: () => UseRefreshActiveChatBindings, dependencies: React.DependencyList) {
  const refreshActiveChatFromServer = useCallback(async (chatId: string) => {
    const {
      chatModelSettingsRef, chatLoadRequestRef, activeChatIdRef, chatRefreshQueueRef,
      chatRefreshEtagRef, stateRef, acceptServerSnapshot, applyContextUsage, runtimeRef,
      liveModelSnapshotRef, setModelId, setModelParams, renderedActivityRef, setChatTitle,
      applyChatMessageCheckpoint, applyServerQueuedMessagesRef, observeQueuedVoiceCorrections,
      setChatGoal, setChatGoalReferences, setModeId, setRuntimeMode, setWorkspaces, workspaceDraftSaver,
      setActiveWorkspaceId, pendingQuestionIdRef, setPendingQuestion, setPendingApproval,
      setQuestionAnswers, setQuestionCustom, setQuestionCustomActive, setBusySynced, setLiveStatus,
      notifiedQuestionRef, notifyAttentionRef,
    } = read();
    // Keep metadata and other messages current without replaying checkpoint text
    // into the locally streamed assistant response.
    const settings = chatModelSettingsRef.current;
    if (!settings) return;
    const loadRequest = chatLoadRequestRef.current;
    const isCurrent = () => chatModelSettingsRef.current === settings
      && activeChatIdRef.current === chatId && chatLoadRequestRef.current === loadRequest;
    await chatRefreshQueueRef.current(chatId, async () => {
      if (document.visibilityState === "hidden" || !isCurrent()) return;
      const modelReadRevision = settings.revision(chatId);
      try {
        const previousEtag = chatRefreshEtagRef.current.get(chatId);
        const res = await readChatPage(chatId, { headers: previousEtag ? { "If-None-Match": previousEtag } : undefined });
        if (!res.ok || !isCurrent()) return;
        const data = (await res.json()) as ChatPage;
        if (!isCurrent()) return;
        const etag = res.headers.get("etag");
        const activityChanged = chatProgramEventsChanged(stateRef.current.messages, data.chat.messages);
        // Queue/model/session writes deliberately keep the sidebar timestamp.
        // A new ETag still represents a new durable snapshot of those fields.
        const metadataChanged = Boolean(etag && etag !== previousEtag);
        if (!acceptServerSnapshot(chatId, data.chat.updatedAt, !activityChanged && !metadataChanged)) return;
        applyContextUsage(chatId, data);
        const liveRun = runtimeRef.current.has(chatId);
        const modelSnapshotAccepted = !liveRun && settings.acceptsSnapshot(chatId, modelReadRevision);
        if (data.chat.modelId && modelSnapshotAccepted) {
          liveModelSnapshotRef.current++;
          const params = data.chat.modelParams ?? [];
          stateRef.current.modelId = data.chat.modelId;
          stateRef.current.modelParams = params;
          setModelId(data.chat.modelId);
          setModelParams(params);
        }
        // Do not let a 304 hide options that this read did not apply.
        if (etag && (!data.chat.modelId || modelSnapshotAccepted)) {
          chatRefreshEtagRef.current.set(chatId, etag);
          if (chatRefreshEtagRef.current.size > 32) {
            chatRefreshEtagRef.current.delete(chatRefreshEtagRef.current.keys().next().value!);
          }
        }
        if (data.chat.activityRevision !== undefined) renderedActivityRef.current.set(chatId, data.chat.activityRevision);
        setChatTitle(data.chat.title);
        applyChatMessageCheckpoint(chatId, mapApiMessages(data.chat.messages, data.chat.runStatus), isCurrent);
        applyServerQueuedMessagesRef.current(chatId, Array.isArray(data.chat.queuedMessages) ? data.chat.queuedMessages : [], data.chat.removedQueuedMessageIds);
        observeQueuedVoiceCorrections(chatId, data.chat.messages, data.chat.incognito);
        const serverModeId = data.chat.sessionState?.modeId || "agent";
        setChatGoal(data.chat.sessionState?.goal || "");
        setChatGoalReferences(data.chat.sessionState?.goalReferences || []);
        setModeId(serverModeId);
        if (typeof window !== "undefined") localStorage.setItem(MODE_STORAGE_KEY, serverModeId);
        const serverRuntimeMode = normalizeRuntimeMode(data.chat.runtimeMode);
        setRuntimeMode(serverRuntimeMode);
        localStorage.setItem(RUNTIME_MODE_STORAGE_KEY, serverRuntimeMode);
        const serverWorkspaces = workspacesFromChat(data.chat);
        setWorkspaces((current) => {
          if (!isCurrent()) return current;
          const localById = new Map(current.map((item) => [item.id, item]));
          return serverWorkspaces.map((item) =>
            workspaceDraftSaver.merge(chatId, item, localById.get(item.id)),
          );
        });
        setActiveWorkspaceId((current) =>
          current && serverWorkspaces.some((item) => item.id === current)
            ? current
            : serverWorkspaces[0]?.id ?? null,
        );
        const waitingForInput =
          data.chat.runStatus === "waiting_input" ||
          data.chat.runStatus === "waiting_for_user" ||
          Boolean(data.chat.pendingQuestion || data.chat.pendingApproval);
        const previousQuestionId = pendingQuestionIdRef.current;
        pendingQuestionIdRef.current = data.chat.pendingQuestion?.questionId ?? null;
        setPendingQuestion(data.chat.pendingQuestion ?? null);
        setPendingApproval(data.chat.pendingApproval ?? null);
        if (
          data.chat.pendingQuestion &&
          data.chat.pendingQuestion.questionId !== previousQuestionId
        ) {
          setQuestionAnswers(restoreQuestionDraft(data.chat.pendingQuestion, data.chat.sessionState?.extraFields).answers);
          setQuestionCustom(restoreQuestionDraft(data.chat.pendingQuestion, data.chat.sessionState?.extraFields).custom);
          setQuestionCustomActive(restoreQuestionDraft(data.chat.pendingQuestion, data.chat.sessionState?.extraFields).customActive);
        }
        setBusySynced(
          runtimeRef.current.has(chatId) ||
            data.chat.runStatus === "running" ||
            waitingForInput,
        );
        setLiveStatus(data.chat.queueMessage || "");
        if (data.chat.pendingQuestion?.questionId &&
            notifiedQuestionRef.current !== data.chat.pendingQuestion.questionId) {
          notifiedQuestionRef.current = data.chat.pendingQuestion.questionId;
          const questions = data.chat.pendingQuestion.questions;
          notifyAttentionRef.current(
            chatId,
            data.chat.pendingQuestion.questionId,
            questions.length === 1
              ? questions[0].question
              : `${questions.length} questions need your input.`,
          );
        }
      } catch {
        /* EventSource replay or the disconnected fallback will retry. */
      }
    });
  }, dependencies);
  return refreshActiveChatFromServer;
}

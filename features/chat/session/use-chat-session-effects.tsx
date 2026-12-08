"use client";
import type { ChatSessionSnapshotState } from "@/features/chat/session/chat-session-snapshot-state";
import { normalizeComposerDraftReferences } from "@/shared/references/composer-references";
import { useEffect, useRef } from "react";
import { scheduleUiBackgroundTask } from "@/shared/ui/ui-work-scheduling";
import { chatActivityIndicator } from "@/features/chat/session/chat-activity";
import { shouldPersistComposerSession } from "@/features/chat/composer/composer-send";
import { serializeQueuedFollowUps } from "@/features/chat/queue/queue-client";
import { pruneMemoryChatCache, shouldPersistClientChatSnapshot, writeClientChatSnapshot } from "@/features/chat/session/client-chat-cache";
import { CHAT_LIST_POLL_ACTIVE_MS, CHAT_LIST_POLL_IDLE_MS } from "@/features/chat/session/chat-list-poll";
import { loadUnreadChatIds, saveUnreadChatIds, CHAT_MESSAGE_PRELOAD_MAX } from "@/features/chat/session/chat-navigation";
import { normalizeBrowserContext } from "@/features/workspace/workspace-session";


type UseRestoreChatUnreadIdsBindings = {
  setUnreadChatIds: React.Dispatch<React.SetStateAction<string[]>>;
};
export function useRestoreChatUnreadIds(read: () => UseRestoreChatUnreadIdsBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      setUnreadChatIds,
    } = read();
    setUnreadChatIds(loadUnreadChatIds());
  }, dependencies);
}

type UseClearVisibleChatUnreadBindings = {
  activeChatId: string | null;
  clearUnread: (id: string, revision?: number | undefined) => void;
};
export function useClearVisibleChatUnread(read: () => UseClearVisibleChatUnreadBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      activeChatId, clearUnread,
    } = read(); if (activeChatId) clearUnread(activeChatId); }, dependencies);
}

type UseChatDocumentVisibilityBindings = {
  setDocumentVisible: React.Dispatch<React.SetStateAction<boolean>>;
  activeChatIdRef: React.RefObject<string | null>;
  clearUnread: (id: string, revision?: number | undefined) => void;
};
export function useChatDocumentVisibility(read: () => UseChatDocumentVisibilityBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      setDocumentVisible, activeChatIdRef, clearUnread,
    } = read();
    const handleVisibilityChange = () => {
      setDocumentVisible(!document.hidden);
      if (!document.hidden && activeChatIdRef.current) {
        clearUnread(activeChatIdRef.current);
      }
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);
    handleVisibilityChange();
    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, dependencies);
}

type UseSyncActiveSessionRefBindings = {
  stateRef: React.RefObject<ChatSessionSnapshotState>;
  activeChatId: string | null;
  incognito: boolean;
  queuedState: import("@/features/chat/queue/queue-client").ChatQueueState<import("@/shared/contracts/chat-client").QueuedMessage>;
  loadingChatId: string | null;
  messages: import("@/shared/contracts/chat-client").Msg[];
  chatTitle: string;
  agentId: string | undefined;
  modelId: string;
  defaultModelId: string;
  defaultModelParams: import("@/shared/model-picker/model-types").ModelParamSelection[];
  modelParams: import("@/shared/model-picker/model-types").ModelParamSelection[];
  modeId: string;
  queuedMessages: import("@/shared/contracts/chat-client").QueuedMessage[];
  workspaces: import("@/server/db/store").WorkspaceItem[];
  browserTabs: import("@/shared/contracts/chat-client").BrowserTab[];
  activeBrowserTabId: string;
  remoteTerminalCwd: string;
  remoteFileCwd: string;
  terminalTabs: import("@/shared/contracts/chat-client").TerminalTab[];
  activeTerminalTabId: string | null;
  workspaceTab: NonNullable<"canvas" | "plan" | "terminal" | "files" | "browser" | "desktops" | "monitor" | "team" | "memory" | "notes" | undefined>;
  activeWorkspaceId: string | null;
  workspaceOpen: boolean;
  workspaceWidth: number;
  messageOffset: number;
  hasEarlierMessages: boolean;
  input: string;
};
export function useSyncActiveSessionRef(read: () => UseSyncActiveSessionRefBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      stateRef, activeChatId, incognito, queuedState, loadingChatId, messages, chatTitle, agentId,
      modelId, defaultModelId, defaultModelParams, modelParams, modeId, queuedMessages, workspaces,
      browserTabs, activeBrowserTabId, remoteTerminalCwd, remoteFileCwd, terminalTabs,
      activeTerminalTabId, workspaceTab, activeWorkspaceId, workspaceOpen, workspaceWidth,
      messageOffset, hasEarlierMessages, input,
    } = read();
    stateRef.current = {
      chatId: activeChatId,
      incognito,
      queueChatId: queuedState.chatId,
      loadingChatId,
      messages,
      chatTitle,
      agentId,
      modelId,
      defaultModelId,
      defaultModelParams,
      modelParams,
      modeId,
      queuedMessages,
      workspaces,
      browserTabs,
      activeBrowserTabId,
      remoteTerminalCwd,
      remoteFileCwd,
      terminalTabs,
      activeTerminalTabId,
      workspaceTab,
      activeWorkspaceId,
      workspaceOpen,
      workspaceWidth,
      messageOffset,
      hasEarlierMessages,
      input,
    };
  }, dependencies);
}

type UsePersistBrowserSessionBindings = {
  activeChatId: string | null;
  activeChatIncognito: boolean;
  browserTabs: import("@/shared/contracts/chat-client").BrowserTab[];
  activeBrowserTabId: string;
};
export function usePersistBrowserSession(read: () => UsePersistBrowserSessionBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      activeChatId, activeChatIncognito, browserTabs, activeBrowserTabId,
    } = read();
    if (!activeChatId || activeChatIncognito) return;
    const browserContext = normalizeBrowserContext(
      {
        tabs: browserTabs,
        activeTabId: activeBrowserTabId,
        sessionKey: activeChatId,
        updatedAt: new Date().toISOString(),
      },
      activeChatId,
    );
    const timer = window.setTimeout(() => {
      void fetch(`/api/chats/${activeChatId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ browserContext }),
      });
    }, 250);
    return () => window.clearTimeout(timer);
  }, dependencies);
}

type UsePersistComposerSessionBindings = {
  activeChatId: string | null;
  activeChatIncognito: boolean;
  composerPersistChatRef: React.RefObject<string | null>;
  browserUrlUpdatedAtRef: React.RefObject<string>;
  activeChatIdRef: React.RefObject<string | null>;
  stateRef: React.RefObject<ChatSessionSnapshotState>;
  referencesRef: React.RefObject<import("@/shared/contracts/chat-client").ReferenceItem[]>;
  inputUpdatedAtRef: React.RefObject<string>;
  browserUrl: string;
  pendingQuestion: import("@/features/chat/transcript/question-contract").PendingChatQuestion | null;
  questionCustom: string[];
  questionAnswers: string[];
  questionCustomActive: boolean[];
  remoteTerminalCwd: string;
  remoteFileCwd: string;
  terminalTabs: import("@/shared/contracts/chat-client").TerminalTab[];
  activeTerminalTabId: string | null;
  workspaceTab: NonNullable<"canvas" | "plan" | "terminal" | "files" | "browser" | "desktops" | "monitor" | "team" | "memory" | "notes" | undefined>;
  activeWorkspaceId: string | null;
  workspaceOpen: boolean;
  workspaceWidth: number;
};
export function usePersistComposerSession(read: () => UsePersistComposerSessionBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      activeChatId, activeChatIncognito, composerPersistChatRef, browserUrlUpdatedAtRef,
      activeChatIdRef, stateRef, referencesRef, inputUpdatedAtRef, browserUrl, pendingQuestion,
      questionCustom, questionAnswers, questionCustomActive, remoteTerminalCwd, remoteFileCwd,
      terminalTabs, activeTerminalTabId, workspaceTab, activeWorkspaceId, workspaceOpen, workspaceWidth,
    } = read();
    if (!activeChatId || activeChatIncognito) return;
    const persistComposer = shouldPersistComposerSession({
      chatId: activeChatId,
      persistChatId: composerPersistChatRef.current,
      incognito: activeChatIncognito,
    });
    const nowIso = new Date().toISOString();
    browserUrlUpdatedAtRef.current = nowIso;
    const timer = window.setTimeout(() => {
      if (activeChatIdRef.current !== activeChatId) return;
      void fetch(`/api/chats/${activeChatId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionState: {
            ...(persistComposer
              ? {
                  input: stateRef.current.input,
                  draftReferences: normalizeComposerDraftReferences(referencesRef.current),
                  inputUpdatedAt: inputUpdatedAtRef.current || undefined,
                }
              : {}),
            browserUrl,
            browserUrlUpdatedAt: browserUrlUpdatedAtRef.current || undefined,
            extraFields: {
              questionDraftId: pendingQuestion?.questionId,
              questionCustom,
              questionAnswers,
              questionCustomActive,
            },
            terminalCwd: remoteTerminalCwd,
            fileCwd: remoteFileCwd,
            terminalTabs,
            activeTerminalTabId: activeTerminalTabId || undefined,
            workspaceTab,
            activeWorkspaceId,
            workspaceOpen,
            workspaceWidth,
          },
        }),
      });
    // Session state is best-effort autosave. Keep typing from rewriting the
    // complete denormalized chat record on every short pause.
    }, 400);
    return () => window.clearTimeout(timer);
  }, dependencies);
}

type UseMergeRemoteComposerSessionBindings = {
  activeChatId: string | null;
  activeChatIncognito: boolean;
  activeChatIdRef: React.RefObject<string | null>;
  stateRef: React.RefObject<ChatSessionSnapshotState>;
  runtimeRef: React.RefObject<Map<string, import("@/shared/contracts/chat-client").ChatRuntime>>;
  pendingQuestionIdRef: React.RefObject<string | null>;
  recoveryFingerprintRef: React.RefObject<Map<string, string>>;
};
export function useMergeRemoteComposerSession(read: () => UseMergeRemoteComposerSessionBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      activeChatId, activeChatIncognito, activeChatIdRef, stateRef, runtimeRef, pendingQuestionIdRef,
      recoveryFingerprintRef,
    } = read();
    if (!activeChatId || activeChatIncognito) return;
    let disposed = false;
    let controller: AbortController | null = null;

    const saveRecoveryState = async () => {
      if (disposed || activeChatIdRef.current !== activeChatId) return;
      const state = stateRef.current;
      const runActive = runtimeRef.current.has(activeChatId);
      const runStatus = runActive
        ? pendingQuestionIdRef.current ? "waiting_for_user" : "running"
        : "idle";
      const terminals = state.terminalTabs.map((tab) => ({
        id: tab.id,
        sessionId: tab.sessionId,
        cwd: tab.cwd,
        reachable: Boolean(tab.sessionId),
      }));
      const fingerprint = JSON.stringify({
        input: state.input,
        workspaceTab: state.workspaceTab,
        activeWorkspaceId: state.activeWorkspaceId,
        workspaceOpen: state.workspaceOpen,
        workspaceWidth: state.workspaceWidth,
        browserTabs: state.browserTabs,
        activeBrowserTabId: state.activeBrowserTabId,
        terminals,
        activeTerminalTabId: state.activeTerminalTabId,
        runStatus,
      });
      if (recoveryFingerprintRef.current.get(activeChatId) === fingerprint) return;

      controller?.abort();
      controller = new AbortController();
      try {
        const response = await fetch("/api/recovery", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chatId: activeChatId,
            checkpoint: "periodic",
            runStatus,
            sessionState: {
              input: state.input,
              workspaceTab: state.workspaceTab,
              activeWorkspaceId: state.activeWorkspaceId,
              workspaceOpen: state.workspaceOpen,
              workspaceWidth: state.workspaceWidth,
              terminalTabs: state.terminalTabs,
              activeTerminalTabId: state.activeTerminalTabId,
            },
            browser: {
              tabs: state.browserTabs.map((tab) => ({ id: tab.id, title: tab.title, url: tab.url })),
              activeTabId: state.activeBrowserTabId,
              reachable: true,
            },
            terminals,
            notesView: {
              x: 0,
              y: 0,
              zoom: 1,
              selectedNoteId: null,
            },
            resumeMarker: runActive
              ? { safe: false, reason: "Run was active at the last checkpoint." }
              : { safe: true },
          }),
          signal: controller.signal,
        });
        if (response.status === 404) return;
        if (response.status === 503) return;
        if (!response.ok) throw new Error("Could not save the session recovery state.");
        recoveryFingerprintRef.current.set(activeChatId, fingerprint);
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") return;
        // Periodic checkpoints are best-effort; retry quietly on the next interval.
      }
    };

    const timer = window.setInterval(() => void saveRecoveryState(), 15_000);
    return () => {
      disposed = true;
      window.clearInterval(timer);
      controller?.abort();
    };
  }, dependencies);
}

type UseReconcileSidebarActivityBindings = {
  chats: import("@/server/db/store").ChatIndexEntry[];
  latestActivityRef: React.RefObject<Map<string, number>>;
  acknowledgedActivityRef: React.RefObject<Map<string, number>>;
  setUnreadChatIds: React.Dispatch<React.SetStateAction<string[]>>;
  setAttentionChatIds: React.Dispatch<React.SetStateAction<string[]>>;
  notifyAttentionRef: React.RefObject<(chatId: string, questionId: string, body: string) => void>;
};
export function useReconcileSidebarActivity(read: () => UseReconcileSidebarActivityBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      chats, latestActivityRef, acknowledgedActivityRef, setUnreadChatIds, setAttentionChatIds,
      notifyAttentionRef,
    } = read();
      for (const chat of chats) latestActivityRef.current.set(chat.id, chat.activityRevision ?? 0);
      const serverUnreadIds = chats.filter(chat =>
        (chat.unread ?? chat.badge === "blue") &&
        (chat.activityRevision === undefined || chat.activityRevision > (acknowledgedActivityRef.current.get(chat.id) ?? -1))
      ).map(chat => chat.id);
      setUnreadChatIds(serverUnreadIds);
      saveUnreadChatIds(serverUnreadIds);
      const attentionChats = chats.filter(chat => chat.pendingQuestion || chat.pendingApproval);
      setAttentionChatIds(chats.filter(chat => chatActivityIndicator(chat) === "question" || chatActivityIndicator(chat) === "error").map(chat => chat.id));
      for (const chat of attentionChats) {
        const question = chat.pendingQuestion;
        if (!question) continue;
        const body = question.questions.length === 1
          ? question.questions[0].question
          : `${question.questions.length} questions need your input.`;
        notifyAttentionRef.current(chat.id, question.questionId, body);
      }
  }, dependencies);
}

type UseObserveChatRevisionEventsBindings = {
  authed: boolean | null;
  pendingChatSyncRef: React.RefObject<Map<string, "created" | "updated" | "deleted">>;
  chatSyncRefreshTimerRef: React.RefObject<number | null>;
  loadChats: () => Promise<void>;
  activeChatIdRef: React.RefObject<string | null>;
  openDraft: (opts?: { skipNav?: boolean | undefined; projectId?: string | null | undefined; } | undefined) => void;
  refreshActiveChatFromServer: (chatId: string) => Promise<void>;
  chatSyncConnectedRef: React.RefObject<boolean>;
};
export function useObserveChatRevisionEvents(read: () => UseObserveChatRevisionEventsBindings, dependencies: React.DependencyList) {
  // A new navigation callback is not a reconnect. Read the current handlers
  // when the event is delivered, without reopening the account's SSE stream.
  const latest = useRef(read);
  useEffect(() => { latest.current = read; }, [read]);
  useEffect(() => {
    const {
      authed, pendingChatSyncRef, chatSyncRefreshTimerRef, chatSyncConnectedRef,
    } = read();
    if (!authed) return;
    const pendingChatSync = pendingChatSyncRef.current;
    const source = new EventSource("/api/chats/events");
    const scheduleRefresh = () => {
      if (chatSyncRefreshTimerRef.current !== null) return;
      chatSyncRefreshTimerRef.current = window.setTimeout(() => {
        chatSyncRefreshTimerRef.current = null;
        const pending = new Map(pendingChatSync);
        pendingChatSync.clear();
        const { loadChats, activeChatIdRef, openDraft, refreshActiveChatFromServer } = latest.current();
        void loadChats();
        const current = activeChatIdRef.current;
        if (!current) return;
        const kind = pending.get(current);
        if (!kind) return;
        if (kind === "deleted") {
          void openDraft();
          return;
        }
        void refreshActiveChatFromServer(current);
      }, 80);
    };
    const onReady = () => {
      chatSyncConnectedRef.current = true;
      const current = latest.current().activeChatIdRef.current;
      if (current) pendingChatSync.set(current, "updated");
      scheduleRefresh();
    };
    const onChat = (raw: Event) => {
      try {
        const payload = JSON.parse((raw as MessageEvent<string>).data) as {
          chatId?: string;
          kind?: "created" | "updated" | "deleted";
        };
        if (!payload.chatId) return;
        pendingChatSync.set(payload.chatId, payload.kind || "updated");
        scheduleRefresh();
      } catch {
        // A malformed event is ignored; its durable cursor will still advance.
      }
    };
    source.onopen = () => { chatSyncConnectedRef.current = true; };
    source.onerror = () => { chatSyncConnectedRef.current = false; };
    source.addEventListener("ready", onReady);
    source.addEventListener("chat", onChat);
    return () => {
      chatSyncConnectedRef.current = false;
      source.close();
      if (chatSyncRefreshTimerRef.current !== null) {
        window.clearTimeout(chatSyncRefreshTimerRef.current);
        chatSyncRefreshTimerRef.current = null;
      }
      pendingChatSync.clear();
    };
  }, dependencies);
}

type UseRefreshRunningChatBindings = {
  authed: boolean | null;
  activeChatId: string | null;
  loadingChatId: string | null;
  chats: import("@/server/db/store").ChatIndexEntry[];
  projectedTranscript: import("@/features/chat/run/chat-program-events").ChatTranscriptItem<import("@/shared/contracts/chat-client").Msg>[];
  busy: boolean;
  runningChatIds: string[];
  chatSyncConnectedRef: React.RefObject<boolean>;
  refreshActiveChatFromServer: (chatId: string) => Promise<void>;
};
export function useRefreshRunningChat(read: () => UseRefreshRunningChatBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      authed, activeChatId, loadingChatId, chats, projectedTranscript, busy, runningChatIds,
      chatSyncConnectedRef, refreshActiveChatFromServer,
    } = read();
    if (!authed || !activeChatId || loadingChatId) return;
    const currentChatRunsRemotely = chats.some(
      (chat) => chat.id === activeChatId &&
        (chat.runStatus === "running" || chat.runStatus === "waiting_input" || chat.runStatus === "waiting_for_user"),
    );
    const pendingTeamActivity = projectedTranscript.some(item =>
      item.kind === "team-activity" ? item.activities.some(activity => activity.status === "queued" || activity.status === "running")
        : item.kind === "team-review" && ["queued", "running", "switching", "waiting_input", "waiting_for_user"].includes(item.status),
    );
    const liveSnapshot =
      currentChatRunsRemotely ||
      busy ||
      pendingTeamActivity ||
      Boolean(activeChatId && runningChatIds.includes(activeChatId));
    const interval = window.setInterval(() => {
      if (document.visibilityState === "hidden") return;
      if (chatSyncConnectedRef.current && !liveSnapshot) return;
      void refreshActiveChatFromServer(activeChatId);
    }, liveSnapshot ? 2000 : 15000);
    return () => window.clearInterval(interval);
  }, dependencies);
}

type UsePollSidebarChatsBindings = {
  authed: boolean | null;
  loadChats: () => Promise<void>;
  activeChatIdRef: React.RefObject<string | null>;
  refreshActiveChatFromServer: (chatId: string) => Promise<void>;
};
export function usePollSidebarChats(read: () => UsePollSidebarChatsBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      authed, loadChats, activeChatIdRef, refreshActiveChatFromServer,
    } = read();
    if (!authed) return;
    const refresh = () => {
      if (document.visibilityState === "hidden") return;
      void loadChats();
      const current = activeChatIdRef.current;
      if (current) void refreshActiveChatFromServer(current);
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, dependencies);
}

type UseCheckVisibleChatFreshnessBindings = {
  activeChatIdRef: React.RefObject<string | null>;
  authed: boolean | null;
  stateRef: React.RefObject<ChatSessionSnapshotState>;
  runningChatIds: string[];
  refreshActiveChatFromServer: (chatId: string) => Promise<void>;
};
export function useCheckVisibleChatFreshness(read: () => UseCheckVisibleChatFreshnessBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      activeChatIdRef, authed, stateRef, runningChatIds, refreshActiveChatFromServer,
    } = read();
    const current = activeChatIdRef.current;
    if (!authed || !current || stateRef.current.loadingChatId || runningChatIds.includes(current)) return;
    // Catch up on model options skipped while a local stream owned the chat.
    void refreshActiveChatFromServer(current);
  }, dependencies);
}

type UsePollActiveSidebarRunsBindings = {
  authed: boolean | null;
  chats: import("@/server/db/store").ChatIndexEntry[];
  chatSyncConnectedRef: React.RefObject<boolean>;
  loadChats: () => Promise<void>;
};
export function usePollActiveSidebarRuns(read: () => UsePollActiveSidebarRunsBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      authed, chats, chatSyncConnectedRef, loadChats,
    } = read();
    if (!authed) return;
    const hasActiveRun = chats.some((chat) =>
      ["running", "waiting_input", "waiting_for_user"].includes(chat.runStatus || ""),
    );
    const interval = window.setInterval(() => {
      if (document.visibilityState === "hidden") return;
      if (chatSyncConnectedRef.current) return;
      void loadChats();
    }, hasActiveRun ? CHAT_LIST_POLL_ACTIVE_MS : CHAT_LIST_POLL_IDLE_MS);
    return () => window.clearInterval(interval);
  }, dependencies);
}

type UseWarmChatSnapshotCacheBindings = {
  activeChatId: string | null;
  activeChatIncognito: boolean;
  loadingChatId: string | null;
  queuedState: import("@/features/chat/queue/queue-client").ChatQueueState<import("@/shared/contracts/chat-client").QueuedMessage>;
  busy: boolean;
  messages: import("@/shared/contracts/chat-client").Msg[];
  chatCacheRef: React.RefObject<Map<string, import("@/shared/contracts/chat-client").ChatSnapshot>>;
  chatTitle: string;
  agentId: string | undefined;
  modelId: string;
  modelParams: import("@/shared/model-picker/model-types").ModelParamSelection[];
  removedIdsFor: (chatId: string) => Set<string>;
  queuedMessages: import("@/shared/contracts/chat-client").QueuedMessage[];
  workspaces: import("@/server/db/store").WorkspaceItem[];
  browserTabs: import("@/shared/contracts/chat-client").BrowserTab[];
  activeBrowserTabId: string;
  runtimeMode: "approval-required" | "auto-accept-edits" | "auto" | "full-access";
  pendingApproval: import("@/features/chat/approvals/approval-panel").PendingApprovalView | null;
  remoteTerminalCwd: string;
  remoteFileCwd: string;
  terminalTabs: import("@/shared/contracts/chat-client").TerminalTab[];
  activeTerminalTabId: string | null;
  workspaceTab: NonNullable<"canvas" | "plan" | "terminal" | "files" | "browser" | "desktops" | "monitor" | "team" | "memory" | "notes" | undefined>;
  activeWorkspaceId: string | null;
  workspaceOpen: boolean;
  workspaceWidth: number;
  modeId: string;
  pendingQuestion: import("@/features/chat/transcript/question-contract").PendingChatQuestion | null;
  hasEarlierMessages: boolean;
  chats: import("@/server/db/store").ChatIndexEntry[];
};
export function useWarmChatSnapshotCache(read: () => UseWarmChatSnapshotCacheBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      activeChatId, activeChatIncognito, loadingChatId, queuedState, busy, messages, chatCacheRef,
      chatTitle, agentId, modelId, modelParams, removedIdsFor, queuedMessages, workspaces, browserTabs,
      activeBrowserTabId, runtimeMode, pendingApproval, remoteTerminalCwd, remoteFileCwd, terminalTabs,
      activeTerminalTabId, workspaceTab, activeWorkspaceId, workspaceOpen, workspaceWidth, modeId,
      pendingQuestion, hasEarlierMessages, chats,
    } = read();
    if (!activeChatId || activeChatIncognito || loadingChatId || queuedState.chatId !== activeChatId) return;
    if (!shouldPersistClientChatSnapshot({ busy })) return;
    return scheduleUiBackgroundTask(() => {
    const cachedMessages = messages.slice(-CHAT_MESSAGE_PRELOAD_MAX).map((m) => ({
      ...m,
      streaming: false,
      thinkingDone: m.thinking ? true : m.thinkingDone,
    }));
    chatCacheRef.current.set(activeChatId, {
      messages: cachedMessages,
      chatTitle,
      incognito: false,
      agentId,
      modelId,
      modelParams,
      removedQueuedMessageIds: [...removedIdsFor(activeChatId)],
      queuedMessages: serializeQueuedFollowUps(queuedMessages, "snapshot"),
      workspaces,
      browserContext: normalizeBrowserContext(
        {
          tabs: browserTabs,
          activeTabId: activeBrowserTabId,
          sessionKey: activeChatId,
          updatedAt: new Date().toISOString(),
        },
        activeChatId,
      ),
      runtimeMode,
      pendingApproval: pendingApproval ?? undefined,
      sessionState: {
        terminalCwd: remoteTerminalCwd,
        fileCwd: remoteFileCwd,
        terminalTabs,
        activeTerminalTabId: activeTerminalTabId || undefined,
        workspaceTab,
        activeWorkspaceId,
        workspaceOpen,
        workspaceWidth,
        modeId,
      },
      runStatus: pendingQuestion
        ? "waiting_input"
        : busy
          ? "running"
          : "completed",
      pendingQuestion: pendingQuestion ?? undefined,
      messageOffset: 0,
      hasEarlierMessages: hasEarlierMessages || messages.length > cachedMessages.length,
    });
    pruneMemoryChatCache(
      chatCacheRef.current,
      [activeChatId, ...chats.slice(0, 3).map((chat) => chat.id)],
    );
    });
  }, dependencies);
}

type UsePersistChatSnapshotCacheBindings = {
  activeChatId: string | null;
  activeChatIncognito: boolean;
  loadingChatId: string | null;
  queuedState: import("@/features/chat/queue/queue-client").ChatQueueState<import("@/shared/contracts/chat-client").QueuedMessage>;
  busy: boolean;
  chatCacheRef: React.RefObject<Map<string, import("@/shared/contracts/chat-client").ChatSnapshot>>;
  chatCacheScope: string;
};
export function usePersistChatSnapshotCache(read: () => UsePersistChatSnapshotCacheBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      activeChatId, activeChatIncognito, loadingChatId, queuedState, busy, chatCacheRef, chatCacheScope,
    } = read();
    if (!activeChatId || activeChatIncognito || loadingChatId || queuedState.chatId !== activeChatId) return;
    if (!shouldPersistClientChatSnapshot({ busy })) return;
    return scheduleUiBackgroundTask(() => {
      const snapshot = chatCacheRef.current.get(activeChatId);
      if (snapshot) void writeClientChatSnapshot(chatCacheScope, activeChatId, snapshot);
    }, 1500);
  }, dependencies);
}

type UseFlushChatPageStateBindings = {
  persistActiveSnapshot: () => void;
  activeChatIdRef: React.RefObject<string | null>;
  stateRef: React.RefObject<ChatSessionSnapshotState>;
  draftInputLoadedRef: React.RefObject<boolean>;
  saveNewChatDraft: (draftInput: string, references: import("@/shared/contracts/chat-client").ReferenceItem[]) => void;
  referencesRef: React.RefObject<import("@/shared/contracts/chat-client").ReferenceItem[]>;
  persistQueuedFollowUps: (chatId: string | null, items: import("@/shared/contracts/chat-client").QueuedMessage[], keepalive?: boolean) => void;
};
export function useFlushChatPageState(read: () => UseFlushChatPageStateBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      persistActiveSnapshot, activeChatIdRef, stateRef, draftInputLoadedRef, saveNewChatDraft,
      referencesRef, persistQueuedFollowUps,
    } = read();
    const flush = () => {
      persistActiveSnapshot();
      if (!activeChatIdRef.current && !stateRef.current.incognito && draftInputLoadedRef.current) {
        saveNewChatDraft(stateRef.current.input, referencesRef.current);
      }
      const current = stateRef.current;
      persistQueuedFollowUps(current.chatId, current.queuedMessages, true);
    };
    const retryQueue = () => {
      const current = stateRef.current;
      persistQueuedFollowUps(current.chatId, current.queuedMessages);
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") flush();
      else retryQueue();
    };
    window.addEventListener("pagehide", flush);
    window.addEventListener("pageshow", retryQueue);
    window.addEventListener("online", retryQueue);
    window.addEventListener("focus", retryQueue);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("pagehide", flush);
      window.removeEventListener("pageshow", retryQueue);
      window.removeEventListener("online", retryQueue);
      window.removeEventListener("focus", retryQueue);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, dependencies);
}

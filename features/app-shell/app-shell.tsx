"use client";
import type { ChatSessionSnapshotState } from "@/features/chat/session/chat-session-snapshot-state";
import { useChatPrefetch } from "@/features/chat/session/use-chat-prefetch";
import { ChatModelMenuContent } from "@/features/chat/composer/chat-model-menu-content";
import { useChatList } from "@/features/chat/session/use-chat-list";
import { useParentChat } from "@/features/chat/session/use-parent-chat";
import { useModelChains, useChatModelChain, notifyModelChainsChanged } from "@/features/settings/sections/use-model-chains";
import { useReferenceSearch } from "@/shared/references/use-reference-search";
import { ReferencePicker } from "@/shared/references/reference-picker";
import { useProjectMessageMembers } from "@/features/projects/project-message-author";
import { composerPickerSurfaceClass } from "@/shared/ui/picker-frame";
import { ComposerCommandPicker, WORKSPACE_COMMAND_TABS, commandResults, commandScope, composerCommands } from "@/features/chat/composer/composer-command-picker";
import { DEEP_RESEARCH_MODE_ID } from "@/shared/contracts/deep-research";
import { WorkspaceDesktopsPanel } from "@/features/workspace/desktops/workspace-desktops-panel";
import { useNotesSpellcheck } from "@/shared/editor/spellcheck-menu";
import { modelAccountGroups, modelAccountKey, modelAccountLabel } from "@/shared/model-picker/model-account-groups";
import { notifyClientError } from "@/features/app-shell/client-error-notifications";
import { useNotificationInbox } from "@/features/account/use-notification-inbox";
import { DesktopFileDrop } from "@/features/devices/desktop-file-drop";
import { SignInScreen } from "@/features/auth/sign-in-screen";
import { AccountMenu, useAccountProfile } from "@/features/account/account-menu";

import { useAccountNotifications } from "@/features/account/use-account-notifications";
import { useIsMobile } from "@/shared/ui/use-mobile";
import { UpdateCompleteDialog } from "@/features/settings/sections/update-complete-dialog";
import { SettingsDialog } from "@/features/settings/navigation/settings-dialog";
import { composerIsComposing } from "@/shared/references/composer-references";
import { resolveReferenceQuery } from "@/shared/references/reference-query";
import { ComposerReferenceChips } from "@/features/chat/composer/composer-reference-chips";
import { QuestionForm } from "@/features/chat/transcript/question-form";
import { usePublicBaseUrl } from "@/shared/sharing/public-base-url-view";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { UploadTray } from "@/features/workspace/files/upload-progress";
import { ComposerAddMenu } from "@/features/chat/composer/composer-add-menu";
import { useSearchParams } from "next/navigation";
import { ArrowUp, Fullscreen, LoaderCircle, Minimize2, Reply, Square, X } from "lucide-react";
import { toast } from "sonner";
import { ChatAttachmentPreviews } from "@/features/chat/transcript/chat-attachment-previews";
import { FileWorkspaceContext } from "@/shared/attachments/file-workspace-actions";
import { InternalLinkPreviewChat } from "@/shared/references/internal-link-preview";
import { useLiveMessageMotion } from "@/features/chat/run/use-live-message-motion";
import { AgentActivity } from "@/features/chat/run/agent-activity";
import { latestPreparingTool } from "@/shared/contracts/tool-preparation";
import { activeEditedFilesMessageId, editedFilesForMessage } from "@/features/chat/transcript/edited-files";
import { SidebarQueuedCount } from "@/features/chat/queue/sidebar-queued-count";
import { ChatFileDropZone } from "@/features/chat/composer/chat-file-drop-zone";
import { composerPlainText } from "@/features/chat/composer/rich-composer-input";
import { useComposerResume } from "@/features/chat/composer/use-composer-resume";
import { QueuedMessagesDisclosure } from "@/features/chat/queue/queued-messages-disclosure";
import { ChatGoalBanner } from "@/features/chat/composer/chat-goal-banner";
import { ChatGoalCommandDialog } from "@/features/chat/composer/chat-goal-command-dialog";
import { ChatTodoBar } from "@/features/chat/transcript/chat-todo-bar";
import { ProjectAgentActions, useProjectChatAgents } from "@/features/projects/project-agents-panel";
import type { ProjectAgent } from "@/server/projects/project-team-types";
import { ProjectTeamWorkspace } from "@/features/projects/project-team-workspace";
import { FieldDictationContext } from "@/shared/forms/field-dictation-view";
import { UpdateStatusProbe } from "@/features/settings/sections/update-channel-nav";
import { MaintenanceScreen } from "@/features/app-shell/maintenance-screen";
import type { MemoryItem } from "@/features/agents/memories-panel";
import { WorkspaceMemoryPanel } from "@/features/workspace/workspace-memory-panel";
import { ApprovalPanel } from "@/features/chat/approvals/approval-panel";
import { ProviderLogo } from "@/shared/model-picker/provider-logo";
import { ProviderSetupPrompt } from "@/features/settings/providers/provider-setup-prompt";
import { projectDefaultModel, projectModelLockMessage } from "@/features/projects/project-model";
import { createChatModelSettingsQueue } from "@/features/chat/session/chat-model-settings";
import { modelForSelection, unavailableClaudeSelectionLabel } from "@/shared/model-picker/model-selection";
import type { ModelInfo } from "@/shared/model-picker/model-types";
import { usePlanUsageSnapshot, usageForSelectedProvider } from "@/features/chat/composer/quota-gauges";
import { contextPressure, contextWindowForSelection, estimateContextTokens } from "@/shared/model-picker/context-window";
import { claudeResolvedModelId, contextDisplayBudget, selectContextSample } from "@/shared/model-picker/chat-context-usage";
import { cancelVoiceWithUndo } from "@/shared/forms/voice-input";
import { dedupeChatBarSubagents, isBarSubagentLive, isChatBarSubagent, isSidebarSubagentTrace, subagentWaitActivity } from "@/shared/contracts/subagent-bar";
import { isToolRunning } from "@/shared/contracts/tool-call-display";
import { composerLiveText } from "@/features/chat/composer/composer-send";
import { hiddenTranscriptMessageCount, visibleTranscriptMessages } from "@/features/chat/session/chat-scroll";
import { createWorkspaceDraftSaver } from "@/features/workspace/workspace-drafts";
import { Button } from "@/shared/ui/button";
import { cn } from "@/shared/ui/utils";
import { modelAttrSummary } from "@/shared/model-picker/model-label";
import { partsFromFlat } from "@/features/chat/transcript/chat-message-parts";
import { parseModelKey } from "@/shared/model-picker/types";
import { clampWorkspaceWidth, displayedWorkspacePanelWidth, workspaceCrowdsSidebar, workspaceWidthAfterReopeningSidebar } from "@/features/workspace/workspace-layout";
import type { ToolPart, ReferenceItem, WorkspaceItem, PersistedQueuedMessage, ToolMsgPart } from "@/shared/contracts/chat-client";
import { pendingFileAttachment } from "@/features/chat/composer/attachment-surfaces";
import { SidebarResizeHandle, WorkspaceResizeHandle } from "@/features/app-shell/shell-resize-handles";
import { deriveMessageTokens } from "@/features/chat/transcript/message-projection";
import { modelDisplayName, contextSelectionLabel } from "@/shared/model-picker/model-display";
import { ModeIcon, RuntimeModeIcon } from "@/features/chat/composer/mode-icons";
import { ChatLoadingSkeleton } from "@/features/chat/transcript/transcript-surfaces";
import { WorkspaceLoadingSkeleton } from "@/features/workspace/workspace-shell-surfaces";
import { useChatQueue } from "@/features/chat/queue/use-chat-queue";
import { useBrowserWorkspaceState } from "@/features/workspace/browser/use-browser-workspace-state";
import { useChatApproval } from "@/features/chat/approvals/use-chat-approval";
import { useBrowserWorkspace } from "@/features/workspace/browser/use-browser-workspace";
import { BrowserWorkspacePanel } from "@/features/workspace/browser/browser-workspace-panel";
import { QueuedPromptList } from "@/features/chat/queue/queued-prompt-list";
import { CalendarWorkspace, AutomationsPanel, NotesVoid, NotesWorkspace, ProjectHome, AccountPanel, AgentHub, ClientOnboarding, SetupWizard } from "@/features/app-shell/shell-route-views";
import { WorkspaceNotesPanel, RemoteFileEditor, ServerMonitor } from "@/features/workspace/tool-panel-lazy";
import { RUNTIME_MODE_OPTIONS } from "@/features/chat/session/chat-preference-contract";
import { MAX_PENDING_FILES } from "@/features/chat/composer/composer-attachment-limit";
import { ComposerPendingAttachments } from "@/features/chat/composer/pending-attachment-strip";
import { ComposerEditorField } from "@/features/chat/composer/composer-editor-field";
import { ComposerVoiceControls } from "@/features/chat/composer/composer-voice-controls";
import { ComposerControlsFooter } from "@/features/chat/composer/composer-controls-footer";
import { SidebarNavigationHeader } from "@/features/app-shell/sidebar-navigation-header";
import { SidebarChatTree } from "@/features/app-shell/sidebar-chat-tree";
import { ShellDocumentConversion } from "@/features/workspace/document-conversion-gate";
import { ShellCommandPalette } from "@/features/app-shell/shell-command-palette";
import { TranscriptFind } from "@/features/chat/transcript/transcript-find";
import { ShellChatHeader } from "@/features/app-shell/shell-chat-header";
import { TranscriptMessageList } from "@/features/chat/transcript/transcript-message-list";
import { ChatComposerDock } from "@/features/chat/composer/chat-composer-dock";
import { WorkspacePanelHeader } from "@/features/workspace/workspace-panel-header";
import { WorkspaceTerminalPane } from "@/features/workspace/workspace-terminal-pane";
import { PlanWorkspacePane } from "@/features/workspace/plan-workspace-pane";
import { CanvasWorkspacePane } from "@/features/workspace/canvas-workspace-pane";
import { ChatLogDialog } from "@/features/chat/session/chat-log-dialog";
import { ShellProviderSetupDialog } from "@/features/settings/providers/shell-provider-setup-dialog";
import { ChatShareDialog } from "@/features/chat/session/chat-share-dialog";
import { ChatForkDialog, useChatForkDialog } from "@/features/chat/transcript/chat-fork-dialog";
import { TranscriptDetailDialogs } from "@/features/chat/transcript/transcript-detail-dialogs";
import { ChatRevertDialogs } from "@/features/chat/run/chat-revert-dialogs";
import { ChatManagementDialogs } from "@/features/chat/session/chat-management-dialogs";
import { ShellSettingsPanel } from "@/features/settings/sections/shell-settings-panel";
import { useShellIdentity } from "@/features/account/use-shell-identity";
import { useChatSessionState } from "@/features/chat/session/use-chat-session-state";
import { useTranscriptState } from "@/features/chat/transcript/use-transcript-state";
import { useChatModelState } from "@/features/chat/composer/use-chat-model-state";
import { useWorkspacePanelState } from "@/features/workspace/use-workspace-panel-state";
import { useShellNavigationState } from "@/features/app-shell/use-shell-navigation-state";
import { useChatRunState } from "@/features/chat/run/use-chat-run-state";
import { useComposerInputState } from "@/features/chat/composer/use-composer-input-state";
import { useComposerAttachmentState } from "@/features/chat/composer/use-composer-attachment-state";
import { useChatManagementState } from "@/features/chat/session/use-chat-management-state";
import { useChatActivityState } from "@/features/chat/session/use-chat-activity-state";
import { createSidebarGestures } from "@/features/app-shell/sidebar-gestures";
import { createTerminalTabActions } from "@/features/workspace/terminal-tab-actions";
import { createNotificationActions } from "@/features/account/notification-actions";
import { createModeActions } from "@/features/chat/session/mode-actions";
import { createChatModelActions } from "@/features/chat/composer/model-selection-actions";
import { createSessionPreferenceActions } from "@/features/settings/sections/chat-session-preference-actions";
import { createTranscriptActions } from "@/features/chat/transcript/transcript-interactions";
import { createShellAccountActions } from "@/features/account/shell-account-actions";
import { createChatIdentityActions } from "@/features/chat/session/chat-identity-actions";
import { createChatGoalActions } from "@/features/chat/composer/chat-goal-actions";
import { createChatManagementActions } from "@/features/chat/session/chat-management-actions";
import { createMessageRevisionActions } from "@/features/chat/run/chat-message-revision";
import { createAttachmentDraftActions } from "@/features/chat/composer/attachment-draft-actions";
import { createRunQuestionActions } from "@/features/chat/run/run-question-actions";
import { createChatQueueActions } from "@/features/chat/queue/chat-queue-actions";
import { createRunControlActions } from "@/features/chat/run/run-control-actions";
import { createShellRouteActions } from "@/features/app-shell/shell-route-actions";
import { createWorkspaceNavigationActions } from "@/features/workspace/workspace-navigation-actions";
import { createComposerVoiceDictionaryActions } from "@/features/chat/composer/composer-voice-dictionary";
import { createChatSubmit } from "@/features/chat/run/chat-submit";
import { createChatRunLifecycle } from "@/features/chat/run/chat-run-streaming";
import { createComposerInputActions } from "@/features/chat/composer/composer-input-actions";
import { createWorkspaceDocumentActions } from "@/features/workspace/workspace-document-actions";
import { usePersistActiveSnapshot, useApplyChatSnapshot, useRefreshActiveChat } from "@/features/chat/session/use-chat-snapshot-lifecycle";
import { useOpenChatDraft, useLoadChat } from "@/features/chat/session/use-chat-switch";
import { useLoadEarlierMessages } from "@/features/chat/transcript/use-transcript-paging";
import { useApplyChatCheckpoint, useAcceptServerSnapshot, useMarkChatUnread, useClearChatUnread } from "@/features/chat/session/use-chat-activity-actions";
import { useMarkChatRunning, useClearChatRunning } from "@/features/chat/run/use-active-run-bookkeeping";
import { useGuardedComposerInput, useSaveNewChatDraft, useResetVoiceComposer, useObserveQueuedVoiceCorrections } from "@/features/chat/composer/use-composer-draft-mutations";
import { useNavigateChat } from "@/features/app-shell/use-chat-history-navigation";
import { useRefreshShellStatus, useLoadAccountMemories } from "@/features/account/use-shell-account-queries";
import { useLoadChatModes, useLoadChatModels } from "@/features/chat/composer/use-chat-model-queries";
import { useApplyWorkspaceSaveResult } from "@/features/workspace/use-workspace-save-result";
import { useInstallShellTelemetry, useShellGreetingClock, useResetOnboardingReplay, useLoadSoundSettings, useSaveSoundSettings, usePollShellStatus, useLoadAuthenticatedResources, useReadMaintenanceStatus, useReadSetupStatus } from "@/features/account/use-shell-account-effects";
import { useResetComposerVoiceInsertion, useClearVoiceCorrections, useDismissOutdatedVoiceToasts, useResetSlashMenu, useDismissSlashOnPointer, useCancelVoiceWhenSwitching, useComposerKeyboardInset, useResetComposerFullscreen, useMeasureComposerDock } from "@/features/chat/composer/use-composer-input-effects";
import { useSyncPendingFilesRef, useReleaseDraftFileUrls, useSwitchAttachmentDraftOwner, useRestoreAttachmentDraft } from "@/features/chat/composer/use-composer-attachment-effects";
import { useRestoreChatUnreadIds, useClearVisibleChatUnread, useChatDocumentVisibility, useSyncActiveSessionRef, usePersistBrowserSession, usePersistComposerSession, useMergeRemoteComposerSession, useReconcileSidebarActivity, useObserveChatRevisionEvents, useRefreshRunningChat, usePollSidebarChats, useCheckVisibleChatFreshness, usePollActiveSidebarRuns, useWarmChatSnapshotCache, usePersistChatSnapshotCache, useFlushChatPageState } from "@/features/chat/session/use-chat-session-effects";
import { useReplyModifier, useAbortOldTranscriptPage, useFocusMessageEdit, useCaptureTranscriptSelection, useObserveTranscriptStart, useResetTranscriptScroll, usePinInitialTranscript, useTrackTranscriptScroll, useFollowTranscriptWhilePinned, useRevealHighlightedMessage, useClearTranscriptQuoteHighlight, useTranscriptFindMatches } from "@/features/chat/transcript/use-transcript-effects";
import { useReadShellPlatform, useReadShellViewport, useCloseDrawerAfterResize, useAutoCollapseSidebar, useMountClosingSidebar, usePersistSidebarWidth, useResolveChatRoute, useHandleLinkedViews, useShellShortcuts, useLoadSidebarProjects } from "@/features/app-shell/use-shell-navigation-effects";
import { useTrackWorkspaceDismissal, useMountClosingWorkspace, useClearWorkspaceDraftOwner, usePersistWorkspaceWidth, useMirrorBrowserViewRefs, useRevealBrowserWhenUsed, useTrackDesktopToolActivity, useSyncOpenBrowserTab, useLoadDeviceHostnames, useApplyWorkspaceUpload } from "@/features/workspace/use-workspace-panel-effects";
import { useEnforceProjectModel, useRememberProviderSelection, useHydrateChatPreferences, usePersistNewDraftInput, useFocusModelMenu, useRefreshSelectedPlanUsage } from "@/features/chat/composer/use-chat-model-effects";
import { useClearOldSubagentView, useReadInterruptedRun, usePollSubagentRuns, useOpenLinkedSubagent } from "@/features/chat/run/use-chat-run-effects";
import { usePersistCurrentQueue, useSaveFollowUpQueue } from "@/features/chat/queue/use-queue-persistence";

export default function AppShell({ defaultCwd }: { defaultCwd: string }) {
  const publicBaseUrl = usePublicBaseUrl();
  const searchParams = useSearchParams();
  const routeChatId = searchParams.get("c");
  const calendarOpen = routeChatId === "calendar";
  const routeView = searchParams.get("view");
  const {
    authed, setAuthed, authedRef, username, setUsername, status, setStatus, workspaceDefaultCwd,
    chatCacheScope, setupStatus, setSetupStatus, maintenanceState, setMaintenanceState,
  } = useShellIdentity({ defaultCwd });

  useInstallShellTelemetry(() => ({

  }), []);
  const {
    activeChatId, setActiveChatId, chatTitle, setChatTitle, incognito, setIncognito,
    activeChatIncognito, setActiveChatIncognito, loadingChatId, setLoadingChatId, agentId, setAgentId,
    paneKey, setPaneKey, activeChatIdRef, chatCacheRef, loadedChatIdsRef, serverSnapshotVersionRef,
    chatRefreshQueueRef, chatRefreshEtagRef, liveModelSnapshotRef, chatLoadRequestRef, chatLoadAbortRef,
    seenChatUpdatedAtRef,
  } = useChatSessionState();
  const {
    messages, setMessages, durableContext, setDurableContext, applyContextUsage, projectedTranscript,
    researchTrackByTool, expandedUserMessages, setExpandedUserMessages, fullyExpandedUserMessages,
    setFullyExpandedUserMessages, replyModifierHeld, setReplyModifierHeld, messageOffset,
    setMessageOffset, hasEarlierMessages, setHasEarlierMessages, loadingEarlierMessages,
    setLoadingEarlierMessages, earlierMessagesError, setEarlierMessagesError, earlierMessagesRequestRef,
    earlierMessagesSentinelRef, earlierMessagesAnchorRef, activeDiff, setActiveDiff, activeRawTool,
    setActiveRawTool, showScrollDown, setShowScrollDown, highlightedMessageId, setHighlightedMessageId,
    findOpen, setFindOpen, findQuery, setFindQuery, findMatchCount, setFindMatchCount, findMatchIndex,
    setFindMatchIndex, findInputRef, bottomRef, messagesScrollRef, quoteHighlightCleanup,
    stickToBottomRef, programmaticScrollRef, programmaticUntilRef, userDetachedFromBottomRef,
    expandFromBottomRef, transcriptWasPinnedRef, userScrollInputRef, userScrollInputTimerRef,
    lastMessageScrollTopRef, enteringChatRef, editTextareaRef,
  } = useTranscriptState();

  useReplyModifier(() => ({
    setReplyModifierHeld,
  }), []);

  useAbortOldTranscriptPage(() => ({
    earlierMessagesRequestRef, setLoadingEarlierMessages, setEarlierMessagesError,
    earlierMessagesAnchorRef,
  }), [activeChatId]);
  const [greeting, setGreeting] = useState("Good afternoon");

  useShellGreetingClock(() => ({
    username, setGreeting,
  }), [username]);
  const {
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
  } = useChatModelState();
  const {
    chatGoal, setChatGoal, chatGoalReferences, setChatGoalReferences, goalCommandEditor,
    setGoalCommandEditor, composerDirtyUntilRef, composerPersistChatRef, inputUpdatedAtRef,
    compressionEnabled, setCompressionEnabled, compressionMode, setCompressionMode,
    compressionToolResults, setCompressionToolResults, compressionChatHistory,
    setCompressionChatHistory, voiceInputEnabled, setVoiceInputEnabled, voiceMaxDurationSeconds,
    setVoiceMaxDurationSeconds, voiceProvider, setVoiceProvider, voiceModelId, setVoiceModelId,
    voiceRealtime, setVoiceRealtime, voiceEndpoint, setVoiceEndpoint, voiceConnectionId,
    setVoiceConnectionId, voiceRecording, setVoiceRecording, voiceState, setVoiceState,
    voiceLiveTranscript, setVoiceLiveTranscript, voiceInsertionRef, queuedVoiceCorrectionsRef,
    queuedVoiceToastsRef, offerVoiceDictionaryCorrectionRef, voiceStopSignal, setVoiceStopSignal,
    voiceCancelSignal, setVoiceCancelSignal, voiceWaveformRef, handleVoiceWaveformLevelChange,
    composerSyncNonce, setComposerSyncNonce, input, setInputState, inputEpochRef, setInput, references,
    referencesRef, setReferences, referenceMenu, setReferenceMenu,
    referenceIndex, setReferenceIndex, slashMenu, setSlashMenu, slashIndex, setSlashIndex,
    slashDismissedRef, slashSearchInputRef, composerFormRef, referenceAutocompleteDismissedRef,
    previousComposerInputRef, inputCommitTimerRef, referenceText, setReferenceText, selectionAction,
    setSelectionAction, composerHeight, setComposerHeight, composerFocused, setComposerFocused,
    composerOverflowing, setComposerOverflowing, composerFullscreen, setComposerFullscreen, composerMotion, setComposerMotion,
    mobileKeyboardInset, setMobileKeyboardInset, mobileKeyboardBaselineRef, textareaRef,
    composerContainerRef, fileInputRef, draftInputRef, draftInputLoadedRef, newChatDraftRef,
  } = useComposerInputState();
  const modelChains = useModelChains(Boolean(authed));
  const chatModelChain = useChatModelChain(Boolean(authed), activeChatId, modelId);
  const {
    workspaces, setWorkspaces, activeWorkspaceId, setActiveWorkspaceId, creatingWorkspace,
    setCreatingWorkspace, workspaceCreatePendingRef, workspaceLinkRequestRef, workspaceOpen,
    setWorkspaceOpen, lastWorkspaceDismissedAtRef, workspaceWasOpenRef, workspaceMounted,
    setWorkspaceMounted, workspaceTab, setWorkspaceTab, workspaceFullscreen, setWorkspaceFullscreen,
    workspaceAutoCollapsedSidebarRef, sidebarRevealPinnedRef, remoteTerminalCwd, setRemoteTerminalCwd,
    remoteFileCwd, setRemoteFileCwd, workspaceOpenFile, setWorkspaceOpenFile, workspaceFileRequest,
    setWorkspaceFileRequest, terminalTabs, setTerminalTabs, activeTerminalTabId, setActiveTerminalTabId,
    workspaceWidth, setWorkspaceWidth, workspaceWidthInput, setWorkspaceWidthInput, documentConversion,
    setDocumentConversion, workspaceListSaveTimerRef,
  } = useWorkspacePanelState({ workspaceDefaultCwd });
  useTrackWorkspaceDismissal(() => ({
    workspaceWasOpenRef, workspaceOpen, lastWorkspaceDismissedAtRef,
  }), [workspaceOpen]);
  useEffect(() => { lastWorkspaceDismissedAtRef.current = null; }, [activeChatId]);
  const {
    notesOpen, setNotesOpen, suppressNotesRouteRef, automationsOpen, setAutomationsOpen,
    automationSourceChat, setAutomationSourceChat, focusedNoteId, setFocusedNoteId, focusedAutomationId,
    setFocusedAutomationId, projectHomeId, setProjectHomeId, draftProjectId, setDraftProjectId,
    sidebarAllProjects, setSidebarAllProjects, draftProjectIdRef, sidebarProjects, setSidebarProjects,
    accountView, setAccountView, linkedSkillId, setLinkedSkillId, settingsTab, setSettingsTab,
    settingsSectionRequest, setSettingsSectionRequest, settingsUpdateAvailable,
    setSettingsUpdateAvailable, mobileNavOpen, setMobileNavOpen, desktopSidebarOpen,
    setDesktopSidebarOpen, desktopSidebarMounted, setDesktopSidebarMounted, isMacPlatform,
    setIsMacPlatform, commandPaletteOpen, setCommandPaletteOpen, sidebarWidth, setSidebarWidth,
    viewportWidth, setViewportWidth, swipeRef,
  } = useShellNavigationState();
  const clearAutomationSourceChat = useCallback(() => setAutomationSourceChat(null), []);
  const [childRunByChatId, setChildRunByChatId] = useState<Record<string, string>>({});
  // Chat membership identifies its context; only explicit navigation selects the sidebar filter.
  const sidebarProjectId = sidebarAllProjects ? null : projectHomeId || draftProjectId;
  const { chats, setChats, projectActivity, loaded: chatsLoaded, loading: chatsLoading, loadingMore: chatsLoadingMore, error: chatsError,
    childCursors, loadChildren, nextCursor: chatsNextCursor, refresh: loadChats, loadMore: loadMoreChats } = useChatList(authed === true, sidebarProjectId, projectHomeId || notesOpen || automationsOpen || calendarOpen ? null : activeChatId, status?.userId);
  const parentChat = useParentChat(chats, activeChatId, authed && !activeChatIncognito ? status?.userId : undefined);
  const modeProjectId = chats.find(chat => chat.id === activeChatId)?.projectId || draftProjectId;
  const messageProjectMembers = useProjectMessageMembers(authed && activeChatId ? chats.find(chat => chat.id === activeChatId)?.projectId : null);
  const modeProject = sidebarProjects.find(project => project.id === modeProjectId);
  const projectModel = projectDefaultModel(modeProject);
  const projectModelSignature = JSON.stringify(projectModel);
  useEnforceProjectModel(() => ({
    projectModel, setModelId, setModelParams,
  }), [projectModelSignature, modelId, JSON.stringify(modelParams)]);
  const projectChatAgents = useProjectChatAgents(sidebarProjects.filter(project => project.mode === "agents").map(project => project.id));
  const removedQueueIdsRef = useRef(new Map<string, Set<string>>());
  const getChatQueueActions = () => createChatQueueActions({
    removedQueueIdsRef, activeChatIdRef, stateRef, queuedSendRef, setQueuedState, activeChatId,
    loadingChatId, queuedState, restoredAttachments, queuedVoiceCorrectionsRef, referenceText,
    references, setQueuedMessages, setComposerFullscreen, setInputGuarded, setComposerSyncNonce,
    setReferenceText, setReferences, clearPendingFiles, setRestoredAttachments, fileInputRef,
    queuedMessages, pendingQuestion, pendingQuestionIdRef, answeringQuestion, runtimeRef, queueDrainRef,
    sendInFlightKeysRef, busy, busyRef, modelId, queueDrainBlockedRef, setSendLockTick, send,
    chatCacheRef, chatCacheScope, handleComposerInputChange, inputCommitTimerRef, setInput,
    setPendingFiles, setReferenceMenu, setSlashMenu, textareaRef, draggedQueueId,
  });
  function removedIdsFor(...args: Parameters<ReturnType<typeof createChatQueueActions>["removedIdsFor"]>) {
    return getChatQueueActions().removedIdsFor(...args);
  }
  const browserState = useBrowserWorkspaceState();
  const {
    browserTabs,
    activeBrowserTabId,
    activeBrowserTabIdRef,
    browserUrlRef,
    browserUrl,
    browserLoadingRef,
    browserLoading,
    browserHasFrameRef,
    browserHasFrame,
    browserUrlUpdatedAtRef,
    setBrowserHasFrame,
    setBrowserLoading,
    setBrowserError,
    browserFrameUpdatedAtRef,
    browserSocketRef,
    browserFramePresenterRef,
    browserNavigationVersionRef,
    setBrowserTabs,
    setActiveBrowserTabId,
    setBrowserViewport,
    setBrowserWidthInput,
    setBrowserHeightInput,
    setBrowserUrl,
    browserInputDirtyRef,
    setBrowserInput,
    browserFileUploading,
    browserScreenshotRef,
    browserViewport,
    setBrowserFileUploading,
    browserError,
    browserInstalling,
    setBrowserInstalling,
    navigateBrowserRef,
    browserWidthInput,
    browserHeightInput,
    openBrowserTabRef,
    browserInput,
    browserViewportRef,
    browserPointerGestureRef,
    browserKeyboardInputRef,
    browserKeyboardOpen,
    setBrowserKeyboardOpen,
    browserDocumentVisible,
    browserEnabled,
    browserRealtime,
    browserFps,
    browserDefaultViewport,
    setBrowserFrameSize,
    browserAgentPointerRef,
    setBrowserHistory,
    setBrowserRealtime,
    setBrowserEnabled,
    setBrowserFps,
    setBrowserDefaultViewport,
    browserFileInputRef,
    browserHistory,
    browserFrameSize,
  } = browserState;


  useRememberProviderSelection(() => ({
    modelId, setLastModelByProvider,
  }), [modelId]);
  const {
    sendInFlightKeysRef, buildPlanInFlightRef, setSendLockTick, lastSendFingerprintRef, activeSubagent,
    setActiveSubagent, cancellingSubagent, setCancellingSubagent, subagentsExpanded,
    setSubagentsExpanded, revertTarget, setRevertTarget, manualCleanupTools, setManualCleanupTools,
    reverting, setReverting, editingMessageId, setEditingMessageId, editValue, setEditValue, busyRef,
    busy, setBusySynced, runningChatIds, setRunningChatIds, attentionChatIds, setAttentionChatIds,
    attentionNotifiedRef, liveStatus, setLiveStatus, pendingQuestion, setPendingQuestion,
    recoveryStatus, setRecoveryStatus, recoveryJobId, setRecoveryJobId, recoveryCanResume,
    setRecoveryCanResume, providerWaitRevision, setProviderWaitRevision, providerWaitingChatId,
    handleProviderWaitingChange, questionAnswers, setQuestionAnswers, questionCustom, setQuestionCustom,
    questionCustomActive, setQuestionCustomActive, answeringQuestion, setAnsweringQuestion,
    questionError, setQuestionError, questionFieldErrors, setQuestionFieldErrors,
    sideQuestionRequest, runtimeRef, notifyAttentionRef, notifiedQuestionRef, pendingQuestionIdRef,
    notifiedPlanRef, recoveryFingerprintRef,
  } = useChatRunState();
  const creatingChatRef = useRef<Promise<string | null> | null>(null);

  useClearOldSubagentView(() => ({
    setActiveSubagent,
  }), [activeChatId]);
  const [remoteHostnames, setRemoteHostnames] = useState<Record<string, string>>({});
  const setInputGuarded = useGuardedComposerInput(() => ({
    voiceInsertionRef, setInput, busyRef, draftInputRef, stateRef, inputUpdatedAtRef,
    composerDirtyUntilRef, activeChatIdRef, composerPersistChatRef,
  }), [setInput]);
  const { kind: referenceSearchKind, query: referenceSearchQuery } = resolveReferenceQuery(referenceMenu?.query ?? "");
  const referenceCategoriesVisible = Boolean(referenceMenu && !referenceSearchKind && !referenceSearchQuery.trim());
  const { results: referenceResults, loading: referenceLoading, indexing: referenceIndexing, notice: referenceNotice, error: referenceError, retry: retryReferenceSearch } = useReferenceSearch<ReferenceItem>({
    enabled: Boolean(referenceMenu && !referenceCategoriesVisible),
    chatId: activeChatId, projectId: draftProjectId, kind: referenceSearchKind, query: referenceSearchQuery,
    workspaceDirectory: referenceSearchKind === "file" && workspaceOpen && workspaceTab === "files" ? remoteFileCwd : undefined,
    workspaceFile: referenceSearchKind === "file" && workspaceOpen && workspaceTab === "files" ? workspaceOpenFile : undefined,
  });
  const {
    queuedState,
    queuedMessages,
    setQueuedState,
    queueDrainBlockedRef,
    queuedSendRef,
    setQueuedMessages,
    draggedQueueId,
    setDragOverQueueId,
    setDraggedQueueId,
    dragOverQueueId,
  } = useChatQueue({ activeChatId });
  const {
    pendingFiles, setVisiblePendingFiles, pendingByChatRef, privateAttachmentDraftKeys, draftOwnerId,
    attachmentDraftOwnerRef, boundAttachmentOwnerRef, attachmentSendBlocked, restoredAttachmentsRef,
    setRestoredAttachmentsByChat, restoredAttachments, activeAttachment, setActiveAttachment,
    pendingFilesRef,
  } = useComposerAttachmentState({ authed, status, activeChatId });

  useMountClosingWorkspace(() => ({
    workspaceOpen, setWorkspaceMounted,
  }), [workspaceOpen]);

  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [onboardingReplayOwner, setOnboardingReplayOwner] = useState<string | null>(null);
  const authenticatedOwner = authed ? status?.userId : undefined;
  const voiceDictionaryOwnerRef = useRef(authenticatedOwner);
  voiceDictionaryOwnerRef.current = authenticatedOwner;
  useResetComposerVoiceInsertion(() => ({
    voiceInsertionRef,
  }), [activeChatId, authenticatedOwner, incognito, draftProjectId]);
  useClearVoiceCorrections(() => ({
    queuedVoiceCorrectionsRef,
  }), [authenticatedOwner]);
  useDismissOutdatedVoiceToasts(() => ({
    queuedVoiceToastsRef, incognito, authenticatedOwner, activeChatId,
  }), [activeChatId, authenticatedOwner, incognito]);
  useResetOnboardingReplay(() => ({
    setOnboardingReplayOwner, authenticatedOwner,
  }), [authenticatedOwner]);
  useEffect(() => setAccountView(null), [routeChatId, routeView]);
  const { profile: accountProfile, setProfile: setAccountProfile, error: accountProfileError, retry: retryAccountProfile } = useAccountProfile(Boolean(authed));
  const {unreadCount: unreadNotifications,refresh:refreshNotificationInbox}=useNotificationInbox(Boolean(authed));
  const settingsOpen = accountView === "settings";
  const isMobileSettings = useIsMobile();
  const setSettingsOpen = useCallback((open: boolean) => {
    setAccountView(current => open ? "settings" : current === "settings" ? null : current);
  }, []);
  const replayOnboarding = authenticatedOwner ? () => {
    setOnboardingReplayOwner(authenticatedOwner);
    setSettingsOpen(false);
  } : undefined;
  const getShellRouteActions = () => createShellRouteActions({
    setLinkedSkillId, setAccountView, setMobileNavOpen, setWorkspaceOpen, loadMemories, refreshStatus,
    setHighlightedMessageId, loadChat, persistActiveSnapshot, setNotesOpen, setAutomationsOpen,
    navigateChat, setSidebarAllProjects, setWorkspaceFullscreen, setActiveChatId, activeChatIdRef,
    projectHomeId, setPaneKey, setProjectHomeId, draftProjectIdRef, setDraftProjectId,
    setDesktopSidebarOpen,
  });
  function openAccountPage(...args: Parameters<ReturnType<typeof createShellRouteActions>["openAccountPage"]>) {
    return getShellRouteActions().openAccountPage(...args);
  }
  const {
    chatLogsOpen, setChatLogsOpen, chatLogs, setChatLogs, chatLogsChatId, setChatLogsChatId,
    chatLogsLoading, setChatLogsLoading, chatLogsCategory, setChatLogsCategory, renameOpen,
    setRenameOpen, renameValue, setRenameValue, renameChatId, setRenameChatId, renameAgentTitleLocked,
    setRenameAgentTitleLocked, deleteTarget, setDeleteTarget, deletingChat, setDeletingChat, shareOpen,
    setShareOpen, shareData, setShareData, shareDraft, setShareDraft, excludedDraftNotes,
    setExcludedDraftNotes, shareBusy, setShareBusy, shareError, setShareError, sharePanelTab,
    setSharePanelTab,
  } = useChatManagementState();

  useReadShellPlatform(() => ({
    setIsMacPlatform,
  }), []);
  const {
    notificationsReady, setNotificationsReady, soundCuesEnabled, setSoundCuesEnabled, finishSound,
    setFinishSound, unreadChatIds, setUnreadChatIds, documentVisible, setDocumentVisible,
    latestActivityRef, renderedActivityRef, acknowledgedActivityRef, chatSyncConnectedRef,
    chatSyncRefreshTimerRef, pendingChatSyncRef,
  } = useChatActivityState();
  useReadShellViewport(() => ({
    setViewportWidth,
  }), []);

  useCloseDrawerAfterResize(() => ({
    viewportWidth, mobileNavOpen, setMobileNavOpen,
  }), [mobileNavOpen, viewportWidth]);

  const layoutSidebarWidth =
    viewportWidth >= 768 && desktopSidebarOpen ? sidebarWidth : 0;
  const displayedWorkspaceWidth = displayedWorkspacePanelWidth({
    workspaceOpen,
    workspaceFullscreen,
    workspaceWidth,
    viewportWidth,
    sidebarWidth: layoutSidebarWidth,
  });

  const applyWorkspaceWidth = useCallback((width: number, options?: { unpinSidebar?: boolean }) => {
    const next = clampWorkspaceWidth(width);
    setWorkspaceWidth(next);
    setWorkspaceWidthInput(String(next));
    if (options?.unpinSidebar) sidebarRevealPinnedRef.current = false;
  }, []);

  const revealDesktopSidebar = useCallback(() => {
    if (typeof window !== "undefined" && workspaceOpen && !workspaceFullscreen) {
      applyWorkspaceWidth(workspaceWidthAfterReopeningSidebar(
        window.innerWidth,
        sidebarWidth,
        workspaceWidth,
      ));
    }
    sidebarRevealPinnedRef.current = true;
    workspaceAutoCollapsedSidebarRef.current = false;
    setDesktopSidebarOpen(true);
  }, [applyWorkspaceWidth, sidebarWidth, workspaceFullscreen, workspaceOpen, workspaceWidth]);

  const toggleDesktopSidebar = useCallback(() => {
    if (desktopSidebarOpen) {
      sidebarRevealPinnedRef.current = false;
      workspaceAutoCollapsedSidebarRef.current = false;
      setDesktopSidebarOpen(false);
      return;
    }
    revealDesktopSidebar();
  }, [desktopSidebarOpen, revealDesktopSidebar]);

  useAutoCollapseSidebar(() => ({
    workspaceOpen, workspaceFullscreen, sidebarWidth, workspaceWidth, desktopSidebarOpen,
    sidebarRevealPinnedRef, workspaceAutoCollapsedSidebarRef, setDesktopSidebarOpen,
  }), [desktopSidebarOpen, sidebarWidth, workspaceFullscreen, workspaceOpen, workspaceWidth]);

  useMountClosingSidebar(() => ({
    desktopSidebarOpen, setDesktopSidebarMounted,
  }), [desktopSidebarOpen]);
  const selectModeRef = useRef<(modeId: string) => Promise<void>>(async () => {});
  const applyServerQueuedMessagesRef = useRef<(chatId: string, messages: PersistedQueuedMessage[], removedIds?: string[]) => void>(() => {});
  const queueDrainRef = useRef(false);
  const saveNewChatDraft = useSaveNewChatDraft(() => ({
    authedRef, newChatDraftRef,
  }), []);
  if (!chatModelSettingsRef.current) chatModelSettingsRef.current = createChatModelSettingsQueue(async (chatId, selection, signal) => {
    if (selection.modelChainId !== undefined) {
      const response = await fetch(`/api/chats/${chatId}/model-chain`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chainId: selection.modelChainId, modelId: selection.modelId, modelParams: selection.modelParams }), signal });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || "Could not select model chain.");
      notifyModelChainsChanged();
      return data.selection;
    }
    const response = await fetch(`/api/chats/${chatId}`, {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(selection), signal,
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Could not save chat model settings.");
    return { modelId: data.chat?.modelId, modelParams: data.chat?.modelParams };
  });
  const applyWorkspaceSaveResult = useApplyWorkspaceSaveResult(() => ({
    workspaceDraftSaver, chatCacheRef, activeChatIdRef, setWorkspaces,
  }), []);
  const [workspaceDraftSaver] = useState(() => createWorkspaceDraftSaver<WorkspaceItem>({
    schedule: callback => window.setTimeout(callback, 500),
    cancel: timer => window.clearTimeout(timer),
    async save(chatId, base, patch, signal) {
      const response = await fetch("/api/workspaces", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        signal,
        body: JSON.stringify({
          chatId, id: base.id, version: base.version || 1, title: patch.name, content: patch.content,
        }),
      });
      const body = await response.json().catch(() => ({})) as { workspace?: WorkspaceItem; error?: string };
      if (body.workspace && (response.ok || response.status === 409)) {
        return { workspace: body.workspace, conflict: response.status === 409 };
      }
      throw new Error(body.error || "Could not save workspace.");
    },
    onWorkspace: applyWorkspaceSaveResult,
    onConflict: () => toast.error("Workspace changed elsewhere. Your draft is still here. Edit the conflicting field again to save."),
    onError: (_chatId, error) => toast.error(error instanceof Error ? error.message : "Could not save workspace."),
  }));
  useClearWorkspaceDraftOwner(() => ({
    workspaceDraftSaver,
  }), [authed, status?.userId, workspaceDraftSaver]);
  const [workspaceSpellcheck,setWorkspaceSpellcheck]=useNotesSpellcheck(status?.userId);
  const getWorkspaceNavigationActions = () => createWorkspaceNavigationActions({
    activeChatId, setDocumentConversion, workspaceTab, setWorkspaceFullscreen, setWorkspaceOpen,
    workspaces, activeWorkspaceId, setActiveWorkspaceId, setWorkspaceTab, setWorkspaceMounted,
    createWorkspace, workspaceOpen, isAgentChat, browserEnabled,
  });
  function chooseWorkspaceConversion(...args: Parameters<ReturnType<typeof createWorkspaceNavigationActions>["chooseWorkspaceConversion"]>) {
    return getWorkspaceNavigationActions().chooseWorkspaceConversion(...args);
  }
  const {
    setPendingApproval,
    pendingApproval,
    resolvingApprovalsRef,
    setResolvingApprovals,
    resolvingApprovals,
    submitApprovalDecision,
  } = useChatApproval({ activeChatId, activeChatIdRef, chatCacheRef, refreshActiveChatFromServer: chatId => refreshActiveChatFromServer(chatId), loadChats });

  const stateRef = useRef<ChatSessionSnapshotState>({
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
  });

  const applyChatMessageCheckpoint = useApplyChatCheckpoint(() => ({
    runtimeRef, setMessages,
  }), []);

  const markChatRunning = useMarkChatRunning(() => ({
    runtimeRef, setRunningChatIds,
  }), []);

  const clearChatRunning = useClearChatRunning(() => ({
    runtimeRef, setRunningChatIds,
  }), []);

  const acceptServerSnapshot = useAcceptServerSnapshot(() => ({
    serverSnapshotVersionRef,
  }), []);

  useSyncPendingFilesRef(() => ({
    pendingFilesRef, pendingFiles,
  }), [pendingFiles]);

  useResetSlashMenu(() => ({
    setSlashMenu, slashDismissedRef,
  }), [activeChatId, draftProjectId, routeChatId]);

  useDismissSlashOnPointer(() => ({
    slashMenu, composerFormRef, slashDismissedRef, setSlashMenu,
  }), [slashMenu]);

  usePersistSidebarWidth(() => ({
    sidebarWidth,
  }), [sidebarWidth]);

  usePersistWorkspaceWidth(() => ({
    workspaceWidth, setWorkspaceWidthInput,
  }), [workspaceWidth]);

  useLoadSoundSettings(() => ({
    setSoundCuesEnabled, setFinishSound, setNotificationsReady,
  }), []);

  useRestoreChatUnreadIds(() => ({
    setUnreadChatIds,
  }), []);

  const markUnread = useMarkChatUnread(() => ({
    setUnreadChatIds,
  }), []);

  const clearUnread = useClearChatUnread(() => ({
    renderedActivityRef, activeChatIdRef, acknowledgedActivityRef, setUnreadChatIds, latestActivityRef,
    setChats,
  }), [setChats]);

  // A snapshot is acknowledged only after its messages have rendered in a visible chat.
  useClearVisibleChatUnread(() => ({
    activeChatId, clearUnread,
  }), [activeChatId, messages, clearUnread]);

  useChatDocumentVisibility(() => ({
    setDocumentVisible, activeChatIdRef, clearUnread,
  }), [activeChatId, clearUnread]);

  useSaveSoundSettings(() => ({
    notificationsReady, soundCuesEnabled,
  }), [soundCuesEnabled, notificationsReady]);

  useReleaseDraftFileUrls(() => ({
    pendingByChatRef,
  }), []);

  useMirrorBrowserViewRefs(() => ({
    activeBrowserTabIdRef, activeBrowserTabId, browserUrlRef, browserUrl, browserLoadingRef,
    browserLoading, browserHasFrameRef, browserHasFrame,
  }), [activeBrowserTabId, activeChatId, browserHasFrame, browserLoading, browserUrl]);

  useFocusMessageEdit(() => ({
    editingMessageId, editTextareaRef,
  }), [editingMessageId]);

  useCaptureTranscriptSelection(() => ({
    messagesScrollRef, swipeRef, setSelectionAction,
  }), []);

  useSyncActiveSessionRef(() => ({
    stateRef, activeChatId, incognito, queuedState, loadingChatId, messages, chatTitle, agentId,
    modelId, defaultModelId, defaultModelParams, modelParams, modeId, queuedMessages, workspaces,
    browserTabs, activeBrowserTabId, remoteTerminalCwd, remoteFileCwd, terminalTabs,
    activeTerminalTabId, workspaceTab, activeWorkspaceId, workspaceOpen, workspaceWidth, messageOffset,
    hasEarlierMessages, input,
  }), [
    activeChatId,
    incognito,
    queuedState.chatId,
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
  ]);

  usePersistBrowserSession(() => ({
    activeChatId, activeChatIncognito, browserTabs, activeBrowserTabId,
  }), [activeChatId, activeChatIncognito, activeBrowserTabId, browserTabs]);

  usePersistComposerSession(() => ({
    activeChatId, activeChatIncognito, composerPersistChatRef, browserUrlUpdatedAtRef, activeChatIdRef,
    stateRef, referencesRef, inputUpdatedAtRef, browserUrl, pendingQuestion, questionCustom,
    questionAnswers, questionCustomActive, remoteTerminalCwd, remoteFileCwd, terminalTabs,
    activeTerminalTabId, workspaceTab, activeWorkspaceId, workspaceOpen, workspaceWidth,
  }), [
    activeChatId,
    activeChatIncognito,
    remoteTerminalCwd,
    remoteFileCwd,
    terminalTabs,
    activeTerminalTabId,
    workspaceTab,
    activeWorkspaceId,
    workspaceOpen,
    workspaceWidth,
    input,
    references,
    browserUrl,
    questionCustom,
    questionAnswers,
    questionCustomActive,
    pendingQuestion?.questionId,
  ]);

  useMergeRemoteComposerSession(() => ({
    activeChatId, activeChatIncognito, activeChatIdRef, stateRef, runtimeRef, pendingQuestionIdRef,
    recoveryFingerprintRef,
  }), [activeChatId, activeChatIncognito]);

  useReadInterruptedRun(() => ({
    activeChatId, activeChatIncognito, setRecoveryStatus, setRecoveryJobId, setRecoveryCanResume,
  }), [activeChatId, activeChatIncognito, busy]);

  const persistActiveSnapshot = usePersistActiveSnapshot(() => ({
    activeChatIdRef, activeChatIncognito, stateRef, referencesRef, chatCacheRef, removedIdsFor,
    inputUpdatedAtRef, composerPersistChatRef,
  }), [activeChatIncognito]);

  const navigateChat = useNavigateChat(() => ({

  }), []);

  const resetVoiceComposer = useResetVoiceComposer(() => ({
    setVoiceRecording, setVoiceState, setVoiceLiveTranscript, voiceWaveformRef, setVoiceCancelSignal,
  }), []);

  useCancelVoiceWhenSwitching(() => ({
    voiceRecording, voiceState, resetVoiceComposer,
  }), [activeChatId, automationsOpen, notesOpen, calendarOpen]);

  const liveMessageMotion = useLiveMessageMotion(activeChatId, messages, Boolean(loadingChatId));
  const isDraft = !activeChatId;
  const isEmpty = messages.length === 0;
  const activeChatIsRunning = Boolean(
    activeChatId &&
      (runningChatIds.includes(activeChatId) ||
        chats.some(
          (chat) =>
            chat.id === activeChatId &&
            (chat.runStatus === "running" || chat.runStatus === "waiting_input" || chat.runStatus === "waiting_for_user"),
        )),
  );
  const hasCurrentAttention =
    Boolean(activeChatId) &&
    (Boolean(pendingQuestion) || attentionChatIds.includes(activeChatId ?? ""));
  const activeWorkspace =
    (workspaceTab === "plan" || workspaceTab === "canvas"
      ? workspaces.find((item) => item.id === activeWorkspaceId && item.type === workspaceTab) ??
        workspaces.find((item) => item.type === workspaceTab)
      : workspaces.find((item) => item.id === activeWorkspaceId)) ?? null;
  const toolOutputs = useMemo(() => messages.flatMap((message) =>
    (message.parts ?? partsFromFlat(message))
      .filter((part): part is ToolMsgPart => part.type === "tool")
      .filter((part) => part.kind === "shell" || part.kind === "read" || part.kind === "edit"),
  ), [messages]);
  const latestAssistantMessage = useMemo(() => [...messages].reverse().find((message) => message.role === "assistant"), [messages]);
  const composerEditedMessage = useMemo(() => {
    const id = activeEditedFilesMessageId(messages, { running: activeChatIsRunning, loading: Boolean(loadingChatId) });
    return id ? messages.find(message => message.id === id) : undefined;
  }, [messages, activeChatIsRunning, loadingChatId]);
  const composerEditedFiles = useMemo(() => composerEditedMessage ? editedFilesForMessage(composerEditedMessage) : [], [composerEditedMessage]);
  const subagentOutputs = useMemo(() => dedupeChatBarSubagents(
    messages.flatMap((message) =>
      (message.parts ?? partsFromFlat(message))
        .filter((part): part is ToolMsgPart => part.type === "tool")
        .filter((part) => isChatBarSubagent(part))
        .map((part) => ({
          ...part,
          sourceMessageCreatedAt: message.createdAt,
          sourceMessageIsLatestAssistant: message.id === latestAssistantMessage?.id,
        })),
    ),
  ), [messages, latestAssistantMessage?.id]);
  const isStaleHistoricalSubagent = (tool: Pick<ToolPart, "sourceMessageCreatedAt" | "sourceMessageIsLatestAssistant">) => {
    const createdAt = Date.parse(tool.sourceMessageCreatedAt || "");
    return !tool.sourceMessageIsLatestAssistant && Number.isFinite(createdAt) && Date.now() - createdAt > 15 * 60_000;
  };
  const isLiveTool = (tool: Pick<ToolPart, "status" | "result" | "sourceMessageCreatedAt" | "sourceMessageIsLatestAssistant">) =>
    isToolRunning(tool.status) && tool.result === undefined && !isStaleHistoricalSubagent(tool);
  const runningSubagents = subagentOutputs.filter((tool) =>
    isBarSubagentLive(tool, childRunByChatId[tool.subagent?.chatId || ""], isToolRunning),
  );
  const latestAssistantPreparingTool = useMemo(() => latestPreparingTool(
    (latestAssistantMessage?.parts ?? (latestAssistantMessage ? partsFromFlat(latestAssistantMessage) : []))
      .filter((part): part is ToolMsgPart => part.type === "tool"),
  ), [latestAssistantMessage]);
  // The parent agent can sit in a blocking wait for its sub-chats; say so
  // instead of showing an anonymous running tool that looks stuck.
  const latestAssistantSubagentWait = useMemo(() => subagentWaitActivity(
    (latestAssistantMessage?.parts ?? (latestAssistantMessage ? partsFromFlat(latestAssistantMessage) : []))
      .filter((part): part is ToolMsgPart => part.type === "tool"),
    subagentOutputs,
    isToolRunning,
  ), [latestAssistantMessage, subagentOutputs]);
  const latestAssistantHasRunningTool = Boolean(
    latestAssistantMessage &&
      (latestAssistantMessage.parts ?? partsFromFlat(latestAssistantMessage))
        .some((part) => part.type === "tool" && isLiveTool(part)),
  );
  const chatBarSubagents = subagentOutputs.filter((tool) => {
    if (!isSidebarSubagentTrace(tool)) return false;
    if (isBarSubagentLive(tool, undefined, isToolRunning)) return true;
    const status = String(tool.status || "").toLowerCase();
    return status === "completed" || status === "complete" || status === "success" || status === "failed" || status === "error" || status === "cancelled";
  });
  const selectedSubagent = activeSubagent
    ? subagentOutputs.find((tool) => tool.id === activeSubagent.id ||
        (activeSubagent.subagent?.chatId && tool.subagent?.chatId === activeSubagent.subagent.chatId)) ?? activeSubagent
    : null;
  const childChatIds = [...new Set(subagentOutputs.map((tool) => tool.subagent?.chatId).filter((id): id is string => Boolean(id)))].join(",");

  usePollSubagentRuns(() => ({
    childChatIds, setChildRunByChatId,
  }), [childChatIds]);

  const getSidebarGestures = () => createSidebarGestures({
    swipeRef, mobileNavOpen, setMobileNavOpen, workspaceOpen, setWorkspaceOpen, setActiveWorkspaceId,
    workspaces,
  });
  function handleTouchStart(...args: Parameters<ReturnType<typeof createSidebarGestures>["handleTouchStart"]>) {
    return getSidebarGestures().handleTouchStart(...args);
  }

  function handleTouchMove(...args: Parameters<ReturnType<typeof createSidebarGestures>["handleTouchMove"]>) {
    return getSidebarGestures().handleTouchMove(...args);
  }

  function handleTouchEnd(...args: Parameters<ReturnType<typeof createSidebarGestures>["handleTouchEnd"]>) {
    return getSidebarGestures().handleTouchEnd(...args);
  }

  useOpenLinkedSubagent(() => ({
    subagentOutputs, setMobileNavOpen, setActiveSubagent,
  }), [subagentOutputs]);
  const browserCommands = useBrowserWorkspace({ browserState, loadingChatId, activeChatId, activeChatIdRef, workspaceOpen, workspaceMounted, workspaceTab, accountView, calendarOpen, notesOpen, automationsOpen, projectHomeId, workspaceFullscreen, workspaceWidth });
  const {
    navigateBrowser,
    uploadFilesToBrowser,
    beginBrowserLoading,
    clearBrowserFrame,
    sendBrowserStreamAction,
    performBrowserAction,
    closeBrowserTab,
    openBrowserTab,
    toggleBrowserKeyboard,
    typeBrowserText,
    pressBrowserKey,
    openBrowserUrlInNewTab,
    resizeBrowser,
    beginBrowserPointer,
    moveBrowserPointer,
    endBrowserPointer,
    browserNeedsInstall,
    installBrowser,
  } = browserCommands;


  // Agent activity can claim an empty pane, but must preserve another open tab.
  const activeBrowserAgentRun = Boolean(
    activeChatId &&
      !chats.some((chat) =>
        chat.id === activeChatId &&
        ["paused", "waiting_input", "waiting_for_user", "completed", "cancelled", "failed", "interrupted", "error"].includes(chat.runStatus || ""),
      ) &&
      (busy || runningChatIds.includes(activeChatId) || chats.some((chat) => chat.id === activeChatId && chat.runStatus === "running")),
  );

  const browserAutoRevealStateRef = useRef({workspaceOpen,workspaceTab,hasWorkspaceDocument:false,activeRun:activeBrowserAgentRun,blocked:false});
  browserAutoRevealStateRef.current = {
    workspaceOpen,workspaceTab,hasWorkspaceDocument:Boolean(activeWorkspace && activeWorkspace.type === workspaceTab),activeRun:activeBrowserAgentRun,
    blocked:Boolean(accountView || calendarOpen || notesOpen || automationsOpen || projectHomeId || loadingChatId || workspaceFullscreen),
  };
  useRevealBrowserWhenUsed(() => ({
    browserEnabled, activeChatId, browserAgentPointerRef, browserAutoRevealStateRef,
    lastWorkspaceDismissedAtRef, activeChatIdRef, setWorkspaceMounted, setWorkspaceTab,
    setWorkspaceOpen, activeBrowserTabIdRef, setActiveBrowserTabId, setBrowserHistory,
  }), [activeBrowserAgentRun, activeChatId, browserEnabled]);

  const [desktopAgentClientId, setDesktopAgentClientId] = useState<string | null>(null);
  const [desktopAgentActive, setDesktopAgentActive] = useState(false);
  const [desktopActivityTimestamp, setDesktopActivityTimestamp] = useState(0);
  useTrackDesktopToolActivity(() => ({
    setDesktopAgentClientId, setDesktopAgentActive, activeChatId, loadingChatId,
    setDesktopActivityTimestamp, setWorkspaceTab, setWorkspaceMounted, setWorkspaceOpen,
  }), [activeChatId, loadingChatId]);

  // Load persisted navigation history when the browser workspace tab opens.
  useSyncOpenBrowserTab(() => ({
    workspaceTab, browserEnabled, activeChatId, setBrowserHistory,
  }), [workspaceTab, activeChatId, browserEnabled]);


  const getTerminalTabActions = () => createTerminalTabActions({
    setActiveTerminalTabId, setRemoteTerminalCwd, terminalTabs, remoteTerminalCwd, workspaceDefaultCwd,
    setTerminalTabs, activeTerminalTabId,
  });
  function selectTerminalTab(...args: Parameters<ReturnType<typeof createTerminalTabActions>["selectTerminalTab"]>) {
    return getTerminalTabActions().selectTerminalTab(...args);
  }

  function openTerminalTab(...args: Parameters<ReturnType<typeof createTerminalTabActions>["openTerminalTab"]>) {
    return getTerminalTabActions().openTerminalTab(...args);
  }

  function closeTerminalTab(...args: Parameters<ReturnType<typeof createTerminalTabActions>["closeTerminalTab"]>) {
    return getTerminalTabActions().closeTerminalTab(...args);
  }

  const { sleepMode, sleepModeSaving, setSleepMode } = useAccountNotifications(authenticatedOwner, (record, prefs) => {
    const open = () => {
      window.focus();
      if (record.chatId) void loadChat(record.chatId);
    };
    if (prefs.toastEnabled) {
      const action = record.chatId ? { label: "Open chat", onClick: open } : undefined;
      if (record.title === "Run failed") {
        notifyClientError(record.body, { title: record.title, key: record.chatId ? `run-error:${record.chatId}` : record.id, occurredAt: Date.parse(record.createdAt), action });
      } else {
        toast.info(record.title, { id: record.id, description: record.body, action });
      }
    }
  });

  const sleepModeRef = useRef(sleepMode);
  sleepModeRef.current = sleepMode;

  const getNotificationActions = () => createNotificationActions({
    soundCuesEnabled, finishSound, setAttentionChatIds, attentionNotifiedRef,
  });
  function playFinishSound(...args: Parameters<ReturnType<typeof createNotificationActions>["playFinishSound"]>) {
    return getNotificationActions().playFinishSound(...args);
  }

  function notifyAttention(...args: Parameters<ReturnType<typeof createNotificationActions>["notifyAttention"]>) {
    return getNotificationActions().notifyAttention(...args);
  }
  notifyAttentionRef.current = notifyAttention;

  const refreshStatus = useRefreshShellStatus(() => ({
    setStatus, authedRef, setAuthed, setUsername, setSetupStatus,
  }), []);

  useReconcileSidebarActivity(() => ({
    chats, latestActivityRef, acknowledgedActivityRef, setUnreadChatIds, setAttentionChatIds,
    notifyAttentionRef,
  }), [chats]);

  const loadMemories = useLoadAccountMemories(() => ({
    setMemories,
  }), []);

  const loadModes = useLoadChatModes(() => ({
    setModes, activeChatIdRef, setModeId,
  }), []);

  const getModeActions = () => createModeActions({
    modes, setModeId, activeChatId, chatCacheRef, setRuntimeMode, chatTitle, modelId, loadChats,
  });
  function selectMode(...args: Parameters<ReturnType<typeof createModeActions>["selectMode"]>) {
    return getModeActions().selectMode(...args);
  }
  selectModeRef.current = selectMode;

  function selectRuntimeMode(...args: Parameters<ReturnType<typeof createModeActions>["selectRuntimeMode"]>) {
    return getModeActions().selectRuntimeMode(...args);
  }

  const loadModels = useLoadChatModels(() => ({
    setModels, setConfiguredModelProviders, setModelsLoaded, setDefaultModelId, activeChatIdRef,
    setModelId, setDefaultModelParams, setModelParams,
  }), []);

  useHydrateChatPreferences(() => ({
    authed, models, setModelParamsByModel, setLastModelByProvider, setSubagentModelEnabled,
    setSubagentModelId, setSubagentModelParams, setFavoriteModelKeys, setBrowserRealtime,
    setBrowserEnabled, setCompressionEnabled, setCompressionMode, setCompressionToolResults,
    setCompressionChatHistory, setBrowserFps, setVoiceInputEnabled, setVoiceMaxDurationSeconds,
    setVoiceProvider, setVoiceModelId, setVoiceRealtime, setVoiceEndpoint, setVoiceConnectionId,
    setBrowserDefaultViewport, draftInputLoadedRef, newChatDraftRef, activeChatIdRef, stateRef,
    draftInputRef, setInput, setReferences,
  }), [authed, models, setInput, setReferences]);

  usePersistNewDraftInput(() => ({
    authed, activeChatId, incognito, draftInputLoadedRef, saveNewChatDraft, input, references,
  }), [activeChatId, authed, incognito, input, references, saveNewChatDraft]);

  const getChatModelActions = () => createChatModelActions({
    chatCacheRef, chatCacheScope, activeChatIdRef, stateRef, setModelId, setModelParams,
    chatModelSettingsRef, setAgentId, refreshActiveChatFromServer, projectModel, chatModelChain,
    loadingChatId, modelId, modelParamsByModel, favoriteModelKeys, setFavoriteModelKeys,
    subagentModelId, models, setSubagentModelEnabled, setSubagentModelId, setSubagentModelParams,
    setModelParamsByModel, lastModelByProvider, setLastModelByProvider, setDefaultModelId,
    setDefaultModelParams, defaultModelId, chainSelectionBusyRef, setChainSelectionBusy, ensureChatId,
    chatLoadRequestRef, modelSelectionRequestRef, modelParams,
  });
  function applyChatModelSelection(...args: Parameters<ReturnType<typeof createChatModelActions>["applyChatModelSelection"]>) {
    return getChatModelActions().applyChatModelSelection(...args);
  }

  function saveChatModelSelection(...args: Parameters<ReturnType<typeof createChatModelActions>["saveChatModelSelection"]>) {
    return getChatModelActions().saveChatModelSelection(...args);
  }

  function applyModelParams(...args: Parameters<ReturnType<typeof createChatModelActions>["applyModelParams"]>) {
    return getChatModelActions().applyModelParams(...args);
  }

  function toggleFavoriteModel(...args: Parameters<ReturnType<typeof createChatModelActions>["toggleFavoriteModel"]>) {
    return getChatModelActions().toggleFavoriteModel(...args);
  }

  function updateSubagentModelEnabled(...args: Parameters<ReturnType<typeof createChatModelActions>["updateSubagentModelEnabled"]>) {
    return getChatModelActions().updateSubagentModelEnabled(...args);
  }

  function updateSubagentModelId(...args: Parameters<ReturnType<typeof createChatModelActions>["updateSubagentModelId"]>) {
    return getChatModelActions().updateSubagentModelId(...args);
  }

  const getSessionPreferenceActions = () => createSessionPreferenceActions({
    setBrowserEnabled, workspaceTab, setWorkspaceTab, setBrowserRealtime, setBrowserFps,
    setBrowserDefaultViewport, setCompressionEnabled, setCompressionMode, setCompressionToolResults,
    setCompressionChatHistory, setVoiceInputEnabled, setVoiceMaxDurationSeconds, setVoiceProvider,
    setVoiceModelId, setVoiceRealtime, setVoiceEndpoint, setVoiceConnectionId, voiceInputEnabled,
    voiceMaxDurationSeconds, voiceProvider, voiceModelId, voiceRealtime, voiceEndpoint,
    voiceConnectionId,
  });
  function updateBrowserSettings(...args: Parameters<ReturnType<typeof createSessionPreferenceActions>["updateBrowserSettings"]>) {
    return getSessionPreferenceActions().updateBrowserSettings(...args);
  }

  function updateCompressionSettings(...args: Parameters<ReturnType<typeof createSessionPreferenceActions>["updateCompressionSettings"]>) {
    return getSessionPreferenceActions().updateCompressionSettings(...args);
  }

  function updateVoiceInputSettings(...args: Parameters<ReturnType<typeof createSessionPreferenceActions>["updateVoiceInputSettings"]>) {
    return getSessionPreferenceActions().updateVoiceInputSettings(...args);
  }

  function saveVoiceApiKey(...args: Parameters<ReturnType<typeof createSessionPreferenceActions>["saveVoiceApiKey"]>) {
    return getSessionPreferenceActions().saveVoiceApiKey(...args);
  }

  const observeQueuedVoiceCorrections = useObserveQueuedVoiceCorrections(() => ({
    voiceDictionaryOwnerRef, activeChatIdRef, queuedVoiceCorrectionsRef, removedQueueIdsRef,
    offerVoiceDictionaryCorrectionRef,
  }), []);

  const applySnapshot = useApplyChatSnapshot(() => ({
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
  }), [acceptServerSnapshot, clearUnread, observeQueuedVoiceCorrections, setBusySynced, setInput, setReferences, workspaceDefaultCwd]);

  const openDraft = useOpenChatDraft(() => ({
    voiceInsertionRef, setAccountView, suppressNotesRouteRef, setNotesOpen, setFocusedNoteId,
    setAutomationsOpen, setProjectHomeId, setDraftProjectId, draftProjectIdRef, activeChatIdRef,
    persistActiveSnapshot, composerPersistChatRef, composerDirtyUntilRef, inputUpdatedAtRef,
    setBusySynced, runtimeRef, setAttentionChatIds, navigateChat, chatLoadAbortRef, chatLoadRequestRef,
    setLoadingChatId, pendingQuestionIdRef, setPendingQuestion, setQuestionAnswers, setQuestionCustom,
    setQuestionCustomActive, setActiveChatId, activeChatIncognito, setActiveChatIncognito, setIncognito,
    setChatTitle, setModeId, setChatGoal, setChatGoalReferences, setAgentId, models, stateRef,
    modelParamsByModel, persistModelParamsByModel, setModelId, setModelParams, setBrowserTabs,
    setActiveBrowserTabId, setBrowserUrl, setBrowserInput, setMessages, newChatDraftRef, draftInputRef,
    setInput, setComposerSyncNonce, setReferenceMenu, setReferences, setMessageOffset,
    setHasEarlierMessages, setQueuedState, setWorkspaces, setActiveWorkspaceId, setWorkspaceOpen,
    setLiveStatus, setPaneKey,
  }), [activeChatIncognito, modelParamsByModel, models, navigateChat, persistActiveSnapshot, setBusySynced, setInput, setReferences]);

  const prefetchChat = useChatPrefetch({
    scope: chatCacheScope,
    activeChat: activeChatIdRef,
    cache: chatCacheRef,
    modelSettings: chatModelSettingsRef,
  });

  const loadChat = useLoadChat(() => ({
    setActiveSubagent, setAccountView, textareaRef, setComposerFocused, setMobileKeyboardInset,
    mobileKeyboardBaselineRef, setWorkspaceFullscreen, setWorkspaceOpen, setNotesOpen,
    setAutomationsOpen, setProjectHomeId, activeChatIdRef, stateRef, draftInputLoadedRef,
    saveNewChatDraft, referencesRef, persistActiveSnapshot, setReferences, composerPersistChatRef,
    composerDirtyUntilRef, inputUpdatedAtRef, setQueuedState, setLoadingChatId, setActiveChatId,
    chatLoadAbortRef, chatLoadRequestRef, chatRefreshEtagRef, chatModelSettingsRef,
    liveModelSnapshotRef, activeChatIncognito, setActiveChatIncognito, setIncognito, stickToBottomRef,
    userDetachedFromBottomRef, enteringChatRef, navigateChat, clearUnread, chatCacheRef, chatCacheScope,
    loadedChatIdsRef, setBrowserError, browserInputDirtyRef, setBrowserTabs, setActiveBrowserTabId,
    setBrowserUrl, setBrowserInput, setMessages, setMessageOffset, setHasEarlierMessages,
    setLoadingEarlierMessages, pendingQuestionIdRef, setPendingQuestion, setPendingApproval,
    setLiveStatus, setActiveWorkspaceId, setWorkspaces, setChatTitle, setBusySynced, runtimeRef,
    setQuestionAnswers, setQuestionCustom, setQuestionCustomActive, applySnapshot, acceptServerSnapshot,
    applyContextUsage, renderedActivityRef, setAgentId, setModelId, setModelParams,
    applyChatMessageCheckpoint, applyServerQueuedMessagesRef, observeQueuedVoiceCorrections,
    workspaceDraftSaver, setChatGoal, setChatGoalReferences, setModeId, setRuntimeMode, setWorkspaceTab,
    setWorkspaceWidth, workspaceDefaultCwd, setTerminalTabs, setActiveTerminalTabId,
    setRemoteTerminalCwd, setRemoteFileCwd, draftInputRef, setInput,
  }), [acceptServerSnapshot, activeChatIncognito, applyChatMessageCheckpoint, applyContextUsage, applySnapshot, chatCacheScope, clearUnread, navigateChat, observeQueuedVoiceCorrections, persistActiveSnapshot, saveNewChatDraft, setBusySynced, setInput, setReferences, workspaceDefaultCwd]);

  // Prefetch on explicit sidebar hover/focus only. Startup prefetches compete
  // with the foreground chat and block other requests on large histories.

  const loadEarlierMessages = useLoadEarlierMessages(() => ({
    activeChatIdRef, messagesScrollRef, hasEarlierMessages, earlierMessagesRequestRef, enteringChatRef,
    setLoadingEarlierMessages, setEarlierMessagesError, messageOffset, stateRef,
    earlierMessagesAnchorRef, setMessages, setMessageOffset, setHasEarlierMessages,
    lastMessageScrollTopRef, userScrollInputRef,
  }), [hasEarlierMessages, messageOffset]);
  const loadEarlierMessagesRef = useRef(loadEarlierMessages);
  loadEarlierMessagesRef.current = loadEarlierMessages;

  // Observe the actual top of the transcript, including scrolls whose pinning
  // action is "ignore" and the first message render after an empty chat.
  useObserveTranscriptStart(() => ({
    messagesScrollRef, earlierMessagesSentinelRef, earlierMessagesError, hasEarlierMessages,
    earlierMessagesRequestRef, enteringChatRef, userDetachedFromBottomRef, loadEarlierMessagesRef,
  }), [accountView, calendarOpen, activeChatId, paneKey, loadingChatId, isEmpty, notesOpen, automationsOpen, projectHomeId, hasEarlierMessages, showScrollDown, earlierMessagesError]);

  // Older pages are fetched only when the reader scrolls up or requests them.

  function openSearchResult(...args: Parameters<ReturnType<typeof createShellRouteActions>["openSearchResult"]>) {
    return getShellRouteActions().openSearchResult(...args);
  }

  const getChatManagementActions = () => createChatManagementActions({
    stateRef, setRenameChatId, setRenameValue, setRenameAgentTitleLocked, setRenameOpen, renameChatId,
    renameValue, renameAgentTitleLocked, activeChatId, setChatTitle, loadChats, setDeletingChat,
    chatCacheRef, chatCacheScope, clearUnread, openDraft, setDeleteTarget, setShareData, setShareDraft,
    setExcludedDraftNotes, setShareError, setSharePanelTab, setShareOpen, setShareBusy, activeChatIdRef,
    shareBusy, shareData, setChatLogsChatId, setChatLogsOpen, setChatLogsLoading, setChatLogsCategory,
    setChatLogs,
  });
  function exportCurrentChat(...args: Parameters<ReturnType<typeof createChatManagementActions>["exportCurrentChat"]>) {
    return getChatManagementActions().exportCurrentChat(...args);
  }

  function persistModelParamsByModel(...args: Parameters<ReturnType<typeof createChatModelActions>["persistModelParamsByModel"]>) {
    return getChatModelActions().persistModelParamsByModel(...args);
  }

  function rememberedParamsForModel(...args: Parameters<ReturnType<typeof createChatModelActions>["rememberedParamsForModel"]>) {
    return getChatModelActions().rememberedParamsForModel(...args);
  }

  function updateDefaultModel(...args: Parameters<ReturnType<typeof createChatModelActions>["updateDefaultModel"]>) {
    return getChatModelActions().updateDefaultModel(...args);
  }

  function updateDefaultModelParams(...args: Parameters<ReturnType<typeof createChatModelActions>["updateDefaultModelParams"]>) {
    return getChatModelActions().updateDefaultModelParams(...args);
  }

  function updateSubagentModelParams(...args: Parameters<ReturnType<typeof createChatModelActions>["updateSubagentModelParams"]>) {
    return getChatModelActions().updateSubagentModelParams(...args);
  }

  function selectChain(...args: Parameters<ReturnType<typeof createChatModelActions>["selectChain"]>) {
    return getChatModelActions().selectChain(...args);
  }

  function selectModel(...args: Parameters<ReturnType<typeof createChatModelActions>["selectModel"]>) {
    return getChatModelActions().selectModel(...args);
  }

  usePollShellStatus(() => ({
    refreshStatus,
  }), [refreshStatus]);

  useLoadDeviceHostnames(() => ({
    authed, setRemoteHostnames,
  }), [authed]);

  useLoadAuthenticatedResources(() => ({
    authed, loadModes, loadMemories, loadModels,
  }), [authed, loadChats, loadMemories, loadModes, loadModels]);

  useResolveChatRoute(() => ({
    authed, routeChatId, routeView, activeChatIdRef, persistActiveSnapshot, setAccountView,
    setNotesOpen, setAutomationsOpen, setWorkspaceOpen, setMobileNavOpen, setActiveChatId,
    setProjectHomeId, setSidebarAllProjects, setWorkspaceFullscreen, draftProjectIdRef,
    setDraftProjectId, suppressNotesRouteRef, loadChat, activeChatIncognito, notesOpen, automationsOpen,
    openDraft,
  }), [activeChatIncognito, authed, automationsOpen, loadChat, notesOpen, openDraft, persistActiveSnapshot, routeChatId, routeView]);

  const refreshActiveChatFromServer = useRefreshActiveChat(() => ({
    chatModelSettingsRef, chatLoadRequestRef, activeChatIdRef, chatRefreshQueueRef, chatRefreshEtagRef,
    stateRef, acceptServerSnapshot, applyContextUsage, runtimeRef, liveModelSnapshotRef, setModelId,
    setModelParams, renderedActivityRef, setChatTitle, applyChatMessageCheckpoint,
    applyServerQueuedMessagesRef, observeQueuedVoiceCorrections, setChatGoal, setChatGoalReferences,
    setModeId, setRuntimeMode, setWorkspaces, workspaceDraftSaver, setActiveWorkspaceId,
    pendingQuestionIdRef, setPendingQuestion, setPendingApproval, setQuestionAnswers, setQuestionCustom,
    setQuestionCustomActive, setBusySynced, setLiveStatus, notifiedQuestionRef, notifyAttentionRef,
  }), [acceptServerSnapshot, applyChatMessageCheckpoint, applyContextUsage, observeQueuedVoiceCorrections, setBusySynced]);

  useObserveChatRevisionEvents(() => ({
    authed, pendingChatSyncRef, chatSyncRefreshTimerRef, loadChats, activeChatIdRef, openDraft,
    refreshActiveChatFromServer, chatSyncConnectedRef,
  }), [authed, status?.userId]);

  useRefreshRunningChat(() => ({
    authed, activeChatId, loadingChatId, chats, projectedTranscript, busy, runningChatIds,
    chatSyncConnectedRef, refreshActiveChatFromServer,
  }), [activeChatId, authed, busy, chats, loadingChatId, projectedTranscript, refreshActiveChatFromServer, runningChatIds]);

  usePollSidebarChats(() => ({
    authed, loadChats, activeChatIdRef, refreshActiveChatFromServer,
  }), [authed, loadChats, refreshActiveChatFromServer]);

  useCheckVisibleChatFreshness(() => ({
    activeChatIdRef, authed, stateRef, runningChatIds, refreshActiveChatFromServer,
  }), [authed, refreshActiveChatFromServer, runningChatIds]);

  usePollActiveSidebarRuns(() => ({
    authed, chats, chatSyncConnectedRef, loadChats,
  }), [authed, chats, loadChats]);

  useHandleLinkedViews(() => ({
    openReferencedDeviceSettings: () => { setSettingsTab("devices"); setSettingsSectionRequest("settings-remote-clients"); openAccountPage("settings"); },
    workspaceLinkRequestRef, browserEnabled, setWorkspaceTab, setWorkspaceOpen, openBrowserTabRef,
    setLinkedSkillId, setMobileNavOpen, setAccountView, activeChatIdRef, loadChat,
    suppressNotesRouteRef, setWorkspaceFullscreen, setAutomationsOpen, setNotesOpen, setFocusedNoteId,
    navigateChat, navigateBrowserRef, terminalTabs, setActiveTerminalTabId, setActiveAttachment,
    workspaces, setWorkspaces, workspaceDraftSaver, setProjectHomeId, setActiveWorkspaceId,
    setWorkspaceFileRequest, persistActiveSnapshot, setActiveChatId, setFocusedAutomationId,
  }), [activeChatId, browserEnabled, loadChat, messageOffset, navigateChat, openDraft, persistActiveSnapshot, terminalTabs, workspaces]);

  useShellShortcuts(() => ({
    authed, modes, modeId, selectModeRef, notesOpen, workspaceOpen, accountView, automationsOpen,
    setFindOpen, findInputRef, findOpen, setFindMatchIndex, findMatchCount, openDraft,
    setCommandPaletteOpen, activeChatId, calendarOpen, projectHomeId, chats,
  }), [accountView, activeChatId, authed, automationsOpen, calendarOpen, projectHomeId, chats, findMatchCount, findOpen, loadChat, modes, modeId, notesOpen, openDraft, workspaceOpen]);

  useEffect(() => {
    if (!authed) return;
    const mobileInteraction = window.matchMedia("(max-width: 767px), (pointer: coarse)").matches;
    if (mobileInteraction) return;
    const timer = window.setTimeout(() => {
      textareaRef.current?.focus({ preventScroll: true });
    }, 0);
    return () => window.clearTimeout(timer);
  }, [authed, activeChatId, paneKey]);

  useComposerKeyboardInset(() => ({
    composerFocused, setMobileKeyboardInset, mobileKeyboardBaselineRef,
  }), [composerFocused]);

  useFocusModelMenu(() => ({
    modelMenuOpen, mobileModelMenuOpen, modelSearchOpen, modelSearchRef,
  }), [mobileModelMenuOpen, modelMenuOpen, modelProviderFilter, modelSearchOpen]);

  // Keep in-memory chat cache warm so switches stay instant
  useWarmChatSnapshotCache(() => ({
    activeChatId, activeChatIncognito, loadingChatId, queuedState, busy, messages, chatCacheRef,
    chatTitle, agentId, modelId, modelParams, removedIdsFor, queuedMessages, workspaces, browserTabs,
    activeBrowserTabId, runtimeMode, pendingApproval, remoteTerminalCwd, remoteFileCwd, terminalTabs,
    activeTerminalTabId, workspaceTab, activeWorkspaceId, workspaceOpen, workspaceWidth, modeId,
    pendingQuestion, hasEarlierMessages, chats,
  }), [
    activeChatId,
    activeChatIncognito,
    loadingChatId,
    queuedState.chatId,
    messages,
    chatTitle,
    agentId,
    modelId,
    modelParams,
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
    modeId,
    runtimeMode,
    busy,
    pendingQuestion,
    pendingApproval,
    messageOffset,
    hasEarlierMessages,
    chats,
  ]);

  // Persist the warm snapshot after activity settles. This makes returning to
  // a chat instant even after a page reload while the server snapshot is
  // revalidated in the background. Never persist incognito chats.
  usePersistChatSnapshotCache(() => ({
    activeChatId, activeChatIncognito, loadingChatId, queuedState, busy, chatCacheRef, chatCacheScope,
  }), [
    activeChatId,
    activeChatIncognito,
    loadingChatId,
    queuedState.chatId,
    messages,
    chatTitle,
    modelId,
    modelParams,
    modeId,
    queuedMessages,
    workspaces,
    browserTabs,
    activeBrowserTabId,
    busy,
    pendingQuestion,
    chatCacheScope,
  ]);

  usePersistCurrentQueue(() => ({
    activeChatId, isDraft, loadingChatId, queuedMessages, persistQueuedFollowUps,
  }), [activeChatId, isDraft, loadingChatId, queuedMessages]);

  useResetTranscriptScroll(() => ({
    setShowScrollDown, notifiedPlanRef, enteringChatRef, stickToBottomRef, userDetachedFromBottomRef,
    userScrollInputRef,
  }), [activeChatId, paneKey]);

  usePinInitialTranscript(() => ({
    messagesScrollRef, enteringChatRef, userDetachedFromBottomRef, userScrollInputRef, stickToBottomRef,
    programmaticScrollRef, programmaticUntilRef, lastMessageScrollTopRef, loadingChatId,
  }), [activeChatId, paneKey, loadingChatId]);

  useTrackTranscriptScroll(() => ({
    messagesScrollRef, lastMessageScrollTopRef, userScrollInputRef, programmaticScrollRef,
    programmaticUntilRef, earlierMessagesAnchorRef, userScrollInputTimerRef, userDetachedFromBottomRef,
    enteringChatRef, stickToBottomRef, expandFromBottomRef, setShowScrollDown, loadEarlierMessagesRef,
  }), [accountView, calendarOpen, activeChatId, paneKey, loadingChatId, isEmpty, notesOpen, automationsOpen, projectHomeId]);

  useFollowTranscriptWhilePinned(() => ({
    messagesScrollRef, showScrollDown, transcriptWasPinnedRef, expandFromBottomRef,
  }), [showScrollDown, messages.length]);

  useRevealHighlightedMessage(() => ({
    highlightedMessageId, setHighlightedMessageId,
  }), [highlightedMessageId, messages.length]);

  useClearTranscriptQuoteHighlight(() => ({
    quoteHighlightCleanup,
  }), [activeChatId]);

  const canForkCurrentChat = Boolean(activeChatId && !incognito && status?.userId &&
    chats.some(chat => chat.id === activeChatId && chat.ownerId === status.userId));

  const chatFork = useChatForkDialog({
    activeChatId, activeChatIdRef, canForkCurrentChat, loadChats, loadChat,
  });

  const getTranscriptActions = () => createTranscriptActions({
    activeChatId, activeChatIdRef,
    messagesScrollRef, quoteHighlightCleanup, stickToBottomRef, userDetachedFromBottomRef,
    userScrollInputRef, setShowScrollDown, programmaticScrollRef, programmaticUntilRef,
    expandedUserMessages, setFullyExpandedUserMessages, setExpandedUserMessages, models,
    activeChatIsRunning, latestAssistantMessage, setActiveDiff, browserEnabled, setWorkspaceTab,
    navigateBrowser, setWorkspaceOpen,
  });
  function jumpToChatQuote(...args: Parameters<ReturnType<typeof createTranscriptActions>["jumpToChatQuote"]>) {
    return getTranscriptActions().jumpToChatQuote(...args);
  }

  useTranscriptFindMatches(() => ({
    findOpen, findQuery, setFindMatchCount, findMatchIndex, setFindMatchIndex,
  }), [findOpen, findQuery, findMatchIndex, findMatchCount, messages]);

  function scrollMessagesToBottom(...args: Parameters<ReturnType<typeof createTranscriptActions>["scrollMessagesToBottom"]>) {
    return getTranscriptActions().scrollMessagesToBottom(...args);
  }

  useResetComposerFullscreen(() => ({
    setComposerFullscreen,
  }), [activeChatId, paneKey, accountView, calendarOpen, notesOpen, automationsOpen, projectHomeId, loadingChatId, workspaceFullscreen]);

  useMeasureComposerDock(() => ({
    composerContainerRef, composerFullscreen, setComposerHeight,
  }), [isEmpty, queuedMessages.length, liveStatus, referenceText, pendingFiles.length, composerFullscreen]);



  const getShellAccountActions = () => createShellAccountActions({
    workspaceDraftSaver, resolvingApprovalsRef, setResolvingApprovals, chatModelSettingsRef,
    chatRefreshEtagRef, setAccountView, setMobileNavOpen, authedRef, setAuthed, chatLoadRequestRef,
    setActiveChatId, activeChatIdRef, setMessages, setQueuedState, removedQueueIdsRef,
    attachmentDraftOwnerRef, pendingByChatRef, privateAttachmentDraftKeys, pendingFilesRef,
    setVisiblePendingFiles, restoredAttachmentsRef, setRestoredAttachmentsByChat, draftInputLoadedRef,
    draftInputRef, newChatDraftRef, setInput, setComposerSyncNonce, setReferences, setChats,
    chatCacheRef, setDurableContext, setUnreadChatIds, navigateChat,
  });
  function logout(...args: Parameters<ReturnType<typeof createShellAccountActions>["logout"]>) {
    return getShellAccountActions().logout(...args);
  }

  const getChatIdentityActions = () => createChatIdentityActions({
    incognito, activeChatIdRef, activeChatIncognito, chatCacheRef, chatCacheScope, openDraft,
    setIncognito, setReferences, setReferenceText, setReferenceMenu, creatingChatRef, stateRef, modeId,
    runtimeMode, draftProjectIdRef, referencesRef, inputUpdatedAtRef, composerPersistChatRef,
    saveNewChatDraft, setQueuedState, pendingByChatRef, privateAttachmentDraftKeys,
    persistDraftAttachments, setActiveChatId, setActiveChatIncognito, setChatTitle, navigateChat,
    loadChats,
  });
  function toggleIncognito(...args: Parameters<ReturnType<typeof createChatIdentityActions>["toggleIncognito"]>) {
    return getChatIdentityActions().toggleIncognito(...args);
  }

  function ensureChatId(...args: Parameters<ReturnType<typeof createChatIdentityActions>["ensureChatId"]>) {
    return getChatIdentityActions().ensureChatId(...args);
  }

  const getChatGoalActions = () => createChatGoalActions({
    activeChatIdRef, ensureChatId, chatCacheRef, setChatGoal, setChatGoalReferences, goalCommandEditor,
    setGoalCommandEditor, focusComposerAfterPicker,
  });
  function saveComposerGoal(...args: Parameters<ReturnType<typeof createChatGoalActions>["saveComposerGoal"]>) {
    return getChatGoalActions().saveComposerGoal(...args);
  }

  function dismissComposerGoal(...args: Parameters<ReturnType<typeof createChatGoalActions>["dismissComposerGoal"]>) {
    return getChatGoalActions().dismissComposerGoal(...args);
  }

  function openRename(...args: Parameters<ReturnType<typeof createChatManagementActions>["openRename"]>) {
    return getChatManagementActions().openRename(...args);
  }

  function submitRename(...args: Parameters<ReturnType<typeof createChatManagementActions>["submitRename"]>) {
    return getChatManagementActions().submitRename(...args);
  }

  function removeChat(...args: Parameters<ReturnType<typeof createChatManagementActions>["removeChat"]>) {
    return getChatManagementActions().removeChat(...args);
  }

  function openShareDialog(...args: Parameters<ReturnType<typeof createChatManagementActions>["openShareDialog"]>) {
    return getChatManagementActions().openShareDialog(...args);
  }

  function updateShare(...args: Parameters<ReturnType<typeof createChatManagementActions>["updateShare"]>) {
    return getChatManagementActions().updateShare(...args);
  }

  function toggleShareContent(...args: Parameters<ReturnType<typeof createChatManagementActions>["toggleShareContent"]>) {
    return getChatManagementActions().toggleShareContent(...args);
  }

  function updateChatFlags(...args: Parameters<ReturnType<typeof createChatManagementActions>["updateChatFlags"]>) {
    return getChatManagementActions().updateChatFlags(...args);
  }

  function openChatLogs(...args: Parameters<ReturnType<typeof createChatManagementActions>["openChatLogs"]>) {
    return getChatManagementActions().openChatLogs(...args);
  }

  const getMessageRevisionActions = () => createMessageRevisionActions({
    activeChatIdRef, reverting, setReverting, queueDrainBlockedRef, modelId, setMessages, setWorkspaces,
    setActiveWorkspaceId, setAgentId, setChatTitle, setQueuedState, setLiveStatus, setBusySynced,
    sendInFlightKeysRef, lastSendFingerprintRef, setPendingFiles, chatCacheRef, modelParams, stateRef,
    loadChats, setManualCleanupTools, setSendLockTick, revertTarget, busy, stopAgent, setInput,
    setComposerSyncNonce, setReferences, setReferenceText, setRestoredAttachments, setRevertTarget,
    textareaRef, activeChatId, setEditingMessageId, setEditValue, editValue, send,
  });
  function revertMessage(...args: Parameters<ReturnType<typeof createMessageRevisionActions>["revertMessage"]>) {
    return getMessageRevisionActions().revertMessage(...args);
  }

  function confirmRevert(...args: Parameters<ReturnType<typeof createMessageRevisionActions>["confirmRevert"]>) {
    return getMessageRevisionActions().confirmRevert(...args);
  }

  function startEditing(...args: Parameters<ReturnType<typeof createMessageRevisionActions>["startEditing"]>) {
    return getMessageRevisionActions().startEditing(...args);
  }

  function cancelEditing(...args: Parameters<ReturnType<typeof createMessageRevisionActions>["cancelEditing"]>) {
    return getMessageRevisionActions().cancelEditing(...args);
  }

  function submitEdit(...args: Parameters<ReturnType<typeof createMessageRevisionActions>["submitEdit"]>) {
    return getMessageRevisionActions().submitEdit(...args);
  }

  function retryMessage(...args: Parameters<ReturnType<typeof createMessageRevisionActions>["retryMessage"]>) {
    return getMessageRevisionActions().retryMessage(...args);
  }

  const getAttachmentDraftActions = () => createAttachmentDraftActions({
    openDraft, activeChatIdRef, incognito, attachmentDraftOwnerRef, privateAttachmentDraftKeys,
    pendingByChatRef, restoredAttachmentsRef, setRestoredAttachmentsByChat, activeChatIncognito,
    pendingFilesRef, setVisiblePendingFiles, loadingChatId, activeChatId, chatTitle, fileInputRef,
  });
  function attachProjectFileToNextChat(...args: Parameters<ReturnType<typeof createAttachmentDraftActions>["attachProjectFileToNextChat"]>) {
    return getAttachmentDraftActions().attachProjectFileToNextChat(...args);
  }

  function activeAttachmentDraftKey(...args: Parameters<ReturnType<typeof createAttachmentDraftActions>["activeAttachmentDraftKey"]>) {
    return getAttachmentDraftActions().activeAttachmentDraftKey(...args);
  }

  function persistDraftAttachments(...args: Parameters<ReturnType<typeof createAttachmentDraftActions>["persistDraftAttachments"]>) {
    return getAttachmentDraftActions().persistDraftAttachments(...args);
  }

  function setRestoredAttachments(...args: Parameters<ReturnType<typeof createAttachmentDraftActions>["setRestoredAttachments"]>) {
    return getAttachmentDraftActions().setRestoredAttachments(...args);
  }

  function setPendingFiles(...args: Parameters<ReturnType<typeof createAttachmentDraftActions>["setPendingFiles"]>) {
    return getAttachmentDraftActions().setPendingFiles(...args);
  }
  useSwitchAttachmentDraftOwner(() => ({
    boundAttachmentOwnerRef, draftOwnerId, pendingByChatRef, privateAttachmentDraftKeys,
    restoredAttachmentsRef, setRestoredAttachmentsByChat, pendingFilesRef, setVisiblePendingFiles,
  }), [draftOwnerId]);
  useRestoreAttachmentDraft(() => ({
    loadingChatId, activeChatId, incognito, activeChatIncognito, privateAttachmentDraftKeys,
    pendingByChatRef, draftOwnerId, restoredAttachmentsRef, setRestoredAttachmentsByChat,
    pendingFilesRef, setVisiblePendingFiles,
  }), [activeChatId, activeChatIncognito, draftOwnerId, incognito, loadingChatId]);

  function addPendingFiles(...args: Parameters<ReturnType<typeof createAttachmentDraftActions>["addPendingFiles"]>) {
    return getAttachmentDraftActions().addPendingFiles(...args);
  }

  function removePendingFile(...args: Parameters<ReturnType<typeof createAttachmentDraftActions>["removePendingFile"]>) {
    return getAttachmentDraftActions().removePendingFile(...args);
  }

  function clearPendingFiles(...args: Parameters<ReturnType<typeof createAttachmentDraftActions>["clearPendingFiles"]>) {
    return getAttachmentDraftActions().clearPendingFiles(...args);
  }

  function onComposerPaste(...args: Parameters<ReturnType<typeof createAttachmentDraftActions>["onComposerPaste"]>) {
    return getAttachmentDraftActions().onComposerPaste(...args);
  }

  const getRunQuestionActions = () => createRunQuestionActions({
    pendingQuestion, answeringQuestion, activeChatIdRef, setAnsweringQuestion, setQuestionError,
    setQuestionFieldErrors, pendingQuestionIdRef, setMessages, setPendingQuestion, setAttentionChatIds,
    setRecoveryStatus, setRecoveryJobId, setRecoveryCanResume, activeChatId, activeChatIncognito,
    recoveryJobId, setBusySynced,
  });
  function submitQuestionAnswers(...args: Parameters<ReturnType<typeof createRunQuestionActions>["submitQuestionAnswers"]>) {
    return getRunQuestionActions().submitQuestionAnswers(...args);
  }

  function cancelPendingQuestion(...args: Parameters<ReturnType<typeof createRunQuestionActions>["cancelPendingQuestion"]>) {
    return getRunQuestionActions().cancelPendingQuestion(...args);
  }

  function dismissInterruptedRun(...args: Parameters<ReturnType<typeof createRunQuestionActions>["dismissInterruptedRun"]>) {
    return getRunQuestionActions().dismissInterruptedRun(...args);
  }

  function resumeInterruptedRun(...args: Parameters<ReturnType<typeof createRunQuestionActions>["resumeInterruptedRun"]>) {
    return getRunQuestionActions().resumeInterruptedRun(...args);
  }

  function applyServerQueuedMessages(...args: Parameters<ReturnType<typeof createChatQueueActions>["applyServerQueuedMessages"]>) {
    return getChatQueueActions().applyServerQueuedMessages(...args);
  }
  applyServerQueuedMessagesRef.current = applyServerQueuedMessages;

  function persistQueuedFollowUps(...args: Parameters<ReturnType<typeof createChatQueueActions>["persistQueuedFollowUps"]>) {
    return getChatQueueActions().persistQueuedFollowUps(...args);
  }

  function queueCurrentMessage(...args: Parameters<ReturnType<typeof createChatQueueActions>["queueCurrentMessage"]>) {
    return getChatQueueActions().queueCurrentMessage(...args);
  }

  function sendQueuedMessage(...args: Parameters<ReturnType<typeof createChatQueueActions>["sendQueuedMessage"]>) {
    return getChatQueueActions().sendQueuedMessage(...args);
  }

  function removeMessageFromQueue(...args: Parameters<ReturnType<typeof createChatQueueActions>["removeMessageFromQueue"]>) {
    return getChatQueueActions().removeMessageFromQueue(...args);
  }

  function editQueuedMessage(...args: Parameters<ReturnType<typeof createChatQueueActions>["editQueuedMessage"]>) {
    return getChatQueueActions().editQueuedMessage(...args);
  }

  function moveQueuedMessage(...args: Parameters<ReturnType<typeof createChatQueueActions>["moveQueuedMessage"]>) {
    return getChatQueueActions().moveQueuedMessage(...args);
  }

  function dropQueuedMessage(...args: Parameters<ReturnType<typeof createChatQueueActions>["dropQueuedMessage"]>) {
    return getChatQueueActions().dropQueuedMessage(...args);
  }

  const getRunControlActions = () => createRunControlActions({
    activeChatIdRef, queueDrainBlockedRef, runtimeRef, clearChatRunning, setBusySynced, setLiveStatus,
    busyRef, sendInFlightKeysRef, buildPlanInFlightRef, reverting, selectMode, setWorkspaceTab,
    setWorkspaceOpen, send, selectedSubagent, cancellingSubagent, setCancellingSubagent,
    setActiveSubagent, setMessages,
  });
  function stopAgent(...args: Parameters<ReturnType<typeof createRunControlActions>["stopAgent"]>) {
    return getRunControlActions().stopAgent(...args);
  }

  function buildPlan(...args: Parameters<ReturnType<typeof createRunControlActions>["buildPlan"]>) {
    return getRunControlActions().buildPlan(...args);
  }

  function openCalendar(...args: Parameters<ReturnType<typeof createShellRouteActions>["openCalendar"]>) {
    return getShellRouteActions().openCalendar(...args);
  }

  function openWorkspaceTab(...args: Parameters<ReturnType<typeof createWorkspaceNavigationActions>["openWorkspaceTab"]>) {
    return getWorkspaceNavigationActions().openWorkspaceTab(...args);
  }

  function createWorkspaceFromComposer(...args: Parameters<ReturnType<typeof createWorkspaceNavigationActions>["createWorkspaceFromComposer"]>) {
    return getWorkspaceNavigationActions().createWorkspaceFromComposer(...args);
  }

  function toggleWorkspace(...args: Parameters<ReturnType<typeof createWorkspaceNavigationActions>["toggleWorkspace"]>) {
    return getWorkspaceNavigationActions().toggleWorkspace(...args);
  }

  function cancelSubagent(...args: Parameters<ReturnType<typeof createRunControlActions>["cancelSubagent"]>) {
    return getRunControlActions().cancelSubagent(...args);
  }

  const getComposerVoiceDictionaryActions = () => createComposerVoiceDictionaryActions({
    voiceDictionaryOwnerRef, stateRef, activeChatIdRef, queuedVoiceToastsRef, setSettingsTab,
    setSettingsSectionRequest, setSettingsOpen,
  });
  function offerVoiceDictionaryCorrection(...args: Parameters<ReturnType<typeof createComposerVoiceDictionaryActions>["offerVoiceDictionaryCorrection"]>) {
    return getComposerVoiceDictionaryActions().offerVoiceDictionaryCorrection(...args);
  }
  offerVoiceDictionaryCorrectionRef.current = offerVoiceDictionaryCorrection;

  const getChatSubmit = () => createChatSubmit({
    messages, setPendingFiles,
    chainSelectionBusyRef, reverting, loadingChatId, activeChatIdRef, activeChatId, sendInFlightKeysRef,
    pendingFilesRef, textareaRef, input, setSlashMenu, incognito, restoredAttachments, references,
    referenceText, sideQuestionRequest, setInputGuarded, setComposerSyncNonce, setMessages,
    slashMenu, selectSlashCommand, slashRows, selectedSlashIndex, openSlashMenu, saveComposerGoal,
    chatGoalReferences, setReferenceMenu, setComposerFullscreen, setReferences, lastSendFingerprintRef,
    runtimeRef, busy, busyRef, pendingQuestion, pendingQuestionIdRef, authenticatedOwner,
    voiceInsertionRef, queueCurrentMessage, setBusySynced, setSendLockTick, sendInner,
    offerVoiceDictionaryCorrection,
  });
  function send(...args: Parameters<ReturnType<typeof createChatSubmit>["send"]>) {
    return getChatSubmit().send(...args);
  }

  function decideReasonForAction(...args: Parameters<ReturnType<typeof createChatSubmit>["decideReasonForAction"]>) {
    return getChatSubmit().decideReasonForAction(...args);
  }

  const getChatRunLifecycle = () => createChatRunLifecycle({
    textareaRef, input, pendingFilesRef, activeAttachmentDraftKey, incognito, references,
    restoredAttachments, referenceText, pendingQuestion, queueCurrentMessage, setBusySynced, modelId,
    ensureChatId, clearPendingFiles, pendingByChatRef, activeChatIdRef, setComposerFullscreen,
    setInputGuarded, draftInputRef, setComposerSyncNonce, setReferenceText, setReferences,
    setRestoredAttachments, fileInputRef, queueDrainBlockedRef, setRecoveryStatus, setLiveStatus,
    modeProjectId, username, setMessages, chatTitle, setChatTitle, markChatRunning,
    refreshActiveChatFromServer, agentId, modelParams, runtimeRef, markUnread, sleepModeRef, loadChat,
    setActiveSubagent, pendingQuestionIdRef, setAttentionChatIds, setChats, notifiedQuestionRef,
    setPendingQuestion, setQuestionAnswers, setQuestionError, setQuestionFieldErrors, setQuestionCustom,
    setQuestionCustomActive, notifyAttention, setWorkspaces, workspaceDraftSaver, workspaceOpen,
    workspaceTab, setActiveWorkspaceId, setWorkspaceTab, setWorkspaceOpen, notifiedPlanRef, setAgentId,
    setProviderWaitRevision, playFinishSound, refreshPlanUsage, clearUnread, loadChats, loadMemories,
    clearChatRunning,
  });
  function sendInner(...args: Parameters<ReturnType<typeof createChatRunLifecycle>["sendInner"]>) {
    return getChatRunLifecycle().sendInner(...args);
  }

  useSaveFollowUpQueue(() => ({
    activeChatIdRef, queuedMessages, persistQueuedFollowUps, activeChatId,
  }), [activeChatId, queuedMessages, busy, pendingQuestion]);

  useFlushChatPageState(() => ({
    persistActiveSnapshot, activeChatIdRef, stateRef, draftInputLoadedRef, saveNewChatDraft,
    referencesRef, persistQueuedFollowUps,
  }), [persistActiveSnapshot, saveNewChatDraft]);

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
  const contextCompacting = busy && contextPressure(contextUsed, contextBudget.total).compactRecommended;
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
  const selectedMode = modes.find((mode) => mode.id === modeId) || modes.find(mode => mode.id === "agent") || modes[0];
  const projectModelLock = projectModel ? projectModelLockMessage(modeProject?.name || "this project") : undefined;
 const activeProjectId = projectHomeId || chats.find(chat => chat.id === activeChatId)?.projectId || draftProjectId || null;
 const isAgentChat = !notesOpen && !automationsOpen && !projectHomeId && Boolean(activeChatId && sidebarProjects.find(project => project.id === activeProjectId)?.mode === "agents");

  const workspaceCommandTabs = WORKSPACE_COMMAND_TABS.filter(tab => (tab.id !== "browser" || browserEnabled) && (tab.id !== "team" || isAgentChat));
  const modelOptionLock = projectModelLock || (chatModelChain.chain ? "Model options are set in Settings → Models → Model Chains." : undefined);
  const slashCommands = slashMenu ? composerCommands({
    modes: modes.map(mode => ({ id: mode.id, label: mode.name, detail: mode.description, current: mode.id === selectedMode?.id,
      icon: <ModeIcon mode={mode} className="size-4 shrink-0 text-muted-foreground" />, run: () => void selectMode(mode.id).catch(() => toast.error("Could not save agent mode")) })),
    access: RUNTIME_MODE_OPTIONS.map(option => ({ id: option.value, label: option.label, current: runtimeMode === option.value,
      icon: <RuntimeModeIcon mode={option.value} className="size-4 shrink-0 text-muted-foreground" />,
      run: () => void selectRuntimeMode(option.value).catch(() => toast.error("Could not save runtime mode")) })),
    accessIcon: <RuntimeModeIcon mode={runtimeMode} className="size-4 shrink-0 text-muted-foreground" />,
    models, selectedModel, modelParams, chains: modelChains.chains, chainId: chatModelChain.chain?.id, favoriteModelIds: favoriteModelKeys,
    modelIcon: model => <ProviderLogo providerId={model.providerId} />,
    modelId, modelLabel: selectedModelLabel, modelLock: projectModelLock || (loadingChatId ? "Wait for this chat to load." : undefined),
    optionLock: modelOptionLock || (loadingChatId ? "Wait for this chat to load." : undefined),
    onModel: id => void selectModel(id).catch(() => toast.error("Could not save model selection")),
    onChain: chain => void selectChain(chain),
    onModelParams: applyModelParams,
    workspaceTabs: workspaceCommandTabs, onWorkspace: tab => openWorkspaceTab(tab),
    canCreate: !creatingWorkspace && !incognito && loadingChatId === null,
    onCreate: type => void createWorkspaceFromComposer(type),
    onSettings: () => openAccountPage("settings"), onAgentHub: () => openAccountPage("agent-hub"), onCalendar: openCalendar,
    onChatSearch: () => setCommandPaletteOpen(true), onFiles: () => fileInputRef.current?.click(),
    goalDisabled: Boolean(loadingChatId || reverting),
    btwAvailable: Boolean(activeChatId && activeChatIsRunning && !incognito &&
      !chats.some(chat => chat.id === activeChatId && (chat.share?.active || chat.archived || chat.isSubchat))),
    onGoal: ({ cursor } = {}) => setGoalCommandEditor({ chatId: activeChatIdRef.current, initialGoal: chatGoal, cursor }),
  }) : [];
  const slashScope = slashMenu ? commandScope(slashCommands, slashMenu.path) : undefined;
  const slashRows = slashMenu ? commandResults(slashCommands, slashMenu.path, slashMenu.query) : [];
  const selectedSlashIndex = Math.min(slashIndex, Math.max(0, slashRows.length - 1));
  function expandUserMessage(...args: Parameters<ReturnType<typeof createTranscriptActions>["expandUserMessage"]>) {
    return getTranscriptActions().expandUserMessage(...args);
  }

  function transcriptModelLabel(...args: Parameters<ReturnType<typeof createTranscriptActions>["transcriptModelLabel"]>) {
    return getTranscriptActions().transcriptModelLabel(...args);
  }

  function isResearchRunning(...args: Parameters<ReturnType<typeof createTranscriptActions>["isResearchRunning"]>) {
    return getTranscriptActions().isResearchRunning(...args);
  }

  function openTranscriptDiff(...args: Parameters<ReturnType<typeof createTranscriptActions>["openTranscriptDiff"]>) {
    return getTranscriptActions().openTranscriptDiff(...args);
  }

  function openTranscriptWorkspace(...args: Parameters<ReturnType<typeof createTranscriptActions>["openTranscriptWorkspace"]>) {
    return getTranscriptActions().openTranscriptWorkspace(...args);
  }

  const canSend = !chainSelectionBusy && Boolean(input.trim() || pendingFiles.length || restoredAttachments.length);
  const transcriptPinned = !showScrollDown;
  const transcriptMessages = useMemo(() => visibleTranscriptMessages(projectedTranscript, transcriptPinned), [projectedTranscript, transcriptPinned]);
  const hiddenTranscriptCount = hiddenTranscriptMessageCount(projectedTranscript.length, transcriptMessages.length);
  const hasConnectedProvider = Boolean(
    status?.cursorSdkConfigured ||
    status?.providers?.some((provider) => provider.enabled && provider.hasSecret),
  );
  const providerSetupRequired = modelsLoaded && status !== null && !hasConnectedProvider;

  const getComposerInputActions = () => createComposerInputActions({
    inputEpochRef, setInputState, previousComposerInputRef, draftInputRef, stateRef, inputUpdatedAtRef,
    composerDirtyUntilRef, activeChatIdRef, composerPersistChatRef, inputCommitTimerRef,
    slashDismissedRef, setSlashMenu, setReferenceMenu, slashMenu, setSlashIndex,
    referenceAutocompleteDismissedRef, referenceMenu, setReferenceIndex, textareaRef,
    slashSearchInputRef, setInput, setComposerSyncNonce, slashRows, selectedSlashIndex,
    referenceSearchKind, referenceSearchQuery, referenceCategoriesVisible,
    referenceResults, referenceIndex, referenceLoading, referenceError, setReferences, referencesRef,
    composerFullscreen, setComposerFullscreen, setComposerMotion,
  });
  function commitComposerParentState(...args: Parameters<ReturnType<typeof createComposerInputActions>["commitComposerParentState"]>) {
    return getComposerInputActions().commitComposerParentState(...args);
  }

  function handleComposerInputChange(...args: Parameters<ReturnType<typeof createComposerInputActions>["handleComposerInputChange"]>) {
    return getComposerInputActions().handleComposerInputChange(...args);
  }

  function updateComposerReferenceMenu(...args: Parameters<ReturnType<typeof createComposerInputActions>["updateComposerReferenceMenu"]>) {
    return getComposerInputActions().updateComposerReferenceMenu(...args);
  }

  function focusComposerAfterPicker(...args: Parameters<ReturnType<typeof createComposerInputActions>["focusComposerAfterPicker"]>) {
    return getComposerInputActions().focusComposerAfterPicker(...args);
  }

  function openSlashMenu(...args: Parameters<ReturnType<typeof createComposerInputActions>["openSlashMenu"]>) {
    return getComposerInputActions().openSlashMenu(...args);
  }

  function dismissSlashMenu(...args: Parameters<ReturnType<typeof createComposerInputActions>["dismissSlashMenu"]>) {
    return getComposerInputActions().dismissSlashMenu(...args);
  }

  function selectSlashCommand(...args: Parameters<ReturnType<typeof createComposerInputActions>["selectSlashCommand"]>) {
    return getComposerInputActions().selectSlashCommand(...args);
  }

  function backSlashMenu(...args: Parameters<ReturnType<typeof createComposerInputActions>["backSlashMenu"]>) {
    return getComposerInputActions().backSlashMenu(...args);
  }

  function handleSlashKeyDown(...args: Parameters<ReturnType<typeof createComposerInputActions>["handleSlashKeyDown"]>) {
    return getComposerInputActions().handleSlashKeyDown(...args);
  }

  function selectReferenceCategory(...args: Parameters<ReturnType<typeof createComposerInputActions>["selectReferenceCategory"]>) {
    return getComposerInputActions().selectReferenceCategory(...args);
  }

  function handleReferenceKeyDown(...args: Parameters<ReturnType<typeof createComposerInputActions>["handleReferenceKeyDown"]>) {
    return getComposerInputActions().handleReferenceKeyDown(...args);
  }

  function selectReference(...args: Parameters<ReturnType<typeof createComposerInputActions>["selectReference"]>) {
    return getComposerInputActions().selectReference(...args);
  }

  function removeReference(...args: Parameters<ReturnType<typeof createComposerInputActions>["removeReference"]>) {
    return getComposerInputActions().removeReference(...args);
  }

  const getWorkspaceDocumentActions = () => createWorkspaceDocumentActions({
    workspaceCreatePendingRef, setCreatingWorkspace, activeChatIdRef, ensureChatId, chatCacheRef,
    stateRef, setWorkspaces, setActiveWorkspaceId, setWorkspaceTab, setWorkspaceMounted,
    setWorkspaceOpen, setActiveAttachment, activeChatId, loadingChatId, workspaces, workspaceDraftSaver,
    workspaceListSaveTimerRef,
  });
  function createWorkspace(...args: Parameters<ReturnType<typeof createWorkspaceDocumentActions>["createWorkspace"]>) {
    return getWorkspaceDocumentActions().createWorkspace(...args);
  }

  useApplyWorkspaceUpload(() => ({
    activeChatIdRef, applyWorkspaceSaveResult,
  }), [applyWorkspaceSaveResult]);

  function updateWorkspaceDraft(...args: Parameters<ReturnType<typeof createWorkspaceDocumentActions>["updateWorkspaceDraft"]>) {
    return getWorkspaceDocumentActions().updateWorkspaceDraft(...args);
  }

  function saveWorkspaceList(...args: Parameters<ReturnType<typeof createWorkspaceDocumentActions>["saveWorkspaceList"]>) {
    return getWorkspaceDocumentActions().saveWorkspaceList(...args);
  }

  function updateWorkspaceList(...args: Parameters<ReturnType<typeof createWorkspaceDocumentActions>["updateWorkspaceList"]>) {
    return getWorkspaceDocumentActions().updateWorkspaceList(...args);
  }

  function duplicateWorkspace(...args: Parameters<ReturnType<typeof createWorkspaceDocumentActions>["duplicateWorkspace"]>) {
    return getWorkspaceDocumentActions().duplicateWorkspace(...args);
  }

  function deleteWorkspace(...args: Parameters<ReturnType<typeof createWorkspaceDocumentActions>["deleteWorkspace"]>) {
    return getWorkspaceDocumentActions().deleteWorkspace(...args);
  }

  function focusWorkspaceTitle(...args: Parameters<ReturnType<typeof createWorkspaceDocumentActions>["focusWorkspaceTitle"]>) {
    return getWorkspaceDocumentActions().focusWorkspaceTitle(...args);
  }

  function copyWorkspaceRaw(...args: Parameters<ReturnType<typeof createWorkspaceDocumentActions>["copyWorkspaceRaw"]>) {
    return getWorkspaceDocumentActions().copyWorkspaceRaw(...args);
  }
  const queuedList = <QueuedPromptList queuedMessages={queuedMessages} activeChatId={activeChatId} draggedQueueId={draggedQueueId} setDragOverQueueId={setDragOverQueueId} dropQueuedMessage={dropQueuedMessage} setDraggedQueueId={setDraggedQueueId} dragOverQueueId={dragOverQueueId} moveQueuedMessage={moveQueuedMessage} setActiveAttachment={setActiveAttachment} pendingQuestion={Boolean(pendingQuestion)} answeringQuestion={answeringQuestion} sendQueuedMessage={sendQueuedMessage} editQueuedMessage={editQueuedMessage} removeMessageFromQueue={removeMessageFromQueue} />;



  function renderModelDropdownContent(align: "start" | "center") {
    return <ChatModelMenuContent
      align={align}
      models={models}
      modelId={modelId}
      selectedModelId={selectedModel.id}
      availableProviders={availableProviders}
      lastModelByProvider={lastModelByProvider}
      favoriteModelKeys={favoriteModelKeys}
      modelLocked={Boolean(projectModel)}
      search={{
        value: modelSearch, onChange: setModelSearch, open: modelSearchOpen, onOpenChange: setModelSearchOpen,
        inputRef: modelSearchRef, providerFilter: modelProviderFilter, setProviderFilter: setModelProviderFilter,
        customModelInputs, setCustomModelInputs,
      }}
      chains={{ catalog: modelChains, selected: chatModelChain, selectionBusy: chainSelectionBusy, select: selectChain }}
      selectModel={selectModel}
      toggleFavoriteModel={toggleFavoriteModel}
      closeMenus={() => { setModelMenuOpen(false); setMobileModelMenuOpen(false); }}
    />;
  }

  function toggleComposerFullscreen(...args: Parameters<ReturnType<typeof createComposerInputActions>["toggleComposerFullscreen"]>) {
    return getComposerInputActions().toggleComposerFullscreen(...args);
  }

  const resumableComposerScope = authenticatedOwner && activeChatId && !loadingChatId && !incognito && !activeChatIncognito &&
    !settingsOpen && !accountView && !calendarOpen && !notesOpen && !automationsOpen && !projectHomeId &&
    !workspaceFullscreen && !pendingQuestion && !providerSetupRequired && !reverting
    ? JSON.stringify([authenticatedOwner, activeChatId]) : null;
  const rememberComposerCaret = useComposerResume(textareaRef, authenticatedOwner ?? null, resumableComposerScope);

  const composerCanExpand = (composerOverflowing || composerFullscreen) && (!voiceRecording || composerFullscreen) && !workspaceFullscreen;
  const activeComposerPickerClass = cn(composerPickerSurfaceClass, composerFullscreen && "bottom-3 mb-0");
  const composer = providerSetupRequired ? (
    <ProviderSetupPrompt onClick={() => setProviderSetupOpen(true)} />
  ) : (
    <div className={cn("w-full space-y-2", composerFullscreen && "flex min-h-0 flex-1 flex-col overflow-hidden")}>
      {queuedMessages.length > 0 && <QueuedMessagesDisclosure key={activeChatId ?? "draft"} count={queuedMessages.length}>{queuedList}</QueuedMessagesDisclosure>}
      {chatGoal ? <ChatGoalBanner goal={chatGoal} references={chatGoalReferences} /> : null}
      {referenceText ? (
        <div className="flex items-center gap-2 rounded-lg border border-border/60 bg-muted/25 px-3 py-2 text-xs">
          <Reply className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate text-muted-foreground">
            Referenced to: <span className="text-foreground/80">{referenceText}</span>
          </span>
          <Button type="button" size="icon-xs" variant="ghost" className="size-5 shrink-0" aria-label="Remove reference" onClick={() => setReferenceText("")}>
            <X className="size-3" />
          </Button>
        </div>
      ) : null}
      <ChatAttachmentPreviews attachments={restoredAttachments} chatId={activeChatId} label="Restored attachments" className="px-1"
        onRemove={(id) => setRestoredAttachments((current) => current.filter((item) => item.id !== id))} />
      <ComposerReferenceChips references={references} onRemove={removeReference} />
      <div className={cn("composer-frame flex flex-col gap-1", composerFullscreen && "min-h-0 flex-1")}>
      <form
        ref={composerFormRef}
        aria-label={composerFullscreen ? "Full-screen composer" : undefined}
        data-composer-expanded={composerFullscreen || undefined}
        data-composer-rail={composerFullscreen && pendingFiles.length > 0 || undefined}
        data-composer-motion={composerMotion === (composerFullscreen ? "expand" : "collapse") ? composerMotion : undefined}
        onAnimationEnd={event => {
          if (event.target === event.currentTarget && (event.animationName === "composer-expand" || event.animationName === "composer-collapse"))
            setComposerMotion(null);
        }}
        onKeyDown={(event) => {
          if (!composerFullscreen || event.defaultPrevented || event.key !== "Escape" || composerIsComposing(event.nativeEvent)) return;
          event.preventDefault();
          event.stopPropagation();
          toggleComposerFullscreen();
        }}
        onBlur={event => { if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) dismissSlashMenu(); }}
        onSubmit={(e) => void send(e)}
        className={cn(
          "relative flex w-full flex-col justify-center gap-1.5 rounded-[1.25rem] bg-muted/20 p-1.5 ring-1 ring-inset ring-border/30 transition-[background-color,box-shadow] focus-within:bg-muted/25 focus-within:ring-border/45",
          composerFullscreen && "min-h-0 flex-1",
        )}
      >
          {composerCanExpand ? (
            <Button
              type="button"
              size="icon"
              variant="ghost"
              aria-label={composerFullscreen ? "Exit full-screen composer" : "Expand message composer"}
              title={composerFullscreen ? "Exit full-screen composer" : "Expand message composer"}
              aria-pressed={composerFullscreen}
              className="absolute right-2 top-2 z-20 size-11 text-muted-foreground pointer-fine:size-8"
              onMouseDown={(event) => event.preventDefault()}
              onClick={toggleComposerFullscreen}
            >
              {composerFullscreen ? <Minimize2 className="size-4" /> : <Fullscreen className="size-4" />}
            </Button>
          ) : null}
        {slashMenu ? (
          <div data-composer-picker="commands" className={activeComposerPickerClass}>
            <ComposerCommandPicker inputRef={slashSearchInputRef} scope={slashScope} query={slashMenu.query} rows={slashRows} index={selectedSlashIndex}
              onIndex={setSlashIndex} onSelect={selectSlashCommand}
              onQuery={query => { setSlashIndex(0); setSlashMenu(current => current ? { ...current, query } : current); }}
              onBack={slashMenu.path.length || slashMenu.query ? backSlashMenu : undefined}
              onKeyDown={event => { if (handleSlashKeyDown(event)) event.stopPropagation(); else if (event.key === "Enter" && !composerIsComposing(event.nativeEvent)) event.preventDefault(); }} />
          </div>
        ) : null}
        {referenceMenu ? (
          <div id="composer-reference-popover" data-composer-picker="references" className={activeComposerPickerClass}>
            <ReferencePicker id="composer-reference-list" optionIdPrefix="composer-reference"
              kind={referenceSearchKind} query={referenceSearchQuery} results={referenceResults}
              loading={referenceLoading} indexing={referenceIndexing} notice={referenceNotice} error={referenceError} retry={retryReferenceSearch}
              index={referenceIndex} onIndex={setReferenceIndex} onCategory={selectReferenceCategory}
              onSelect={reference=>void selectReference(reference)}
            />
          </div>
        ) : null}
        <input
          ref={fileInputRef}
          type="file"
          multiple
          className="hidden"
          onChange={(e) => {
            const selectedFiles = e.target.files;
            if (!selectedFiles?.length) return;
            if (selectedFiles.length > MAX_PENDING_FILES) {
              toast.error(`You can select up to ${MAX_PENDING_FILES} files at once`);
            }
            addPendingFiles(Array.from(selectedFiles).slice(0, MAX_PENDING_FILES));
          }}
        />
        {pendingFiles.length > 0 ? <div data-composer-attachment-rail className={cn("min-w-0", !composerFullscreen && composerCanExpand && "pr-11")} role="group" aria-label="Draft attachments">
        {composerFullscreen && <p className="mb-1 px-1 text-xs font-medium text-muted-foreground">Attachments <span className="tabular-nums">· {pendingFiles.length}</span></p>}
        <ChatAttachmentPreviews attachments={pendingFiles.filter((pending) => pending.fromQueue).map((pending) => pendingFileAttachment(pending))}
          label="Attachments from the queue" className="px-1 pt-1" onRemove={removePendingFile} stacked={composerFullscreen} />
        <ComposerPendingAttachments
          pendingFiles={pendingFiles} setActiveAttachment={setActiveAttachment}
          activeChatId={activeChatId} removePendingFile={removePendingFile}
          composerFullscreen={composerFullscreen}
        />
        </div> : null}
        <div data-composer-entry className={cn("flex w-full items-end gap-1", composerFullscreen && "grid min-h-0 flex-1 grid-cols-[auto_1fr_auto_auto] grid-rows-[minmax(0,1fr)_auto]")}>
          {voiceRecording || voiceState === "permission" || voiceState === "uploading" || voiceState === "transcribing" ? (
            <Button type="button" variant="ghost" size="icon" aria-label="Cancel voice input" className="size-11 shrink-0 self-end rounded-full sm:size-9" onClick={() => { if (!cancelVoiceWithUndo()) resetVoiceComposer(); }}>
              <X className="size-4" />
            </Button>
          ) : (
            <ComposerAddMenu onCommands={() => openSlashMenu(null)} onFiles={() => fileInputRef.current?.click()} onContext={() => {
                  const current = composerLiveText(textareaRef.current ? composerPlainText(textareaRef.current, "Message Metis…") : "", input);
                  const prefix = current && !/\s$/.test(current) ? `${current} ` : current;
                  const next = `${prefix}@`;
                  setInput(next);
                  setComposerSyncNonce((value) => value + 1);
                  dismissSlashMenu();
                  setReferenceMenu({ query: "", start: prefix.length, end: next.length });
                  setReferenceIndex(0);
                  referenceAutocompleteDismissedRef.current = null;
                  focusComposerAfterPicker(next.length);
                }} />
          )}
          <ComposerEditorField
          state={{
            composerFullscreen, input, composerSyncNonce, references, activeChatId, slashMenu,
            referenceMenu, slashRows, selectedSlashIndex, referenceIndex, referenceCategoriesVisible,
            referenceResults, voiceRecording, voiceState, voiceLiveTranscript, composerCanExpand,
          }}
          refs={{
            textareaRef, voiceInsertionRef, draftInputRef, activeChatIdRef, mobileKeyboardBaselineRef,
            stateRef, inputCommitTimerRef, voiceWaveformRef,
          }}
          actions={{
            setComposerOverflowing, handleComposerInputChange, rememberComposerCaret,
            updateComposerReferenceMenu, onComposerPaste, setComposerFocused, setMobileKeyboardInset,
            commitComposerParentState, handleSlashKeyDown, handleReferenceKeyDown, send,
          }}
        />
          <ComposerVoiceControls
          state={{
            composerFullscreen, activeChatId, voiceInputEnabled, voiceMaxDurationSeconds, voiceProvider,
            voiceModelId, voiceRealtime, voiceEndpoint, voiceConnectionId, voiceStopSignal,
            voiceCancelSignal, input, authenticatedOwner, incognito,
          }}
          actions={{
            setSettingsTab, setSettingsSectionRequest, setSettingsOpen, setVoiceRecording,
            setVoiceState, setVoiceLiveTranscript, handleVoiceWaveformLevelChange,
            handleComposerInputChange, setInput, setComposerSyncNonce,
          }}
          refs={{
            voiceInsertionRef, activeChatIdRef, voiceDictionaryOwnerRef, textareaRef,
            inputCommitTimerRef, draftInputRef, inputEpochRef, inputUpdatedAtRef,
          }}
        />
          <Button
            type={voiceRecording || (busy && !canSend) || voiceState === "permission" || voiceState === "uploading" || voiceState === "transcribing" ? "button" : "submit"}
            size="icon"
            disabled={voiceState === "permission" || voiceState === "uploading" || voiceState === "transcribing" ? true : !voiceRecording && (attachmentSendBlocked || (!canSend && !busy))}
            aria-label={voiceRecording ? "Stop recording" : attachmentSendBlocked ? "Waiting for attachments" : voiceState === "permission" || voiceState === "uploading" || voiceState === "transcribing" ? "Transcribing voice input" : busy && !canSend ? "Stop agent" : busy ? (/^\/btw(?:\s|$)/i.test(input.trimStart()) ? "Send into current run" : "Queue message") : "Send"}
            title={attachmentSendBlocked ? "Finish uploading or remove the unfinished attachment before sending" : undefined}
            className={cn("size-11 shrink-0 self-end rounded-full sm:size-9", composerFullscreen && "col-start-4 row-start-2")}
            onClick={
              voiceRecording
                ? () => setVoiceStopSignal((current) => current + 1)
                : busy && !canSend
                  ? () => void stopAgent()
                  : undefined
            }
          >
            {voiceState === "permission" || voiceState === "uploading" || voiceState === "transcribing" ? (
              <LoaderCircle className="size-4 animate-spin" />
            ) : voiceRecording || (busy && !canSend) ? (
              <Square className="size-3.5 fill-current" />
            ) : (
              <ArrowUp className="size-4" />
            )}
          </Button>
        </div>
      </form>
      <ComposerControlsFooter
          state={{
            modelsLoaded, selectedMode, modes, runtimeMode, projectModelLock, selectedModelLabel,
            selectedModel, selectedAttrs, modelMenuOpen, modelId, modelParams, modelOptionLock, activeChatId,
            contextReady, contextUsed, contextBudget, contextEstimated, latestUsage,
            contextSelection, contextCompacting, selectedUsage, selectedUsageProviderName,
          }}
          actions={{
            selectMode, selectRuntimeMode, setModelMenuOpen, setModelSearch, setModelSearchOpen,
            setModelProviderFilter, renderModelDropdownContent, applyModelParams,
          }}
        />
      </div>
    </div>
  );


 function queuedCountForChat(chatId: string) {
  return activeChatId === chatId && queuedState.chatId === chatId
    ? queuedState.messages.length
    : chats.find(chat => chat.id === chatId)?.queuedMessageCount || 0;
 }

 function renderProjectAgentActions(agent: ProjectAgent, agents: ProjectAgent[], showQueueCount = true) {
  return <>{showQueueCount ? <SidebarQueuedCount count={queuedCountForChat(agent.chatId)}/> : null}<ProjectAgentActions agent={agent} agents={agents} pinned={chats.find(chat => chat.id === agent.chatId)?.pinned} onTogglePin={() => void updateChatFlags(agent.chatId, { pinned: !chats.find(chat => chat.id === agent.chatId)?.pinned })} onViewLogs={() => void openChatLogs(agent.chatId)} onArchived={() => { chatCacheRef.current.delete(agent.chatId); if (activeChatIdRef.current === agent.chatId) openProjectHome(agent.projectId); void loadChats(); }}/></>
 }

 function moveChatToProject(...args: Parameters<ReturnType<typeof createChatManagementActions>["moveChatToProject"]>) {
    return getChatManagementActions().moveChatToProject(...args);
  }

 function openProjectHome(...args: Parameters<ReturnType<typeof createShellRouteActions>["openProjectHome"]>) {
    return getShellRouteActions().openProjectHome(...args);
  }

 const sidebar = (mobile = false) => (
    <div className="flex h-full min-w-0 flex-col overflow-hidden">
      <div
        className={cn(
          "relative z-10 shrink-0 items-center justify-center px-3 pb-2 pt-6",
          mobile ? "flex md:hidden" : "hidden md:flex",
        )}
        aria-label="Metis"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/hand-left.png"
          alt=""
          aria-hidden="true"
          className="absolute left-0 z-10 h-9 w-auto max-w-[5rem] object-contain"
        />
        <span role="img" aria-label="Metis" className="metis-wordmark relative z-20 shrink-0 text-foreground/90" />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/hand-right.png"
          alt=""
          aria-hidden="true"
          className="absolute right-0 z-10 h-9 w-auto max-w-[5rem] object-contain"
        />
      </div>
      <SidebarNavigationHeader
          state={{
            isDraft, calendarOpen, notesOpen, automationsOpen, projectHomeId, sidebarProjectId,
            sidebarProjects, isMacPlatform,
          }}
          actions={{
            openDraft, setCommandPaletteOpen, setAccountView, setNotesOpen,
            setAutomationsOpen, setWorkspaceOpen, navigateChat, openCalendar, persistActiveSnapshot,
            setActiveChatId, setProjectHomeId, setFocusedAutomationId,
          }}
          refs={{
            activeChatIdRef,
          }}
        />
      <SidebarChatTree
          state={{
            chatsLoaded, projectActivity, chats, unreadChatIds, activeChatId, busy, pendingQuestion,
            pendingApproval, documentVisible, calendarOpen, notesOpen, automationsOpen, projectHomeId,
            sidebarProjectId, sidebarProjects, projectChatAgents, isAgentChat, runningChatIds,
            authenticatedOwner, activeChatIncognito, chatBarSubagents, selectedSubagent,
            childCursors, childRunByChatId, chatsNextCursor, chatsLoadingMore, chatsLoading, chatsError,
          }}
          actions={{
            renderProjectAgentActions, prefetchChat, loadChat, queuedCountForChat, updateChatFlags,
            persistActiveSnapshot, setActiveChatId, setProjectHomeId, setAccountView,
            setFocusedAutomationId, setNotesOpen, setWorkspaceOpen, setMobileNavOpen,
            setAutomationSourceChat, setAutomationsOpen, navigateChat, moveChatToProject, openRename,
            openChatLogs, setDeleteTarget, setActiveSubagent, openDraft, openProjectHome,
            setSidebarAllProjects, setDraftProjectId, loadMoreChats, loadChildren, loadChats,
          }}
          refs={{
            activeChatIdRef, draftProjectIdRef,
          }}
        />

      <div className="shrink-0 p-2" data-onboarding-target="settings">
        <AccountMenu profile={accountProfile} username={username} updateAvailable={settingsUpdateAvailable} unreadCount={unreadNotifications} onNotifications={() => openAccountPage("notifications")}
          sleepMode={sleepMode} sleepModeSaving={sleepModeSaving}
          onSleepModeChange={async enabled => {
            if (!await setSleepMode(enabled)) toast.error("Could not save sleep mode. Try again.");
          }}
          onSettings={() => openAccountPage("settings")}
          mobile={isMobileSettings}
          onReplayOnboarding={replayOnboarding ? () => { setMobileNavOpen(false); replayOnboarding(); } : undefined}
          onAgentHub={() => openAccountPage("agent-hub")}
          onProfile={() => openAccountPage("profile")}
          onUsage={() => openAccountPage("usage")}
          onLogout={() => void logout()} />
      </div>
    </div>
  );

   useReadMaintenanceStatus(() => ({
    setMaintenanceState, isHostAdmin: Boolean(status?.isHostAdmin),
  }), [status?.isHostAdmin]);

   useReadSetupStatus(() => ({
    setSetupStatus,
  }), []);

   useLoadSidebarProjects(() => ({
    authed, setSidebarProjects,
  }), [authed]);

 if (maintenanceState?.active) {
   return <MaintenanceScreen reason={maintenanceState.reason} logs={maintenanceState.logs} />;
 }

 if (setupStatus?.needed && !setupStatus.hasUsers) {
   return (
     <SetupWizard
       open
       hasUsers={false}
       onFinished={() => {
         setSetupStatus({ needed: false, hasUsers: true });
         window.location.reload();
       }}
     />
   );
 }

 if (authed === null || setupStatus === null) {
    return (
      <main className="flex min-h-dvh items-center justify-center text-sm text-muted-foreground">
        …
      </main>
    );
  }

 if (setupStatus.needed && authed) {
   return (
     <SetupWizard
       open
       hasUsers={setupStatus.hasUsers}
       onFinished={() => {
         setSetupStatus({ needed: false, hasUsers: true });
         window.location.reload();
       }}
     />
   );
 }

  if (!authed) return <SignInScreen initialUsername={username} onSignedIn={refreshStatus}/>;

  const settingsPanel = <ShellSettingsPanel
    state={{
      settingsOpen, isMobileSettings, settingsTab, settingsSectionRequest, memories, soundCuesEnabled,
      voiceInputEnabled, voiceMaxDurationSeconds, voiceProvider, voiceModelId, voiceRealtime,
      voiceEndpoint, browserEnabled, browserRealtime, browserFps, browserDefaultViewport,
      compressionEnabled, compressionMode, compressionToolResults, compressionChatHistory, models,
      favoriteModelKeys, subagentModelEnabled, subagentModelId, subagentModelParams, finishSound,
      planUsageSnapshot, status,
    }}
    actions={{
      setSettingsOpen, setSettingsTab, setSettingsSectionRequest, setSoundCuesEnabled, saveVoiceApiKey,
      updateVoiceInputSettings, updateBrowserSettings, updateCompressionSettings, toggleFavoriteModel,
      updateSubagentModelEnabled, updateSubagentModelId, updateSubagentModelParams, setFinishSound,
      playFinishSound, loadMemories, setMemories, loadChats, loadChat, refreshPlanUsage, loadModels, loadModes,
    }}
  />;
  const browserPanel = <BrowserWorkspacePanel browserState={browserState} browserCommands={browserCommands} workspaceOpen={workspaceOpen} activeChatId={activeChatId} updateBrowserSettings={updateBrowserSettings} workspaceWidthInput={workspaceWidthInput} setWorkspaceWidthInput={setWorkspaceWidthInput} applyWorkspaceWidth={applyWorkspaceWidth} workspaceWidth={workspaceWidth} />;


  return (
    <InternalLinkPreviewChat.Provider value={activeChatId}>
    <FieldDictationContext.Provider value={{ chatId: activeChatId, enabled: voiceInputEnabled, provider: voiceProvider, modelId: voiceModelId, realtime: voiceRealtime, endpoint: voiceEndpoint, connectionId: voiceConnectionId, maxDurationSeconds: voiceMaxDurationSeconds, onOpenSettings: () => { setSettingsTab("general"); setSettingsSectionRequest("settings-voice-input"); setSettingsOpen(true); } }}>
    <FileWorkspaceContext.Provider value={incognito ? null : { chatId: activeChatId, open: createWorkspace }}>
    <div
      className="metis-shell flex h-dvh overflow-hidden bg-background"
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchCancel={() => { swipeRef.current = null; }}
      onTouchEnd={handleTouchEnd}
    >
      <DesktopFileDrop />
      <ShellDocumentConversion
          documentConversion={documentConversion} setDocumentConversion={setDocumentConversion}
          activeChatIdRef={activeChatIdRef} stateRef={stateRef} chatCacheRef={chatCacheRef}
        />
      {status?.userId ? <ClientOnboarding key={status.userId} userId={status.userId} username={status.username || username}
        hasProvider={Boolean(status.providers?.some(provider=>provider.enabled&&provider.hasSecret))}
        replay={onboardingReplayOwner===authenticatedOwner}
        onReplayClose={()=>setOnboardingReplayOwner(null)}
        onPairDevice={()=>{setSettingsTab("devices");setSettingsSectionRequest("settings-remote-clients");openAccountPage("settings");}}
        /> : null}
      <UploadTray />
      {status?.isHostAdmin ? <UpdateCompleteDialog key={status.userId} /> : null}
      <UpdateStatusProbe
        isHostAdmin={Boolean(status?.isHostAdmin)}
        onUpdateAvailableChange={setSettingsUpdateAvailable}
      />
      <ShellCommandPalette
          state={{
            commandPaletteOpen,
          }}
          actions={{
            setCommandPaletteOpen, openDraft, openSearchResult, setWorkspaceOpen, setAccountView,
            setNotesOpen, setFocusedNoteId, setMobileNavOpen, navigateChat, openProjectHome,
            loadMemories, setSettingsOpen, refreshStatus, toggleWorkspace, setModelMenuOpen,
            toggleDesktopSidebar, exportCurrentChat,
          }}
        />
      <TranscriptFind
          findOpen={findOpen} findInputRef={findInputRef} findQuery={findQuery}
          setFindQuery={setFindQuery} setFindMatchIndex={setFindMatchIndex}
          findMatchCount={findMatchCount} findMatchIndex={findMatchIndex} setFindOpen={setFindOpen}
        />
      {desktopSidebarMounted ? (
        <aside
          className={cn(
            "relative hidden shrink-0 overflow-hidden border-r border-border/40 transition-[width] duration-200 md:block",
            desktopSidebarOpen ? "sidebar-panel-enter" : "sidebar-panel-exit",
          )}
          style={{ width: desktopSidebarOpen ? `${sidebarWidth}px` : "0px" }}
        >
          {sidebar()}
          <SidebarResizeHandle
            width={sidebarWidth}
            onWidthChange={setSidebarWidth}
          />
        </aside>
      ) : null}

      <div className="md:hidden">
        <button
          type="button"
          aria-label="Close sidebar"
          tabIndex={mobileNavOpen ? 0 : -1}
          className={cn(
            "fixed inset-0 z-30 bg-black/20 transition-opacity duration-200",
            mobileNavOpen ? "pointer-events-auto opacity-100" : "pointer-events-none opacity-0",
          )}
          onClick={() => setMobileNavOpen(false)}
        />
        <aside
          aria-label="Chats sidebar"
          className={cn(
            "fixed inset-y-0 left-0 z-40 w-[min(20rem,calc(100vw-2.75rem))] border-r border-border/40 bg-popover shadow-2xl transition-transform duration-200 ease-out",
            mobileNavOpen ? "visible translate-x-0" : "invisible -translate-x-full",
          )}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchCancel={() => { swipeRef.current = null; }}
          onTouchEnd={handleTouchEnd}
        >
          {sidebar(true)}
        </aside>
      </div>

      <ChatFileDropZone
        enabled={!accountView && !calendarOpen && !notesOpen && !automationsOpen && !projectHomeId && !settingsOpen && !providerSetupRequired && !loadingChatId}
        onFiles={addPendingFiles}
        className="relative flex min-h-0 min-w-0 flex-1 flex-col">
        {accountView && (!settingsOpen || isMobileSettings) ? <AccountPanel view={accountView} onClose={() => setAccountView(null)} onOpenNav={() => setMobileNavOpen(true)} profile={accountProfile} onProfileChange={setAccountProfile} profileError={accountProfileError} onRetry={retryAccountProfile} onNotificationsChanged={() => void refreshNotificationInbox()} onOpenProject={(id) => {setAccountView(null);openProjectHome(id);}} onOpenChat={(id)=>{setAccountView(null);void loadChat(id);}}>
          {accountView === "agent-hub" ? <AgentHub key={linkedSkillId || "agent-hub"} initialSkillId={linkedSkillId} isHostAdmin={Boolean(status?.isHostAdmin)} onModesChanged={() => void loadModes()} onTrySkill={(skill) => {
        setAccountView(null); setNotesOpen(false); setAutomationsOpen(false); setProjectHomeId(null);
        if (skill.id === DEEP_RESEARCH_MODE_ID) { void selectMode(DEEP_RESEARCH_MODE_ID).catch(() => toast.error("Could not save agent mode")); return; }
        setInput(current => [current.trim(), skill.id === "skill-creator" ? "Use the skill-creator skill to help me create a new skill. " : "Use the " + skill.title + " skill. "].filter(Boolean).join("\n\n"));
        setComposerSyncNonce(current => current + 1);
      }} /> : accountView === "settings" ? settingsPanel : null}
        </AccountPanel> : calendarOpen ? <CalendarWorkspace userId={status?.userId} onOpenSidebar={() => setMobileNavOpen(true)} onToggleSidebar={toggleDesktopSidebar} sidebarOpen={desktopSidebarOpen}/> : <>
        {/* Thin top bar */}
        <ShellChatHeader
          actions={{
            setMobileNavOpen, toggleDesktopSidebar, setMobileModelMenuOpen, setModelSearch,
            setModelSearchOpen, setModelProviderFilter, renderModelDropdownContent, setWorkspaceTab,
            setWorkspaceMounted, setWorkspaceOpen, openShareDialog, toggleIncognito, toggleWorkspace,
            openParentChat: id => { void loadChat(id); },
          }}
          state={{
            desktopSidebarOpen, notesOpen, automationsOpen, projectHomeId, isAgentChat, modelsLoaded,
            projectModelLock, selectedModelLabel, selectedModel, mobileModelMenuOpen, modelId,
            sidebarProjects, activeChatId, activeProjectId, chatTitle, parentChat, isDraft, isEmpty,
            activeChatIncognito, shareBusy, incognito, workspaceOpen,
          }}
        />

        {!notesOpen && !automationsOpen && !projectHomeId && !loadingChatId && activeChatId ? (
          <ChatTodoBar key={activeChatId} chatId={activeChatId} messages={messages} reverting={reverting} />
        ) : null}

        {/* Messages / empty */}
        <div
          key={paneKey}
          className={cn(
            "relative flex min-h-0 flex-1 flex-col",
            isEmpty && !notesOpen && !automationsOpen && !projectHomeId && !loadingChatId &&
              (queuedMessages.length ? "justify-end pb-10 sm:pb-8" : "justify-center pb-[10svh] sm:pb-8"),
          )}
        >
        {!notesOpen && !automationsOpen && !projectHomeId && activeChatId ? <NotesVoid chatId={activeChatId} pinnedOnly compact projectId={chats.find((chat) => chat.id === activeChatId)?.projectId ?? null} /> : null}
        {projectHomeId && !notesOpen && !automationsOpen ? (
          <ProjectHome
            key={projectHomeId}
            projectId={projectHomeId}
            onOpenChat={(chatId) => void loadChat(chatId)}
            onNewChat={(projectId) => openDraft({ projectId })}
            onAttachFile={(file) => void attachProjectFileToNextChat(projectHomeId, file)}
            onOpenNotes={(noteId) => {
              suppressNotesRouteRef.current = false;
              setAccountView(null);
              setAutomationsOpen(false);
              setWorkspaceOpen(false);
              setWorkspaceFullscreen(false);
              setMobileNavOpen(false);
              setNotesOpen(true);
              setFocusedNoteId(noteId ?? null);
              navigateChat("notes");
            }}
          onDeleted={() => {
           setProjectHomeId(null);
           setDraftProjectId(null);
           draftProjectIdRef.current = null;
           openDraft({ projectId: null });
          }}
          />
        ) : automationsOpen ? (
          <div className="h-full min-h-0 flex-1 overflow-hidden">
            <AutomationsPanel
              modes={modes}
              models={models}
              favoriteModelKeys={favoriteModelKeys}
              onToggleFavoriteModel={toggleFavoriteModel}
              onOpenChat={(chatId) => void loadChat(chatId)}
              highlightId={focusedAutomationId}
              createFromChat={automationSourceChat}
              onCreateFromChatHandled={clearAutomationSourceChat}
            />
          </div>
        ) : notesOpen ? (
          <div data-onboarding-target="notebooks" className="h-full min-h-0 flex-1 overflow-hidden">
            <NotesWorkspace focusNoteId={focusedNoteId} initialProjectId={projectHomeId ?? (activeChatId ? chats.find((chat) => chat.id === activeChatId)?.projectId ?? null : draftProjectId ?? null)} />
          </div>
        ) : loadingChatId ? (
          <ChatLoadingSkeleton />
        ) : isEmpty ? (
          <div
            className={cn(
              "flex shrink-0 flex-col items-center px-4",
            )}
          >
            <h2 className={cn(
              "text-center text-[28px] font-semibold leading-tight tracking-[-0.035em] text-foreground/95 sm:text-3xl",
              incognito ? "mb-8" : "mb-5",
            )}>
              {greeting}
            </h2>
            {incognito ? (
              <p className="mb-8 max-w-md animate-in fade-in slide-in-from-top-1 text-center text-sm leading-relaxed text-muted-foreground duration-500">
                Incognito mode is active. This chat is temporary and won&apos;t use or save your personal context.
              </p>
            ) : null}
          </div>
        ) : (
          <>
            <div
              ref={messagesScrollRef}
              inert={composerFullscreen || undefined}
              className="min-h-0 flex-1 overflow-y-auto [overflow-anchor:none]"
              onMouseUp={() => {
                const selection = window.getSelection();
                const text = selection?.toString().trim() || "";
                const node = selection?.anchorNode;
                if (!text || !node || !messagesScrollRef.current?.contains(node)) {
                  setSelectionAction(null);
                  return;
                }
                const range = selection?.getRangeAt(0);
                const rect = range?.getBoundingClientRect();
                if (rect) setSelectionAction({ text, x: rect.left, y: Math.max(8, rect.top - 38) });
              }}
            >
              <div
                className="mx-auto w-full max-w-2xl space-y-4 px-3 pt-4 sm:space-y-6 sm:px-6 sm:pt-6"
                style={{ paddingBottom: Math.max(172, composerHeight + 40) }}
              >
                {recoveryStatus === "needs_attention" ? (
                  <div className={cn(
                    "flex items-center justify-between gap-3 rounded-lg border px-3 py-2 text-xs",
                    "border-amber-400/30 bg-amber-400/10 text-amber-200",
                  )}>
                    <span>
                      The last run was interrupted by a restart. Resume it, or dismiss and continue.
                    </span>
                    <div className="flex shrink-0 items-center gap-1">
                      {recoveryJobId && recoveryCanResume && !busy ? (
                        <Button type="button" size="xs" variant="outline" onClick={() => void resumeInterruptedRun()}>
                          Resume
                        </Button>
                      ) : null}
                      <Button type="button" size="xs" variant="ghost" onClick={() => void dismissInterruptedRun()}>
                        Dismiss
                      </Button>
                    </div>
                  </div>
                ) : null}
                <div ref={earlierMessagesSentinelRef} className="h-px" aria-hidden="true" />
                {hasEarlierMessages || loadingEarlierMessages || hiddenTranscriptCount > 0 ? (
                  <div className="flex min-h-8 items-center justify-center gap-2 text-xs text-muted-foreground" role="status" aria-live="polite">
                    {loadingEarlierMessages ? (
                      <><LoaderCircle className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" /><span>Loading older messages…</span></>
                    ) : hasEarlierMessages ? (
                      <button type="button" className="min-h-8 px-2 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => {
                        userDetachedFromBottomRef.current = true;
                        stickToBottomRef.current = false;
                        expandFromBottomRef.current = messagesScrollRef.current ? messagesScrollRef.current.scrollHeight - messagesScrollRef.current.scrollTop - messagesScrollRef.current.clientHeight : 0;
                        setShowScrollDown(true);
                        void loadEarlierMessagesRef.current();
                      }}>{earlierMessagesError ? "Could not load older messages · Retry" : "Scroll up or load older messages"}</button>
                    ) : <span>Scroll up for older messages</span>}
                  </div>
                ) : null}
                <TranscriptMessageList
          state={{
            transcriptMessages, projectChatAgents, chats, activeChatId, highlightedMessageId,
            messageProjectMembers, editingMessageId, editValue, busy, reverting, expandedUserMessages,
            fullyExpandedUserMessages, researchTrackByTool, liveMessageMotion, workspaces,
            remoteHostnames, composerEditedMessage, canForkCurrentChat, input, replyModifierHeld, models,
          }}
          actions={{
            loadChat, setMessages, setEditValue, cancelEditing, submitEdit, expandUserMessage,
            jumpToChatQuote, isResearchRunning, transcriptModelLabel, openTranscriptDiff,
            setActiveSubagent, setActiveRawTool, openTranscriptWorkspace, buildPlan,
            setActiveAttachment, requestFork: chatFork.requestFork, setInput, setComposerSyncNonce, retryMessage,
            startEditing, setRevertTarget,
          }}
          refs={{
            activeChatIdRef, editTextareaRef, textareaRef,
          }}
        />
                {activeChatIsRunning && providerWaitingChatId !== activeChatId && (!latestAssistantHasRunningTool || Boolean(latestAssistantPreparingTool) || Boolean(latestAssistantSubagentWait)) ? (
                  <div
                    className="flex min-w-0 items-center gap-2 px-1 text-xs text-muted-foreground md:hidden"
                    role="status"
                    aria-label="Agent running"
                  >
                    <AgentActivity chatId={activeChatId} activityKey={latestAssistantSubagentWait ? `${activeChatId}:${latestAssistantSubagentWait.key}` : `${activeChatId}:${latestAssistantMessage?.content.length}:${latestAssistantMessage?.thinking?.length}:${latestAssistantMessage?.parts?.length}`} label={latestAssistantSubagentWait?.label || liveStatus || undefined} tool={latestAssistantSubagentWait ? undefined : latestAssistantPreparingTool}/>
                  </div>
                ) : null}
                {pendingApproval ? (
                  <div className="mb-4">
                    <ApprovalPanel
                      approval={pendingApproval}
                      disabled={resolvingApprovals.has(pendingApproval.id)}
                      onDecision={(decision) => void submitApprovalDecision(decision)}
                    />
                  </div>
                ) : null}
                {pendingQuestion ? (
                  <QuestionForm
                    key={pendingQuestion.questionId}
                    form={pendingQuestion} chatId={activeChatId ?? undefined} answers={questionAnswers}
                    custom={questionCustom} customActive={questionCustomActive}
                    disabled={answeringQuestion} error={questionError} fieldErrors={questionFieldErrors}
                    onAnswersChange={(next) => { setQuestionAnswers(next); setQuestionError(null); setQuestionFieldErrors({}); }}
                    onCustomChange={(next) => { setQuestionCustom(next); setQuestionError(null); setQuestionFieldErrors({}); }}
                    onCustomActiveChange={setQuestionCustomActive}
                    onSubmit={(result) => void submitQuestionAnswers(result)}
                    onCancel={() => void cancelPendingQuestion()}
                  />
                ) : null}
                <div ref={bottomRef} />
              </div>
            </div>

            {selectionAction && !composerFullscreen ? (
              <Button
                type="button"
                size="icon-sm"
                variant="secondary"
                aria-label="Reference selected text"
                title="Reference selected text"
                onClick={() => {
                  setReferenceText(selectionAction.text);
                  setSelectionAction(null);
                  window.getSelection()?.removeAllRanges();
                  textareaRef.current?.focus();
                }}
                style={{ position: "fixed", left: selectionAction.x, top: selectionAction.y, zIndex: 60 }}
                className="size-8 rounded-full border border-primary/30 bg-background shadow-lg"
              >
                <Reply className="size-3.5" />
              </Button>
            ) : null}
          </>
        )}
        {/* One composer instance: incoming messages must not remount the editor. */}
        <ChatComposerDock
          state={{
            notesOpen, automationsOpen, projectHomeId, loadingChatId, composerFullscreen, isEmpty,
            composerFocused, mobileKeyboardInset, showScrollDown, hasCurrentAttention,
            activeChatIsRunning, providerWaitingChatId, activeChatId, latestAssistantHasRunningTool,
            latestAssistantPreparingTool, latestAssistantSubagentWait, latestAssistantMessage, liveStatus, runningSubagents,
            subagentsExpanded, selectedSubagent, childRunByChatId, cancellingSubagent,
            composerEditedMessage, composerEditedFiles, providerWaitRevision, chats, composer,
          }}
          refs={{
            composerContainerRef,
          }}
          actions={{
            scrollMessagesToBottom, setSubagentsExpanded, setActiveSubagent, cancelSubagent,
            handleProviderWaitingChange, refreshActiveChatFromServer, loadChats,
          }}
        />
        </div>
        </>}
      </ChatFileDropZone>
      {settingsOpen && !isMobileSettings ? <SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen}>{settingsPanel}</SettingsDialog> : null}
      {goalCommandEditor ? <ChatGoalCommandDialog initialGoal={goalCommandEditor.initialGoal}
        onDismiss={() => dismissComposerGoal()}
        onApply={async goal => {
          const chatId = await saveComposerGoal(goal, goalCommandEditor.chatId, [...chatGoalReferences, ...referencesRef.current]);
          dismissComposerGoal(chatId);
          toast.success(goal ? "Chat goal saved" : "Chat goal cleared");
        }} /> : null}

      {!accountView && !notesOpen && !automationsOpen && workspaceMounted && workspaceFullscreen ? (
        <div className="fixed inset-0 z-40 bg-background/55" aria-hidden="true" />
      ) : null}
      {!accountView && !notesOpen && !automationsOpen && workspaceMounted ? (
        <aside data-onboarding-target="tools" data-workspace-document-find
          className={cn(
            "workspace-surface relative flex min-h-0 w-full shrink-0 flex-col overflow-hidden border-l border-border/55 bg-background",
            !workspaceFullscreen && "max-md:absolute max-md:inset-0 max-md:z-30 max-md:!w-full",
            !workspaceFullscreen && (workspaceTab === "browser" || workspaceTab === "desktops" || workspaceTab === "team" || workspaceTab === "memory" || workspaceTab === "notes") && "max-xl:absolute max-xl:inset-0 max-xl:z-40 max-xl:!w-full max-xl:border-l-0",
            workspaceFullscreen && "fixed inset-[1%] z-50 !w-auto rounded-lg border border-border/70 shadow-xl",
            workspaceOpen ? "workspace-panel-enter" : "workspace-panel-exit",
          )}
          style={workspaceFullscreen ? undefined : {
            width: `min(100%, ${displayedWorkspaceWidth}px)`,
          }}
        >
          {workspaceFullscreen ? null : (
            <WorkspaceResizeHandle
              width={workspaceWidth}
              onWidthChange={(width) => {
                const expandingPastFit = typeof window !== "undefined"
                  && desktopSidebarOpen
                  && workspaceOpen
                  && !workspaceFullscreen
                  && workspaceCrowdsSidebar(window.innerWidth, sidebarWidth, width);
                applyWorkspaceWidth(width, { unpinSidebar: expandingPastFit });
              }}
            />
          )}
          <WorkspacePanelHeader
          workspaceCommandTabs={workspaceCommandTabs} workspaceTab={workspaceTab}
          openWorkspaceTab={openWorkspaceTab} activeWorkspace={activeWorkspace}
          creatingWorkspace={creatingWorkspace} incognito={incognito} loadingChatId={loadingChatId}
          createWorkspaceFromComposer={createWorkspaceFromComposer}
          workspaceFullscreen={workspaceFullscreen} setWorkspaceFullscreen={setWorkspaceFullscreen}
          setWorkspaceOpen={setWorkspaceOpen}
        />
          <div className={cn("flex min-h-0 flex-1 flex-col gap-2 overflow-hidden", (workspaceTab === "team" || workspaceTab === "notes") ? "p-0" : "p-2.5", (workspaceTab === "browser" || workspaceTab === "desktops") && "max-sm:p-1.5")}>
            <WorkspaceNotesPanel key={activeChatId || "draft"} active={workspaceOpen && workspaceTab === "notes" && loadingChatId === null} projectId={activeChatId ? chats.find(chat => chat.id === activeChatId)?.projectId ?? null : draftProjectId ?? null} />
            {loadingChatId !== null && loadingChatId === activeChatId ? (
              <WorkspaceLoadingSkeleton />
            ) : workspaceTab === "notes" ? null : workspaceTab === "memory" ? (
              activeChatId ? <WorkspaceMemoryPanel key={activeChatId} chatId={activeChatId} label={isAgentChat ? "Agent Memory" : "Chat Memory"}/> : <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">Open a chat to view its memories.</div>
            ) : workspaceTab === "team" ? (
              isAgentChat && activeProjectId && activeChatId ? <ProjectTeamWorkspace key={activeProjectId} projectId={activeProjectId} chatId={activeChatId} onOpenChat={(chatId) => { void loadChat(chatId).then(() => { if (activeChatIdRef.current === chatId) { setWorkspaceTab("team"); setWorkspaceMounted(true); setWorkspaceOpen(true); } }); }} /> : <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">Open an agent chat to view its team.</div>
            ) : workspaceTab === "desktops" ? (
              <WorkspaceDesktopsPanel active={workspaceOpen && !accountView} agentClientId={desktopAgentClientId} agentActive={desktopAgentActive} activityTimestamp={desktopActivityTimestamp}
                onOpenDevices={() => { setSettingsTab("devices"); openAccountPage("settings"); }} />
            ) : workspaceTab === "browser" ? (
              browserPanel
            ) : workspaceTab === "monitor" ? (
              <div className="min-h-0 flex-1 overflow-y-auto pr-1"><ServerMonitor /></div>
            ) : workspaceTab === "terminal" ? (
              <WorkspaceTerminalPane
          terminalTabs={terminalTabs} activeTerminalTabId={activeTerminalTabId}
          selectTerminalTab={selectTerminalTab} closeTerminalTab={closeTerminalTab}
          openTerminalTab={openTerminalTab} setTerminalTabs={setTerminalTabs}
        />
            ) : workspaceTab === "files" ? (
              <RemoteFileEditor cwd={remoteFileCwd} onCwdChange={setRemoteFileCwd} fileRequest={workspaceFileRequest} onOpenPathChange={setWorkspaceOpenFile} />
            ) : !activeWorkspace ? (
              <div className="flex min-h-0 flex-1 items-center justify-center px-6 text-center">
                <div className="max-w-64 space-y-1.5">
                  <p className="text-sm font-medium text-foreground/80">
                    {workspaceTab === "plan" ? "No plans yet" : workspaceTab === "canvas" ? "No canvas yet" : "Nothing selected"}
                  </p>
                  <p className="text-xs leading-relaxed text-muted-foreground">
                    {workspaceTab === "plan"
                      ? "Create a plan with + or open a text file here."
                      : workspaceTab === "canvas"
                        ? "Create a canvas with + or open a text file here."
                        : "Choose another workspace tab."}
                  </p>
                </div>
              </div>
            ) : activeWorkspace.type === "plan" ? (
              <PlanWorkspacePane
          state={{
            busy, reverting, activeWorkspace, runningSubagents, selectedSubagent, childRunByChatId,
            cancellingSubagent, workspaceSpellcheck, activeChatId, workspaces,
          }}
          actions={{
            buildPlan, setActiveSubagent, cancelSubagent, updateWorkspaceDraft, copyWorkspaceRaw,
            setActiveWorkspaceId, setWorkspaceTab, setWorkspaceSpellcheck, chooseWorkspaceConversion,
            focusWorkspaceTitle, duplicateWorkspace, deleteWorkspace,
          }}
        />
            ) : (
              <CanvasWorkspacePane
          state={{
            activeWorkspace, workspaceSpellcheck, activeChatId, workspaces,
          }}
          actions={{
            updateWorkspaceDraft, copyWorkspaceRaw, setActiveWorkspaceId, setWorkspaceTab,
            setWorkspaceSpellcheck, chooseWorkspaceConversion, focusWorkspaceTitle, duplicateWorkspace,
            deleteWorkspace,
          }}
        />
            )}
          </div>
        </aside>
      ) : null}

      <ChatLogDialog
          chatLogsOpen={chatLogsOpen} setChatLogsOpen={setChatLogsOpen}
          setChatLogsChatId={setChatLogsChatId} chatLogsChatId={chatLogsChatId}
          chatLogsCategory={chatLogsCategory} setChatLogsCategory={setChatLogsCategory}
          chatLogsLoading={chatLogsLoading} chatLogs={chatLogs}
        />

      <ShellProviderSetupDialog
          providerSetupOpen={providerSetupOpen} setProviderSetupOpen={setProviderSetupOpen}
          refreshStatus={refreshStatus} loadModels={loadModels} openDraft={openDraft}
          textareaRef={textareaRef}
        />

      <ChatShareDialog
          state={{
            shareOpen, shareData, sharePanelTab, shareBusy, publicBaseUrl, shareError, shareDraft,
            activeChatId, excludedDraftNotes,
          }}
          actions={{
            setShareOpen, setSharePanelTab, toggleShareContent, updateShare, setShareDraft,
            setExcludedDraftNotes, openShareDialog,
          }}
          refs={{
            activeChatIdRef,
          }}
        />

      <TranscriptDetailDialogs
          state={{
            activeDiff, activeRawTool, activeAttachment, selectedSubagent, authed, incognito,
            activeChatId, activeChatIncognito, status, cancellingSubagent, desktopSidebarOpen, sidebarWidth,
          }}
          actions={{
            setActiveDiff, setActiveRawTool, setActiveAttachment, setActiveSubagent, loadChat,
            cancelSubagent,
          }}
          refs={{
            stateRef,
          }}
        />

      <ChatForkDialog fork={chatFork} />

      <ChatRevertDialogs
          manualCleanupTools={manualCleanupTools} setManualCleanupTools={setManualCleanupTools}
          remoteHostnames={remoteHostnames} revertTarget={revertTarget} reverting={reverting}
          setRevertTarget={setRevertTarget} confirmRevert={confirmRevert}
        />

      <ChatManagementDialogs
          renameOpen={renameOpen} setRenameOpen={setRenameOpen} renameValue={renameValue}
          setRenameValue={setRenameValue} submitRename={submitRename}
          renameAgentTitleLocked={renameAgentTitleLocked}
          setRenameAgentTitleLocked={setRenameAgentTitleLocked} deleteTarget={deleteTarget}
          deletingChat={deletingChat} setDeleteTarget={setDeleteTarget} removeChat={removeChat}
        />
    </div>
    </FileWorkspaceContext.Provider>
    </FieldDictationContext.Provider>
    </InternalLinkPreviewChat.Provider>
  );
}

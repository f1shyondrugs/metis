import { readFileSync } from "node:fs";
import ts from "typescript";

const root = new URL("../../", import.meta.url);
const shellPath = "features/app-shell/app-shell.tsx";

// The shell is now composition. Legacy source assertions span its feature modules.
const featurePaths = [
  "features/app-shell/shell-route-views.tsx",
  "features/workspace/tool-panel-lazy.tsx",
  "features/chat/transcript/active-tool-state.ts",
  "features/account/account-shell-contract.ts",
  "features/chat/session/chat-preference-contract.ts",
  "features/app-shell/shell-layout-contract.ts",
  "features/chat/session/share-content-options.ts",
  "features/chat/composer/composer-attachment-limit.ts",
  "features/chat/composer/pending-attachment-strip.tsx",
  "features/chat/composer/composer-editor-field.tsx",
  "features/chat/composer/composer-voice-controls.tsx",
  "features/chat/composer/composer-controls-footer.tsx",
  "features/app-shell/sidebar-navigation-header.tsx",
  "features/app-shell/sidebar-chat-tree.tsx",
  "features/workspace/document-conversion-gate.tsx",
  "features/app-shell/shell-command-palette.tsx",
  "features/chat/transcript/transcript-find.tsx",
  "features/app-shell/shell-chat-header.tsx",
  "features/chat/transcript/transcript-message-list.tsx",
  "features/chat/composer/chat-composer-dock.tsx",
  "features/chat/composer/chat-composer-panel.tsx",
  "features/workspace/workspace-panel-header.tsx",
  "features/workspace/workspace-terminal-pane.tsx",
  "features/workspace/plan-workspace-pane.tsx",
  "features/workspace/canvas-workspace-pane.tsx",
  "features/chat/session/chat-log-dialog.tsx",
  "features/settings/providers/shell-provider-setup-dialog.tsx",
  "features/chat/session/chat-share-dialog.tsx",
  "features/chat/transcript/transcript-detail-dialogs.tsx",
  "features/chat/run/chat-revert-dialogs.tsx",
  "features/chat/session/chat-management-dialogs.tsx",
  "features/settings/sections/shell-settings-panel.tsx",
  "features/account/use-shell-identity.tsx",
  "features/chat/session/use-chat-session-state.tsx",
  "features/chat/transcript/use-transcript-state.tsx",
  "features/chat/composer/use-chat-model-state.tsx",
  "features/workspace/use-workspace-panel-state.tsx",
  "features/app-shell/use-shell-navigation-state.tsx",
  "features/chat/run/use-chat-run-state.tsx",
  "features/chat/composer/use-composer-input-state.tsx",
  "features/chat/composer/use-composer-attachment-state.tsx",
  "features/chat/session/use-chat-management-state.tsx",
  "features/chat/session/use-chat-activity-state.tsx",
  "features/app-shell/sidebar-gestures.tsx",
  "features/workspace/terminal-tab-actions.tsx",
  "features/account/notification-actions.tsx",
  "features/chat/session/mode-actions.tsx",
  "features/chat/composer/model-selection-actions.tsx",
  "features/settings/sections/chat-session-preference-actions.tsx",
  "features/chat/transcript/transcript-interactions.tsx",
  "features/account/shell-account-actions.tsx",
  "features/chat/session/chat-identity-actions.tsx",
  "features/chat/composer/chat-goal-actions.tsx",
  "features/chat/session/chat-management-actions.tsx",
  "features/chat/run/chat-message-revision.tsx",
  "features/chat/composer/attachment-draft-actions.tsx",
  "features/chat/run/run-question-actions.tsx",
  "features/chat/queue/chat-queue-actions.tsx",
  "features/chat/run/run-control-actions.tsx",
  "features/app-shell/shell-route-actions.tsx",
  "features/workspace/workspace-navigation-actions.tsx",
  "features/chat/composer/composer-voice-dictionary.tsx",
  "features/chat/run/chat-submit.tsx",
  "features/chat/run/chat-run-streaming.tsx",
  "features/chat/composer/composer-input-actions.tsx",
  "features/workspace/workspace-document-actions.tsx",
  "features/chat/session/use-chat-snapshot-lifecycle.tsx",
  "features/chat/session/use-chat-switch.tsx",
  "features/chat/transcript/use-transcript-paging.tsx",
  "features/chat/session/use-chat-activity-actions.tsx",
  "features/chat/run/use-active-run-bookkeeping.tsx",
  "features/chat/composer/use-composer-draft-mutations.tsx",
  "features/app-shell/use-chat-history-navigation.tsx",
  "features/account/use-shell-account-queries.tsx",
  "features/chat/composer/use-chat-model-queries.tsx",
  "features/workspace/use-workspace-save-result.tsx",
  "features/account/use-shell-account-effects.tsx",
  "features/chat/composer/use-composer-input-effects.tsx",
  "features/chat/composer/use-composer-attachment-effects.tsx",
  "features/chat/session/use-chat-session-effects.tsx",
  "features/chat/transcript/use-transcript-effects.tsx",
  "features/app-shell/use-shell-navigation-effects.tsx",
  "features/workspace/use-workspace-panel-effects.tsx",
  "features/chat/composer/use-chat-model-effects.tsx",
  "features/chat/run/use-chat-run-effects.tsx",
  "features/chat/queue/use-queue-persistence.tsx",
  "features/chat/transcript/use-transcript-subagents.ts",
  "features/chat/session/use-selected-model-context.ts"
];
const migratedActions = new Set(["handleTouchStart", "handleTouchMove", "handleTouchEnd", "selectTerminalTab", "openTerminalTab", "closeTerminalTab", "playFinishSound", "notifyAttention", "selectMode", "selectRuntimeMode", "applyChatModelSelection", "saveChatModelSelection", "applyModelParams", "toggleFavoriteModel", "updateSubagentModelEnabled", "updateSubagentModelId", "persistModelParamsByModel", "rememberedParamsForModel", "updateDefaultModel", "updateDefaultModelParams", "updateSubagentModelParams", "selectChain", "selectModel", "updateBrowserSettings", "updateCompressionSettings", "updateVoiceInputSettings", "saveVoiceApiKey", "forkMessage", "jumpToChatQuote", "scrollMessagesToBottom", "expandUserMessage", "transcriptModelLabel", "isResearchRunning", "openTranscriptDiff", "openTranscriptWorkspace", "logout", "resetMetis", "toggleIncognito", "ensureChatId", "saveComposerGoal", "dismissComposerGoal", "exportCurrentChat", "openRename", "submitRename", "removeChat", "openShareDialog", "updateShare", "toggleShareContent", "updateChatFlags", "openChatLogs", "moveChatToProject", "revertMessage", "confirmRevert", "startEditing", "cancelEditing", "submitEdit", "retryMessage", "attachProjectFileToNextChat", "activeAttachmentDraftKey", "persistDraftAttachments", "setRestoredAttachments", "setPendingFiles", "addPendingFiles", "removePendingFile", "clearPendingFiles", "onComposerPaste", "submitQuestionAnswers", "cancelPendingQuestion", "dismissInterruptedRun", "resumeInterruptedRun", "removedIdsFor", "applyServerQueuedMessages", "persistQueuedFollowUps", "queueCurrentMessage", "sendQueuedMessage", "removeMessageFromQueue", "editQueuedMessage", "moveQueuedMessage", "dropQueuedMessage", "stopAgent", "buildPlan", "cancelSubagent", "openAccountPage", "openSearchResult", "openCalendar", "openProjectHome", "chooseWorkspaceConversion", "openWorkspaceTab", "createWorkspaceFromComposer", "toggleWorkspace", "offerVoiceDictionaryCorrection", "send", "decideReasonForAction", "sendInner", "commitComposerParentState", "handleComposerInputChange", "updateComposerReferenceMenu", "focusComposerAfterPicker", "openSlashMenu", "dismissSlashMenu", "selectSlashCommand", "backSlashMenu", "handleSlashKeyDown", "selectReferenceCategory", "handleReferenceKeyDown", "selectReference", "removeReference", "toggleComposerFullscreen", "createWorkspace", "updateWorkspaceDraft", "saveWorkspaceList", "updateWorkspaceList", "duplicateWorkspace", "deleteWorkspace", "focusWorkspaceTitle", "copyWorkspaceRaw"]);
const migratedCallbacks = new Set(["persistActiveSnapshot", "applySnapshot", "refreshActiveChatFromServer", "openDraft", "loadChat", "loadEarlierMessages", "applyChatMessageCheckpoint", "acceptServerSnapshot", "markUnread", "clearUnread", "markChatRunning", "clearChatRunning", "setInputGuarded", "saveNewChatDraft", "resetVoiceComposer", "observeQueuedVoiceCorrections", "navigateChat", "refreshStatus", "loadMemories", "loadModes", "loadModels", "applyWorkspaceSaveResult"]);

function read(path) {
  return readFileSync(new URL(path, root), "utf8");
}

export function readShellSource() {
  return [read(shellPath), ...featurePaths.map(read)].join("\n");
}

/**
 * VM tests previously injected the component closure. Supply that same fixture
 * to the implementation, not to the shell's thin action/hook forwarding calls.
 */
export function readShellFixtureSource() {
  const shell = read(shellPath);
  const tree = ts.createSourceFile(shellPath, shell, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const app = tree.statements.find(s =>
    ts.isFunctionDeclaration(s) && s.name?.text === "AppShell");
  if (!app?.body) throw Error("AppShell has no implementation");
  let scoped = shell;
  for (const statement of [...app.body.statements].reverse()) {
    if ((ts.isFunctionDeclaration(statement) && migratedActions.has(statement.name?.text ?? ""))
      || (ts.isVariableStatement(statement) && statement.declarationList.declarations.some(decl =>
        ts.isIdentifier(decl.name) && migratedCallbacks.has(decl.name.text)))) {
      scoped = scoped.slice(0, statement.getStart(tree)) + scoped.slice(statement.end);
    }
  }
  const modules = featurePaths.map(file => {
    const source = read(file);
    // The test sandbox supplies these identifiers as globals instead of
    // React bindings. Only remove the dependency destructuring, never behavior.
    return source.replace(/^    const \{\n(?:[ \t]*[A-Za-z0-9_$, ]*\n)*^    \} = read\(\);\n/gm, "").replaceAll("}, dependencies);", "}, []);");
  });
  return [scoped, ...modules].join("\n");
}

"use client";
import { ReferencePicker } from "@/shared/references/reference-picker";
import { ComposerCommandPicker } from "@/features/chat/composer/composer-command-picker";
import { composerIsComposing } from "@/shared/references/composer-references";
import { ComposerReferenceChips } from "@/features/chat/composer/composer-reference-chips";
import { ComposerAddMenu } from "@/features/chat/composer/composer-add-menu";
import { ArrowUp, Fullscreen, LoaderCircle, Minimize2, Reply, Square, X } from "lucide-react";
import { toast } from "sonner";
import { ChatAttachmentPreviews } from "@/features/chat/transcript/chat-attachment-previews";
import { composerPlainText } from "@/features/chat/composer/rich-composer-input";
import { QueuedMessagesDisclosure } from "@/features/chat/queue/queued-messages-disclosure";
import { ChatGoalBanner } from "@/features/chat/composer/chat-goal-banner";
import { ProviderSetupPrompt } from "@/features/settings/providers/provider-setup-prompt";
import { cancelVoiceWithUndo } from "@/shared/forms/voice-input";
import { composerLiveText } from "@/features/chat/composer/composer-send";
import { Button } from "@/shared/ui/button";
import { cn } from "@/shared/ui/utils";
import { pendingFileAttachment } from "@/features/chat/composer/attachment-surfaces";
import { MAX_PENDING_FILES } from "@/features/chat/composer/composer-attachment-limit";
import { ComposerPendingAttachments } from "@/features/chat/composer/pending-attachment-strip";
import { ComposerEditorField } from "@/features/chat/composer/composer-editor-field";
import { ComposerVoiceControls } from "@/features/chat/composer/composer-voice-controls";
import { ComposerControlsFooter } from "@/features/chat/composer/composer-controls-footer";
import { composerPickerSurfaceClass } from "@/shared/ui/picker-frame";
import type { ChatSessionSnapshotState } from "@/features/chat/session/chat-session-snapshot-state";
import type { ModelInfo } from "@/shared/model-picker/model-types";
import type { ReferenceItem } from "@/shared/contracts/chat-client";

type ChatComposerPanelProps = {
  state: {
    activeChatId: string | null;
    attachmentSendBlocked: boolean;
    authenticatedOwner: string | undefined;
    busy: boolean;
    canSend: boolean;
    chatGoal: string;
    chatGoalReferences: ReferenceItem[];
    composerFullscreen: boolean;
    composerMotion: "expand" | "collapse" | null;
    composerOverflowing: boolean;
    composerSyncNonce: number;
    contextBudget: import("@/shared/model-picker/chat-context-usage").ContextDisplayBudget;
    contextCompacting: boolean;
    contextEstimated: boolean;
    contextReady: boolean;
    contextSelection: string | undefined;
    contextUsed: number;
    incognito: boolean;
    input: string;
    latestUsage: import("@/shared/model-picker/chat-context-usage").ContextSample | undefined;
    modelId: string;
    modelMenuOpen: boolean;
    modelOptionLock: string | undefined;
    modelParams: import("@/shared/model-picker/model-types").ModelParamSelection[];
    modelsLoaded: boolean;
    modes: import("@/server/db/types").AgentMode[];
    pendingFiles: import("@/shared/contracts/chat-client").PendingFile[];
    projectModelLock: string | undefined;
    providerSetupRequired: boolean;
    providerSetupPending: boolean;
    queuedList: import("react").JSX.Element;
    queuedMessages: import("@/shared/contracts/chat-client").QueuedMessage[];
    referenceCategoriesVisible: boolean;
    referenceError: string | undefined;
    referenceIndex: number;
    referenceIndexing: boolean;
    referenceLoading: boolean;
    referenceMenu: import("@/shared/references/composer-references").ComposerMentionQuery | null;
    referenceNotice: string | undefined;
    referenceResults: ReferenceItem[];
    references: ReferenceItem[];
    referenceSearchKind: "browser" | "chat" | "canvas" | "plan" | "terminal" | "memory" | "note" | "file" | "issue" | "device" | "calendar-event" | "automation" | "skill" | null;
    referenceSearchQuery: string;
    referenceText: string;
    restoredAttachments: import("@/features/chat/transcript/chat-attachment-previews").ChatAttachment[];
    runtimeMode: "approval-required" | "auto-accept-edits" | "auto" | "full-access";
    selectedAttrs: string;
    selectedMode: import("@/server/db/types").AgentMode;
    selectedModel: ModelInfo | { id: string; displayName: string; providerId: string; providerName: string | undefined; connectionId: string | undefined; connectionLabel: string | undefined; };
    selectedModelLabel: string;
    selectedSlashIndex: number;
    selectedUsage: import("@/shared/domain/account/usage-display").UsageProvider | null;
    selectedUsageProviderName: string;
    slashMenu: { trigger: import("@/features/chat/composer/slash-commands").SlashTrigger | null; path: string[]; query: string; } | null;
    slashRows: import("@/features/chat/composer/composer-command-picker").ComposerCommand[];
    slashScope: import("@/features/chat/composer/composer-command-picker").CommandScope | undefined;
    voiceCancelSignal: number;
    voiceConnectionId: string;
    voiceEndpoint: string;
    voiceInputEnabled: boolean;
    voiceLiveTranscript: string;
    voiceMaxDurationSeconds: number;
    voiceModelId: string;
    voiceProvider: "openai" | "local" | "custom" | "browser";
    voiceRealtime: boolean;
    voiceRecording: boolean;
    voiceState: string;
    voiceStopSignal: number;
    workspaceFullscreen: boolean;
  };
  actions: {
    addPendingFiles: (files: FileList | File[]) => void;
    applyModelParams: (next: import("@/shared/model-picker/model-types").ModelParamSelection[], scope?: "chat" | undefined) => void;
    backSlashMenu: () => void;
    commitComposerParentState: (value: string) => void;
    dismissSlashMenu: (restoreFocus?: boolean | undefined) => void;
    focusComposerAfterPicker: (cursor?: number | undefined) => void;
    handleComposerInputChange: (value: string, cursorPosition: number) => void;
    handleReferenceKeyDown: (event: import("react").KeyboardEvent<HTMLElement>) => boolean;
    handleSlashKeyDown: (event: import("react").KeyboardEvent<HTMLElement>) => boolean;
    handleVoiceWaveformLevelChange: (level: number) => void;
    onComposerPaste: (e: import("react").ClipboardEvent<HTMLTextAreaElement>) => void;
    openSlashMenu: (trigger: import("@/features/chat/composer/slash-commands").SlashTrigger | null, path?: ("chat" | "workspace" | "mode" | "model" | "model-options" | "access")[] | undefined) => void;
    rememberComposerCaret: (value: string) => void;
    removePendingFile: (id: string) => void;
    removeReference: (reference: ReferenceItem) => void;
    renderModelDropdownContent: (align: "start" | "center") => import("react").JSX.Element;
    resetVoiceComposer: () => void;
    retryReferenceSearch: () => void;
    selectMode: (nextModeId: string) => Promise<void>;
    selectReference: (reference: ReferenceItem) => Promise<void>;
    selectReferenceCategory: (kind: "browser" | "chat" | "canvas" | "plan" | "terminal" | "memory" | "note" | "file" | "issue" | "device" | "calendar-event" | "automation" | "skill" | null) => void;
    selectRuntimeMode: (nextRuntimeMode: "approval-required" | "auto-accept-edits" | "auto" | "full-access") => Promise<void>;
    selectSlashCommand: (item: import("@/features/chat/composer/composer-command-picker").ComposerCommand | undefined) => void;
    send: (e?: import("react").FormEvent<Element> | import("react").KeyboardEvent<Element> | undefined, textOverride?: string | undefined, attachmentsOverride?: import("@/shared/contracts/chat-client").PendingFile[] | undefined, force?: boolean | undefined, referenceTextOverride?: string | undefined, referencesOverride?: ReferenceItem[] | undefined, messageIdOverride?: string | undefined, onAccepted?: (() => void) | undefined, storedAttachmentsOverride?: import("@/features/chat/transcript/chat-attachment-previews").ChatAttachment[] | undefined, sendQueuedNow?: boolean | undefined, queuedUploadIdsOverride?: string[] | undefined) => Promise<void>;
    setActiveAttachment: import("react").Dispatch<import("react").SetStateAction<{ attachment: import("@/shared/contracts/chat-client").MsgAttachment; chatId?: string; } | null>>;
    setComposerFocused: import("react").Dispatch<import("react").SetStateAction<boolean>>;
    setComposerMotion: import("react").Dispatch<import("react").SetStateAction<"expand" | "collapse" | null>>;
    setComposerOverflowing: import("react").Dispatch<import("react").SetStateAction<boolean>>;
    setComposerSyncNonce: import("react").Dispatch<import("react").SetStateAction<number>>;
    setInput: import("react").Dispatch<import("react").SetStateAction<string>>;
    setMobileKeyboardInset: import("react").Dispatch<import("react").SetStateAction<number>>;
    setModelMenuOpen: import("react").Dispatch<import("react").SetStateAction<boolean>>;
    setModelProviderFilter: import("react").Dispatch<import("react").SetStateAction<string>>;
    setModelSearch: import("react").Dispatch<import("react").SetStateAction<string>>;
    setModelSearchOpen: import("react").Dispatch<import("react").SetStateAction<boolean>>;
    setProviderSetupOpen: import("react").Dispatch<import("react").SetStateAction<boolean>>;
    openProviderSettings: () => void;
    setReferenceIndex: import("react").Dispatch<import("react").SetStateAction<number>>;
    setReferenceMenu: import("react").Dispatch<import("react").SetStateAction<import("@/shared/references/composer-references").ComposerMentionQuery | null>>;
    setReferenceText: import("react").Dispatch<import("react").SetStateAction<string>>;
    setRestoredAttachments: (next: import("@/features/chat/transcript/chat-attachment-previews").ChatAttachment[] | ((previous: import("@/shared/contracts/chat-client").MsgAttachment[]) => import("@/shared/contracts/chat-client").MsgAttachment[])) => void;
    setSettingsOpen: (open: boolean) => void;
    setSettingsSectionRequest: import("react").Dispatch<import("react").SetStateAction<string | null>>;
    setSettingsTab: import("react").Dispatch<import("react").SetStateAction<string>>;
    setSlashIndex: import("react").Dispatch<import("react").SetStateAction<number>>;
    setSlashMenu: import("react").Dispatch<import("react").SetStateAction<{ trigger: import("@/features/chat/composer/slash-commands").SlashTrigger | null; path: string[]; query: string; } | null>>;
    setVoiceLiveTranscript: import("react").Dispatch<import("react").SetStateAction<string>>;
    setVoiceRecording: import("react").Dispatch<import("react").SetStateAction<boolean>>;
    setVoiceState: import("react").Dispatch<import("react").SetStateAction<string>>;
    setVoiceStopSignal: import("react").Dispatch<import("react").SetStateAction<number>>;
    stopAgent: (options?: { forRevert?: boolean; } | undefined) => Promise<void>;
    toggleComposerFullscreen: () => void;
    updateComposerReferenceMenu: (value: string, cursorPosition: number, selectionEnd?: number | undefined) => void;
  };
  refs: {
    activeChatIdRef: import("react").RefObject<string | null>;
    composerFormRef: import("react").RefObject<HTMLFormElement | null>;
    draftInputRef: import("react").RefObject<string>;
    fileInputRef: import("react").RefObject<HTMLInputElement | null>;
    inputCommitTimerRef: import("react").RefObject<number>;
    inputEpochRef: import("react").RefObject<number>;
    inputUpdatedAtRef: import("react").RefObject<string>;
    mobileKeyboardBaselineRef: import("react").RefObject<number>;
    referenceAutocompleteDismissedRef: import("react").RefObject<number | null>;
    slashSearchInputRef: import("react").RefObject<HTMLInputElement | null>;
    stateRef: import("react").RefObject<ChatSessionSnapshotState>;
    textareaRef: import("react").RefObject<HTMLTextAreaElement | null>;
    voiceDictionaryOwnerRef: import("react").RefObject<string | undefined>;
    voiceInsertionRef: import("react").RefObject<import("@/features/chat/composer/voice-dictionary-correction").ComposerVoiceInsertion | null>;
    voiceWaveformRef: import("react").RefObject<HTMLDivElement | null>;
  };
};

export function ChatComposerPanel({ state, actions, refs }: ChatComposerPanelProps) {
  const {
    activeChatId,
    attachmentSendBlocked,
    authenticatedOwner,
    busy,
    canSend,
    chatGoal,
    chatGoalReferences,
    composerFullscreen,
    composerMotion,
    composerOverflowing,
    composerSyncNonce,
    contextBudget,
    contextCompacting,
    contextEstimated,
    contextReady,
    contextSelection,
    contextUsed,
    incognito,
    input,
    latestUsage,
    modelId,
    modelMenuOpen,
    modelOptionLock,
    modelParams,
    modelsLoaded,
    modes,
    pendingFiles,
    projectModelLock,
    providerSetupRequired,
    providerSetupPending,
    queuedList,
    queuedMessages,
    referenceCategoriesVisible,
    referenceError,
    referenceIndex,
    referenceIndexing,
    referenceLoading,
    referenceMenu,
    referenceNotice,
    referenceResults,
    referenceSearchKind,
    referenceSearchQuery,
    referenceText,
    references,
    restoredAttachments,
    runtimeMode,
    selectedAttrs,
    selectedMode,
    selectedModel,
    selectedModelLabel,
    selectedSlashIndex,
    selectedUsage,
    selectedUsageProviderName,
    slashMenu,
    slashRows,
    slashScope,
    voiceCancelSignal,
    voiceConnectionId,
    voiceEndpoint,
    voiceInputEnabled,
    voiceLiveTranscript,
    voiceMaxDurationSeconds,
    voiceModelId,
    voiceProvider,
    voiceRealtime,
    voiceRecording,
    voiceState,
    voiceStopSignal,
    workspaceFullscreen,
  } = state;
  const {
    addPendingFiles,
    applyModelParams,
    backSlashMenu,
    commitComposerParentState,
    dismissSlashMenu,
    focusComposerAfterPicker,
    handleComposerInputChange,
    handleReferenceKeyDown,
    handleSlashKeyDown,
    handleVoiceWaveformLevelChange,
    onComposerPaste,
    openSlashMenu,
    rememberComposerCaret,
    removePendingFile,
    removeReference,
    renderModelDropdownContent,
    resetVoiceComposer,
    retryReferenceSearch,
    selectMode,
    selectReference,
    selectReferenceCategory,
    selectRuntimeMode,
    selectSlashCommand,
    send,
    setActiveAttachment,
    setComposerFocused,
    setComposerMotion,
    setComposerOverflowing,
    setComposerSyncNonce,
    setInput,
    setMobileKeyboardInset,
    setModelMenuOpen,
    setModelProviderFilter,
    setModelSearch,
    setModelSearchOpen,
    setProviderSetupOpen,
    openProviderSettings,
    setReferenceIndex,
    setReferenceMenu,
    setReferenceText,
    setRestoredAttachments,
    setSettingsOpen,
    setSettingsSectionRequest,
    setSettingsTab,
    setSlashIndex,
    setSlashMenu,
    setVoiceLiveTranscript,
    setVoiceRecording,
    setVoiceState,
    setVoiceStopSignal,
    stopAgent,
    toggleComposerFullscreen,
    updateComposerReferenceMenu,
  } = actions;
  const {
    activeChatIdRef,
    composerFormRef,
    draftInputRef,
    fileInputRef,
    inputCommitTimerRef,
    inputEpochRef,
    inputUpdatedAtRef,
    mobileKeyboardBaselineRef,
    referenceAutocompleteDismissedRef,
    slashSearchInputRef,
    stateRef,
    textareaRef,
    voiceDictionaryOwnerRef,
    voiceInsertionRef,
    voiceWaveformRef,
  } = refs;

  const composerCanExpand = (composerOverflowing || composerFullscreen) && (!voiceRecording || composerFullscreen) && !workspaceFullscreen;
  const activeComposerPickerClass = cn(composerPickerSurfaceClass, composerFullscreen && "bottom-3 mb-0");
  return providerSetupRequired ? (
    <ProviderSetupPrompt pending={providerSetupPending} onClick={() => providerSetupPending ? openProviderSettings() : setProviderSetupOpen(true)} />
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

}

"use client";
import type { ChatSessionSnapshotState } from "@/features/chat/session/chat-session-snapshot-state";
import { REFERENCE_KINDS } from "@/shared/references/reference-search";
import { pickerOptionId } from "@/shared/ui/picker-frame";
import { COMMAND_LIST_ID, COMMAND_OPTION_PREFIX } from "@/features/chat/composer/composer-command-picker";
import { composerIsComposing } from "@/shared/references/composer-references";
import { RichComposerInput, composerPlainText } from "@/features/chat/composer/rich-composer-input";
import { VoiceTranscriptPreview } from "@/shared/forms/voice-transcript-preview";
import { shouldIgnoreComposerEnter } from "@/features/chat/composer/composer-send";
import { cn } from "@/shared/ui/utils";


type ComposerEditorFieldProps = {
  state: {
    composerFullscreen: boolean;
    input: string;
    composerSyncNonce: number;
    references: import("@/shared/contracts/chat-client").ReferenceItem[];
    activeChatId: string | null;
    slashMenu: { trigger: import("@/features/chat/composer/slash-commands").SlashTrigger | null; path: string[]; query: string; } | null;
    referenceMenu: { query: string; kind: "canvas" | "plan" | "terminal" | "browser" | "memory" | "chat" | "file" | "note" | "issue" | "calendar-event" | "automation" | "skill" | null; search?: string | undefined; start: number; end: number; } | null;
    slashRows: import("@/features/chat/composer/composer-command-picker").ComposerCommand[];
    selectedSlashIndex: number;
    referenceIndex: number;
    referenceCategoriesVisible: boolean;
    referenceResults: import("@/shared/contracts/chat-client").ReferenceItem[];
    voiceRecording: boolean;
    voiceState: string;
    voiceLiveTranscript: string;
    composerCanExpand: boolean;
  };
  refs: {
    textareaRef: React.RefObject<HTMLTextAreaElement | null>;
    voiceInsertionRef: React.RefObject<import("@/features/chat/composer/voice-dictionary-correction").ComposerVoiceInsertion | null>;
    draftInputRef: React.RefObject<string>;
    activeChatIdRef: React.RefObject<string | null>;
    mobileKeyboardBaselineRef: React.RefObject<number>;
    stateRef: React.RefObject<ChatSessionSnapshotState>;
    inputCommitTimerRef: React.RefObject<number>;
    voiceWaveformRef: React.RefObject<HTMLDivElement | null>;
  };
  actions: {
    setComposerOverflowing: React.Dispatch<React.SetStateAction<boolean>>;
    handleComposerInputChange: (value: string, cursorPosition: number) => void;
    rememberComposerCaret: (value: string) => void;
    updateComposerReferenceMenu: (value: string, cursorPosition: number, selectionEnd?: number) => void;
    onComposerPaste: (e: React.ClipboardEvent<HTMLTextAreaElement>) => void;
    setComposerFocused: React.Dispatch<React.SetStateAction<boolean>>;
    setMobileKeyboardInset: React.Dispatch<React.SetStateAction<number>>;
    commitComposerParentState: (value: string) => void;
    handleSlashKeyDown: (event: React.KeyboardEvent<HTMLElement>) => boolean;
    handleReferenceKeyDown: (event: React.KeyboardEvent<HTMLElement>) => boolean;
    send: (e?: React.FormEvent<Element> | React.KeyboardEvent<Element> | undefined, textOverride?: string | undefined, attachmentsOverride?: import("@/shared/contracts/chat-client").PendingFile[] | undefined, force?: boolean, referenceTextOverride?: string | undefined, referencesOverride?: import("@/shared/contracts/chat-client").ReferenceItem[] | undefined, messageIdOverride?: string | undefined, onAccepted?: (() => void) | undefined, storedAttachmentsOverride?: import("@/features/chat/transcript/chat-attachment-previews").ChatAttachment[] | undefined, sendQueuedNow?: boolean, queuedUploadIdsOverride?: string[] | undefined) => Promise<void>;
  };
};

export function ComposerEditorField({ state, refs, actions }: ComposerEditorFieldProps) {
  const {
    composerFullscreen, input, composerSyncNonce, references, activeChatId, slashMenu, referenceMenu,
    slashRows, selectedSlashIndex, referenceIndex, referenceCategoriesVisible, referenceResults,
    voiceRecording, voiceState, voiceLiveTranscript, composerCanExpand,
  } = state;
  const {
    textareaRef, voiceInsertionRef, draftInputRef, activeChatIdRef, mobileKeyboardBaselineRef, stateRef,
    inputCommitTimerRef, voiceWaveformRef,
  } = refs;
  const {
    setComposerOverflowing, handleComposerInputChange, rememberComposerCaret,
    updateComposerReferenceMenu, onComposerPaste, setComposerFocused, setMobileKeyboardInset,
    commitComposerParentState, handleSlashKeyDown, handleReferenceKeyDown, send,
  } = actions;
  return (
          <div data-onboarding-target="chat" className={cn("composer-input-area relative min-h-0 min-w-0 flex-1",
            composerFullscreen && "col-span-4 col-start-1 row-start-1 self-stretch")}>
          <RichComposerInput
            ref={textareaRef}
            value={input}
            syncNonce={composerSyncNonce}
            fillHeight={composerFullscreen}
            onOverflowChange={setComposerOverflowing}
            mentionLabels={references.map((reference) => reference.label)}
            onChange={(value, cursor) => {
              const insertion = voiceInsertionRef.current;
              if (insertion && (!value.trim() || !value.startsWith(insertion.prefix))) voiceInsertionRef.current = null;
              else if (insertion?.finalizedAt !== undefined) insertion.userEdited = true;
              handleComposerInputChange(value, cursor);
            }}
            onSelectionChange={(value, start, end) => {
              if (value !== draftInputRef.current) return;
              if (activeChatIdRef.current === activeChatId) rememberComposerCaret(value);
              updateComposerReferenceMenu(value, start, end);
            }}
            aria-controls={slashMenu ? COMMAND_LIST_ID : referenceMenu ? "composer-reference-list" : undefined}
            aria-expanded={slashMenu || referenceMenu ? true : undefined}
            aria-activedescendant={slashMenu && slashRows.length ? pickerOptionId(COMMAND_OPTION_PREFIX, selectedSlashIndex)
              : referenceMenu && referenceIndex < (referenceCategoriesVisible ? REFERENCE_KINDS.length : referenceResults.length)
                ? pickerOptionId("composer-reference", referenceIndex) : undefined}
            onPaste={onComposerPaste}
            onFocus={() => {
              const viewport = window.visualViewport;
              mobileKeyboardBaselineRef.current = Math.max(
                window.innerHeight,
                document.documentElement.clientHeight,
                viewport ? viewport.height + viewport.offsetTop : 0,
              );
              setComposerFocused(true);
            }}
            onBlur={() => {
              setComposerFocused(false);
              setMobileKeyboardInset(0);
              mobileKeyboardBaselineRef.current = 0;
              const live = textareaRef.current
                ? composerPlainText(textareaRef.current, "Message Metis…")
                : draftInputRef.current;
              draftInputRef.current = live;
              stateRef.current.input = live;
              if (inputCommitTimerRef.current) {
                window.clearTimeout(inputCommitTimerRef.current);
                inputCommitTimerRef.current = 0;
              }
              if (input !== live) commitComposerParentState(live);
            }}
            onKeyDown={(e) => {
            if (composerIsComposing(e.nativeEvent)) return;
            if (handleSlashKeyDown(e)) return;
            if (handleReferenceKeyDown(e)) return;
            if (e.key === "Enter" && !e.shiftKey) {
              if (
                shouldIgnoreComposerEnter({
                  key: e.key,
                  shiftKey: e.shiftKey,
                  repeat: e.repeat,
                  isComposing: e.nativeEvent.isComposing,
                  keyCode: e.nativeEvent.keyCode,
                })
              ) {
                if (e.repeat) e.preventDefault();
                return;
              }
              e.preventDefault();
              void send(e);
            }
            }}
            placeholder="Message Metis…"
            className={cn("max-sm:min-h-9 max-sm:px-3 max-sm:py-1.5 max-sm:text-[15px]", voiceRecording && voiceState === "recording" ? voiceLiveTranscript ? "hidden" : "opacity-0" : "dark:bg-transparent",
              composerCanExpand && !composerFullscreen && "pr-11 max-sm:pr-12")}
            aria-label="Message"
          />
          {voiceRecording && voiceState === "recording" && voiceLiveTranscript ? (
            <VoiceTranscriptPreview text={voiceLiveTranscript} />
          ) : voiceRecording && voiceState === "recording" ? (
            <div
              ref={voiceWaveformRef}
              className="pointer-events-none absolute inset-0 z-10 flex items-center justify-between overflow-hidden bg-transparent px-3"
              aria-label="Audio waveform"
            >
              {Array.from({ length: 72 }, (_, index) => (
                  <span
                    key={index}
                    className="h-1 w-px rounded-full bg-primary/65 transition-[height]"
                    style={{ height: "2px" }}
                  />
              ))}
            </div>
          ) : null}
        </div>
  );
}

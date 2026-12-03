"use client";
import { composerPlainText } from "@/features/chat/composer/rich-composer-input";
import { VoiceInput } from "@/shared/forms/voice-input";
import { composerLiveText, composerTranscriptInsert, composerTranscriptFinalizer } from "@/features/chat/composer/composer-send";
import { type ComposerVoiceInsertion } from "@/features/chat/composer/voice-dictionary-correction";
import { cn } from "@/shared/ui/utils";


type ComposerVoiceControlsProps = {
  state: {
    composerFullscreen: boolean;
    activeChatId: string | null;
    voiceInputEnabled: boolean;
    voiceMaxDurationSeconds: number;
    voiceProvider: "local" | "browser" | "openai" | "custom";
    voiceModelId: string;
    voiceRealtime: boolean;
    voiceEndpoint: string;
    voiceConnectionId: string;
    voiceStopSignal: number;
    voiceCancelSignal: number;
    input: string;
    authenticatedOwner: string | undefined;
    incognito: boolean;
  };
  actions: {
    setSettingsTab: React.Dispatch<React.SetStateAction<string>>;
    setSettingsSectionRequest: React.Dispatch<React.SetStateAction<string | null>>;
    setSettingsOpen: (open: boolean) => void;
    setVoiceRecording: React.Dispatch<React.SetStateAction<boolean>>;
    setVoiceState: React.Dispatch<React.SetStateAction<string>>;
    setVoiceLiveTranscript: React.Dispatch<React.SetStateAction<string>>;
    handleVoiceWaveformLevelChange: (level: number) => void;
    handleComposerInputChange: (value: string, cursorPosition: number) => void;
    setInput: React.Dispatch<React.SetStateAction<string>>;
    setComposerSyncNonce: React.Dispatch<React.SetStateAction<number>>;
  };
  refs: {
    voiceInsertionRef: React.RefObject<import("@/features/chat/composer/voice-dictionary-correction").ComposerVoiceInsertion | null>;
    activeChatIdRef: React.RefObject<string | null>;
    voiceDictionaryOwnerRef: React.RefObject<string | undefined>;
    textareaRef: React.RefObject<HTMLTextAreaElement | null>;
    inputCommitTimerRef: React.RefObject<number>;
    draftInputRef: React.RefObject<string>;
    inputEpochRef: React.RefObject<number>;
    inputUpdatedAtRef: React.RefObject<string>;
  };
};

export function ComposerVoiceControls({ state, actions, refs }: ComposerVoiceControlsProps) {
  const {
    composerFullscreen, activeChatId, voiceInputEnabled, voiceMaxDurationSeconds, voiceProvider,
    voiceModelId, voiceRealtime, voiceEndpoint, voiceConnectionId, voiceStopSignal, voiceCancelSignal,
    input, authenticatedOwner, incognito,
  } = state;
  const {
    setSettingsTab, setSettingsSectionRequest, setSettingsOpen, setVoiceRecording, setVoiceState,
    setVoiceLiveTranscript, handleVoiceWaveformLevelChange, handleComposerInputChange, setInput,
    setComposerSyncNonce,
  } = actions;
  const {
    voiceInsertionRef, activeChatIdRef, voiceDictionaryOwnerRef, textareaRef, inputCommitTimerRef,
    draftInputRef, inputEpochRef, inputUpdatedAtRef,
  } = refs;
  return (
          <div className={cn("contents", composerFullscreen && "col-start-3 row-start-2 block")}>
          <VoiceInput
            chatId={activeChatId}
            enabled={voiceInputEnabled}
            maxDurationSeconds={voiceMaxDurationSeconds}
            provider={voiceProvider}
            modelId={voiceModelId}
            realtime={voiceRealtime}
            endpoint={voiceEndpoint}
            connectionId={voiceConnectionId}
            onOpenSettings={() => {
              setSettingsTab("general");
              setSettingsSectionRequest("settings-voice-input");
              setSettingsOpen(true);
            }}
            onRecordingChange={setVoiceRecording}
            onStateChange={setVoiceState}
            onPreviewChange={setVoiceLiveTranscript}
            onWaveformLevelChange={handleVoiceWaveformLevelChange}
            stopSignal={voiceStopSignal}
            cancelSignal={voiceCancelSignal}
            onStart={() => { voiceInsertionRef.current = null; }}
            onTranscriptFinalized={(transcript) => {
              const insertion = voiceInsertionRef.current;
              // Do not promote an interim transcript the final recognizer changed unless
              // the existing finalizer actually replaced it in the same untouched draft.
              if (insertion && insertion.chatId === activeChatIdRef.current &&
                  insertion.ownerId === voiceDictionaryOwnerRef.current && insertion.transcript === transcript.trim()) {
                insertion.finalizedAt = Date.now();
              }
            }}
            onTranscript={(transcript) => {
              const live = composerLiveText(textareaRef.current ? composerPlainText(textareaRef.current, "Message Metis…") : "", input);
              const next = composerTranscriptInsert(live, transcript);
              const spoken = transcript.trim();
              const insertion: ComposerVoiceInsertion | null = spoken && authenticatedOwner && !incognito ? {
                prefix: next.slice(0, next.length - spoken.length), transcript: spoken,
                ownerId: authenticatedOwner, chatId: activeChatIdRef.current,
              } : null;
              voiceInsertionRef.current = insertion;
              handleComposerInputChange(next, next.length);
              if (inputCommitTimerRef.current) window.clearTimeout(inputCommitTimerRef.current);
              inputCommitTimerRef.current = 0;
              setInput(next);
              setComposerSyncNonce((current) => current + 1);
              window.requestAnimationFrame(() => textareaRef.current?.focus());
              return composerTranscriptFinalizer(live, () => ({
                text: draftInputRef.current, chatId: activeChatIdRef.current,
                epoch: inputEpochRef.current, editedAt: inputUpdatedAtRef.current,
              }), (finalText) => {
                if (insertion && voiceInsertionRef.current === insertion && finalText.startsWith(insertion.prefix)) {
                  insertion.transcript = finalText.slice(insertion.prefix.length);
                }
                handleComposerInputChange(finalText, finalText.length);
                if (inputCommitTimerRef.current) window.clearTimeout(inputCommitTimerRef.current);
                inputCommitTimerRef.current = 0;
                setInput(finalText);
                setComposerSyncNonce((current) => current + 1);
              });
            }}
          />
          </div>
  );
}

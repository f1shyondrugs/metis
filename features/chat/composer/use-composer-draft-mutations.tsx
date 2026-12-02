"use client";
import type { ChatSessionSnapshotState } from "@/features/chat/session/chat-session-snapshot-state";
import { normalizeComposerDraftReferences } from "@/shared/references/composer-references";
import { useCallback, startTransition } from "react";
import { composerUserEditMeta } from "@/features/chat/composer/composer-send";
import { reportUxEvent } from "@/features/app-shell/client-telemetry";
import type { ReferenceItem } from "@/shared/contracts/chat-client";
import { paintVoiceWaveform } from "@/features/chat/composer/attachment-surfaces";


type UseGuardedComposerInputBindings = {
  voiceInsertionRef: React.RefObject<import("@/features/chat/composer/voice-dictionary-correction").ComposerVoiceInsertion | null>;
  setInput: React.Dispatch<React.SetStateAction<string>>;
  busyRef: React.RefObject<boolean>;
  draftInputRef: React.RefObject<string>;
  stateRef: React.RefObject<ChatSessionSnapshotState>;
  inputUpdatedAtRef: React.RefObject<string>;
  composerDirtyUntilRef: React.RefObject<number>;
  activeChatIdRef: React.RefObject<string | null>;
  composerPersistChatRef: React.RefObject<string | null>;
};
export function useGuardedComposerInput(read: () => UseGuardedComposerInputBindings, dependencies: React.DependencyList) {
  const setInputGuarded = useCallback((value: string, reason?: "submitted" | "queued") => {
    const {
      voiceInsertionRef, setInput, busyRef, draftInputRef, stateRef, inputUpdatedAtRef,
      composerDirtyUntilRef, activeChatIdRef, composerPersistChatRef,
    } = read();
    if (reason) voiceInsertionRef.current = null;
    const apply = () => {
      setInput((prev) => {
        if (prev && !value && !reason) {
          reportUxEvent("composer_reset_while_nonempty", {
            prevLength: prev.length,
            busy: busyRef.current,
          });
        }
        return value;
      });
    };
    if (reason) {
      draftInputRef.current = value;
      stateRef.current.input = value;
      const edit = composerUserEditMeta();
      inputUpdatedAtRef.current = edit.updatedAt;
      composerDirtyUntilRef.current = edit.dirtyUntil;
      if (activeChatIdRef.current) composerPersistChatRef.current = activeChatIdRef.current;
      apply();
    }
    else startTransition(apply);
  }, dependencies);
  return setInputGuarded;
}

type UseSaveNewChatDraftBindings = {
  authedRef: React.RefObject<boolean | null>;
  newChatDraftRef: React.RefObject<{ draftInput: string; draftReferences: import("@/shared/contracts/chat-client").ReferenceItem[]; }>;
};
export function useSaveNewChatDraft(read: () => UseSaveNewChatDraftBindings, dependencies: React.DependencyList) {
  const saveNewChatDraft = useCallback((draftInput: string, references: ReferenceItem[]) => {
    const {
      authedRef, newChatDraftRef,
    } = read();
    if (!authedRef.current) return;
    const draft = { draftInput, draftReferences: normalizeComposerDraftReferences(references) };
    newChatDraftRef.current = draft;
    void fetch("/api/preferences", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(draft),
    });
  }, dependencies);
  return saveNewChatDraft;
}

type UseResetVoiceComposerBindings = {
  setVoiceRecording: React.Dispatch<React.SetStateAction<boolean>>;
  setVoiceState: React.Dispatch<React.SetStateAction<string>>;
  setVoiceLiveTranscript: React.Dispatch<React.SetStateAction<string>>;
  voiceWaveformRef: React.RefObject<HTMLDivElement | null>;
  setVoiceCancelSignal: React.Dispatch<React.SetStateAction<number>>;
};
export function useResetVoiceComposer(read: () => UseResetVoiceComposerBindings, dependencies: React.DependencyList) {
  const resetVoiceComposer = useCallback(() => {
    const {
      setVoiceRecording, setVoiceState, setVoiceLiveTranscript, voiceWaveformRef, setVoiceCancelSignal,
    } = read();
    setVoiceRecording(false);
    setVoiceState("idle");
    setVoiceLiveTranscript("");
    paintVoiceWaveform(voiceWaveformRef.current, 0);
    setVoiceCancelSignal((current) => current + 1);
  }, dependencies);
  return resetVoiceComposer;
}

type UseObserveQueuedVoiceCorrectionsBindings = {
  voiceDictionaryOwnerRef: React.RefObject<string | undefined>;
  activeChatIdRef: React.RefObject<string | null>;
  queuedVoiceCorrectionsRef: React.RefObject<{ clear: () => void; forget: (chatId: string, ownerId: string, id: string) => void; remember(chatId: string, ownerId: string, id: string, word: string, now?: number): void; accept(chatId: string, ownerId: string, messages: Iterable<{ id: string; role: string; }>, removed?: Iterable<string>, now?: number): string[]; } | null>;
  removedQueueIdsRef: React.RefObject<Map<string, Set<string>>>;
  offerVoiceDictionaryCorrectionRef: React.RefObject<(word: string, ownerId: string, chatId?: string | undefined) => void>;
};
export function useObserveQueuedVoiceCorrections(read: () => UseObserveQueuedVoiceCorrectionsBindings, dependencies: React.DependencyList) {
  const observeQueuedVoiceCorrections = useCallback((chatId: string, messages: ReadonlyArray<{ id: string; role: string }>, isPrivate?: boolean) => {
    const {
      voiceDictionaryOwnerRef, activeChatIdRef, queuedVoiceCorrectionsRef, removedQueueIdsRef,
      offerVoiceDictionaryCorrectionRef,
    } = read();
    const ownerId = voiceDictionaryOwnerRef.current;
    if (!ownerId || isPrivate || activeChatIdRef.current !== chatId) return;
    for (const word of queuedVoiceCorrectionsRef.current!.accept(chatId, ownerId, messages, removedQueueIdsRef.current.get(chatId))) {
      offerVoiceDictionaryCorrectionRef.current(word, ownerId, chatId);
    }
  }, dependencies);
  return observeQueuedVoiceCorrections;
}

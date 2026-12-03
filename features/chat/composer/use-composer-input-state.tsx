"use client";
import { useCallback, useRef, useState } from "react";
import { type SlashTrigger } from "@/features/chat/composer/slash-commands";
import { createQueuedVoiceCorrections, type ComposerVoiceInsertion } from "@/features/chat/composer/voice-dictionary-correction";
import type { ReferenceItem, ReferenceKind } from "@/shared/contracts/chat-client";
import { paintVoiceWaveform } from "@/features/chat/composer/attachment-surfaces";


export function useComposerInputState() {
  const [chatGoal, setChatGoal] = useState("");
  const [chatGoalReferences, setChatGoalReferences] = useState<ReferenceItem[]>([]);
  const [goalCommandEditor, setGoalCommandEditor] = useState<{ chatId: string | null; initialGoal: string; cursor?: number } | null>(null);
  const composerDirtyUntilRef = useRef(0);
  const composerPersistChatRef = useRef<string | null>(null);
  const inputUpdatedAtRef = useRef("");
  const [compressionEnabled, setCompressionEnabled] = useState(false);
  const [compressionMode, setCompressionMode] = useState<"lite" | "standard" | "aggressive" | "ultra" | "rtk" | "stacked">("stacked");
  const [compressionToolResults, setCompressionToolResults] = useState(true);
  const [compressionChatHistory, setCompressionChatHistory] = useState(true);
  const [voiceInputEnabled, setVoiceInputEnabled] = useState(true);
  const [voiceMaxDurationSeconds, setVoiceMaxDurationSeconds] = useState(300);
  const [voiceProvider, setVoiceProvider] = useState<"openai" | "local" | "custom" | "browser">("openai");
  const [voiceModelId, setVoiceModelId] = useState("whisper-1");
  const [voiceRealtime, setVoiceRealtime] = useState(false);
  const [voiceEndpoint, setVoiceEndpoint] = useState("");
  const [voiceConnectionId, setVoiceConnectionId] = useState("");
  const [voiceRecording, setVoiceRecording] = useState(false);
  const [voiceState, setVoiceState] = useState("idle");
  const [voiceLiveTranscript, setVoiceLiveTranscript] = useState("");
  const voiceInsertionRef = useRef<ComposerVoiceInsertion | null>(null);
  const queuedVoiceCorrectionsRef = useRef<ReturnType<typeof createQueuedVoiceCorrections> | null>(null);
  queuedVoiceCorrectionsRef.current ??= createQueuedVoiceCorrections();
  const queuedVoiceToastsRef = useRef(new Map<string | number, { chatId: string; ownerId: string }>());
  const offerVoiceDictionaryCorrectionRef = useRef<(word: string, ownerId: string, chatId?: string) => void>(() => {});
  const [voiceStopSignal, setVoiceStopSignal] = useState(0);
  const [voiceCancelSignal, setVoiceCancelSignal] = useState(0);
  const voiceWaveformRef = useRef<HTMLDivElement>(null);
  const handleVoiceWaveformLevelChange = useCallback((level: number) => {
    paintVoiceWaveform(voiceWaveformRef.current, level);
  }, []);
  const [composerSyncNonce, setComposerSyncNonce] = useState(0);

  const [input, setInputState] = useState("");
  const inputEpochRef = useRef(0);
  const setInput: typeof setInputState = useCallback((next) => {
    inputEpochRef.current += 1;
    setInputState(next);
  }, []);
  const [references, setReferencesState] = useState<ReferenceItem[]>([]);
  const referencesRef = useRef(references);
  const setReferences = useCallback((next: ReferenceItem[] | ((current: ReferenceItem[]) => ReferenceItem[])) => {
    referencesRef.current = typeof next === "function" ? next(referencesRef.current) : next;
    setReferencesState(referencesRef.current);
  }, []);
  const [referenceMenu, setReferenceMenu] = useState<{
    query: string;
    kind: ReferenceKind | null;
    search?: string;
    start: number;
    end: number;
  } | null>(null);
  const referenceSearchInputRef = useRef<HTMLInputElement>(null);
  const [referenceIndex, setReferenceIndex] = useState(0);
  const [slashMenu, setSlashMenu] = useState<{ trigger: SlashTrigger | null; path: string[]; query: string } | null>(null);
  const [slashIndex, setSlashIndex] = useState(0);
  const slashDismissedRef = useRef<string | null>(null);
  const slashSearchInputRef = useRef<HTMLInputElement>(null);
  const composerFormRef = useRef<HTMLFormElement>(null);
  const referenceAutocompleteDismissedRef = useRef<number | null>(null);
  const previousComposerInputRef = useRef("");
  const inputCommitTimerRef = useRef<number>(0);
  const [referenceText, setReferenceText] = useState("");
  const [selectionAction, setSelectionAction] = useState<{ text: string; x: number; y: number } | null>(null);
  const [composerHeight, setComposerHeight] = useState(0);
  const [composerFocused, setComposerFocused] = useState(false);
  const [composerOverflowing, setComposerOverflowing] = useState(false);
  const [composerFullscreen, setComposerFullscreen] = useState(false);
  const [composerMotion, setComposerMotion] = useState<"expand" | "collapse" | null>(null);
  const [mobileKeyboardInset, setMobileKeyboardInset] = useState(0);
  const mobileKeyboardBaselineRef = useRef(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const composerContainerRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const draftInputRef = useRef("");
  const draftInputLoadedRef = useRef(false);
  const newChatDraftRef = useRef({ draftInput: "", draftReferences: [] as ReferenceItem[] });
  return {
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
    referencesRef, setReferences, referenceMenu, setReferenceMenu, referenceSearchInputRef,
    referenceIndex, setReferenceIndex, slashMenu, setSlashMenu, slashIndex, setSlashIndex,
    slashDismissedRef, slashSearchInputRef, composerFormRef, referenceAutocompleteDismissedRef,
    previousComposerInputRef, inputCommitTimerRef, referenceText, setReferenceText, selectionAction,
    setSelectionAction, composerHeight, setComposerHeight, composerFocused, setComposerFocused,
    composerOverflowing, setComposerOverflowing, composerFullscreen, setComposerFullscreen, composerMotion, setComposerMotion,
    mobileKeyboardInset, setMobileKeyboardInset, mobileKeyboardBaselineRef, textareaRef,
    composerContainerRef, fileInputRef, draftInputRef, draftInputLoadedRef, newChatDraftRef,
  };
}

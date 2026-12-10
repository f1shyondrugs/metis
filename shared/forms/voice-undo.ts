/** How long a cancelled voice message can be restored. */
export const VOICE_UNDO_MS = 6_000;
export const VOICE_UNDO_TOAST_ID = "voice-input-undo";

export type SuspendedVoice =
  | { kind: "capture"; pausedAt: number }
  | { kind: "recording"; blob: Blob; duration: number }
  | { kind: "text"; text: string };

/** What the voice component provides; everything else is decided here. */
export type VoiceUndoHost = {
  state: () => string;
  lastRecording: () => { blob: Blob; duration: number } | null;
  /** Pause the live capture without losing it (recorder pause, muted stream). */
  pauseCapture: () => void;
  /** Continue the paused capture; the paused time must not count as recorded. */
  resumeCapture: (pausedMs: number) => void;
  /** Stop an in-flight upload/transcription from delivering a result. */
  invalidateTranscription: () => void;
  /** Show the composer as idle without releasing anything. */
  hide: () => void;
  /** Really discard: stop capture, release the microphone, reset state. */
  discard: () => void;
  transcribe: (blob: Blob, duration: number) => void;
  commitText: (text: string) => void;
  notify: (actions: { restore: () => void; expire: () => void }) => void;
  dismissNotice: () => void;
  now?: () => number;
  setTimer?: (callback: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
};

/**
 * Undoable cancel for voice input. Cancelling hides the recording at once but
 * keeps it: a live capture is paused, an upload keeps its audio. Restore
 * continues exactly that process; when the notice expires it is discarded.
 */
export function createVoiceUndo(host: VoiceUndoHost) {
  const now = host.now ?? Date.now;
  const setTimer = host.setTimer ?? ((callback: () => void, ms: number) => setTimeout(callback, ms));
  const clearTimer = host.clearTimer ?? ((handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>));
  let suspended: SuspendedVoice | null = null;
  let timer: unknown = null;

  const stopTimer = () => {
    if (timer !== null) clearTimer(timer);
    timer = null;
  };

  const restore = () => {
    const entry = suspended;
    if (!entry) return;
    suspended = null;
    stopTimer();
    if (entry.kind === "recording") host.transcribe(entry.blob, entry.duration);
    else if (entry.kind === "text") { if (entry.text) host.commitText(entry.text); }
    else host.resumeCapture(now() - entry.pausedAt);
  };

  return {
    /** The user's Cancel. Returns true once handled (with or without undo). */
    cancel(): boolean {
      if (suspended) return true;
      const state = host.state();
      const recording = host.lastRecording();
      let entry: SuspendedVoice | null = null;
      if (state === "recording") {
        host.pauseCapture();
        entry = { kind: "capture", pausedAt: now() };
      } else if ((state === "uploading" || state === "transcribing") && recording) {
        host.invalidateTranscription();
        entry = { kind: "recording", blob: recording.blob, duration: recording.duration };
      }
      if (!entry) {
        host.discard();
        return true;
      }
      const current = entry;
      suspended = current;
      host.hide();
      const expire = () => { if (suspended === current) host.discard(); };
      stopTimer();
      // The notice normally expires first; this also frees the microphone if it never does.
      timer = setTimer(expire, VOICE_UNDO_MS + 1_000);
      host.notify({ restore, expire });
      return true;
    },
    restore,
    /** Called from the real discard: forget the suspension and close its notice. */
    clear() {
      const had = Boolean(suspended);
      suspended = null;
      stopTimer();
      if (had) host.dismissNotice();
    },
    /** A capture that cannot pause (browser recognition) ended during the undo window. */
    captureEnded(text: string) {
      if (suspended?.kind !== "capture") return false;
      // Keep the entry (also when empty) so the notice still expires normally.
      suspended = { kind: "text", text: text.trim() };
      return true;
    },
    suspended: () => suspended,
  };
}

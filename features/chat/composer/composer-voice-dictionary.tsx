"use client";
import type { ChatSessionSnapshotState } from "@/features/chat/session/chat-session-snapshot-state";
import { toast } from "sonner";


type createComposerVoiceDictionaryActionsBindings = {
  voiceDictionaryOwnerRef: React.RefObject<string | undefined>;
  stateRef: React.RefObject<ChatSessionSnapshotState>;
  activeChatIdRef: React.RefObject<string | null>;
  queuedVoiceToastsRef: React.RefObject<Map<string | number, { chatId: string; ownerId: string; }>>;
  setSettingsTab: React.Dispatch<React.SetStateAction<string>>;
  setSettingsSectionRequest: React.Dispatch<React.SetStateAction<string | null>>;
  setSettingsOpen: (open: boolean) => void;
};
export function createComposerVoiceDictionaryActions({
  voiceDictionaryOwnerRef, stateRef, activeChatIdRef, queuedVoiceToastsRef, setSettingsTab,
  setSettingsSectionRequest, setSettingsOpen,
}: createComposerVoiceDictionaryActionsBindings) {

  function offerVoiceDictionaryCorrection(word: string, ownerId: string, chatId?: string) {
    const inScope = () => voiceDictionaryOwnerRef.current === ownerId && !stateRef.current.incognito &&
      (!chatId || activeChatIdRef.current === chatId);
    if (!inScope()) return;
    let clicked = false;
    const removeToast = () => { queuedVoiceToastsRef.current.delete(id); };
    const id = toast.info("Add transcription correction?", {
      description: word,
      ...(chatId ? { onDismiss: removeToast, onAutoClose: removeToast } : {}),
      action: { label: "Add to dictionary", onClick: async () => {
        removeToast();
        if (clicked || !inScope()) return;
        clicked = true;
        try {
          const response = await fetch("/api/voice/dictionary", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ word, expectedOwnerId: ownerId }),
          });
          const result = await response.json().catch(() => null) as { added?: boolean; error?: string } | null;
          if (!response.ok || typeof result?.added !== "boolean") throw new Error(result?.error || "Could not save dictionary entry.");
          if (!inScope()) return;
          window.dispatchEvent(new Event("metis:voice-dictionary-changed"));
          toast.success(result.added ? "Added to dictionary" : "Already in dictionary", {
            action: { label: "View dictionary", onClick: () => {
              if (!inScope()) return;
              setSettingsTab("general");
              setSettingsSectionRequest("settings-dictionary");
              setSettingsOpen(true);
            } },
          });
        } catch (error) {
          if (inScope()) toast.error(error instanceof Error ? error.message : "Could not save dictionary entry.");
        }
      } },
    });
    if (chatId) queuedVoiceToastsRef.current.set(id, { chatId, ownerId });
  }
  return { offerVoiceDictionaryCorrection };
}

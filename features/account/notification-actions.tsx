"use client";
import { DEFAULT_FINISH_SOUND_URL } from "@/features/settings/sections/finish-sound-storage";


type createNotificationActionsBindings = {
  soundCuesEnabled: boolean;
  finishSound: import("@/features/settings/sections/finish-sound-types").FinishSound | null;
  setAttentionChatIds: React.Dispatch<React.SetStateAction<string[]>>;
  attentionNotifiedRef: React.RefObject<Set<string>>;
};
export function createNotificationActions({
  soundCuesEnabled, finishSound, setAttentionChatIds, attentionNotifiedRef,
}: createNotificationActionsBindings) {

  function playFinishSound() {
    if (!soundCuesEnabled || typeof window === "undefined") return;
    try {
      const audio = new Audio(finishSound?.dataUrl || DEFAULT_FINISH_SOUND_URL);
      audio.volume = 0.8;
      void audio.play();
    } catch {
      // Audio playback can be blocked by browser autoplay policies.
    }
  }

  function notifyAttention(chatId: string, questionId: string, body: string) {
    const notificationKey = `${chatId}:${questionId}`;
    setAttentionChatIds((current) => current.includes(chatId) ? current : [...current, chatId]);
    if (attentionNotifiedRef.current.has(notificationKey)) return;
    attentionNotifiedRef.current.add(notificationKey);

  }
  return { playFinishSound, notifyAttention };
}

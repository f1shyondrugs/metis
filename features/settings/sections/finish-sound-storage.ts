import { clientConfig } from "@/shared/contracts/client-config";
import type { FinishSound } from "@/features/settings/sections/finish-sound-types";

export const FINISH_SOUND_STORAGE_KEY = `${clientConfig.storagePrefix}_finish_sound`;

export const DEFAULT_FINISH_SOUND_URL = "/sounds/agent-completion.mp3";

export function loadFinishSound(): FinishSound | null {
  if (typeof window === "undefined") return null;
  try {
    const parsed: unknown = JSON.parse(
      localStorage.getItem(FINISH_SOUND_STORAGE_KEY) || "null",
    );
    return parsed &&
      typeof parsed === "object" &&
      typeof (parsed as { name?: unknown }).name === "string" &&
      typeof (parsed as { dataUrl?: unknown }).dataUrl === "string"
      ? parsed as FinishSound
      : null;
  } catch {
    return null;
  }
}

export function saveFinishSound(sound: FinishSound | null) {
  if (typeof window === "undefined") return;
  try {
    if (sound) localStorage.setItem(FINISH_SOUND_STORAGE_KEY, JSON.stringify(sound));
    else localStorage.removeItem(FINISH_SOUND_STORAGE_KEY);
  } catch {
    // localStorage may be unavailable or full.
  }
}

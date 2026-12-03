import { MAX_DICTIONARY_WORD_LENGTH } from "../../../shared/forms/voice-dictionary";

export const VOICE_CORRECTION_WINDOW_MS = 15 * 60_000;

export type ComposerVoiceInsertion = {
  prefix: string;
  transcript: string;
  ownerId: string;
  chatId: string | null;
  finalizedAt?: number;
  userEdited?: boolean;
};

type QueueCorrection = { chatId: string; ownerId: string; word: string; expiresAt: number };

/** Keep only the replacement, in this tab, until an authoritative user message appears. */
export function createQueuedVoiceCorrections() {
  const pending = new Map<string, QueueCorrection>();
  function expire(now: number) {
    for (const [id, item] of pending) if (item.expiresAt <= now) pending.delete(id);
  }

  function forget(chatId: string, ownerId: string, id: string) {
    const item = pending.get(id);
    if (item?.chatId === chatId && item.ownerId === ownerId) pending.delete(id);
  }

  return {
    clear: () => pending.clear(),
    forget,
    remember(chatId: string, ownerId: string, id: string, word: string, now = Date.now()) {
      expire(now);
      if (pending.size >= 32) pending.delete(pending.keys().next().value!);
      pending.set(id, { chatId, ownerId, word, expiresAt: now + VOICE_CORRECTION_WINDOW_MS });
    },
    accept(chatId: string, ownerId: string, messages: Iterable<{ id: string; role: string }>, removed: Iterable<string> = [], now = Date.now()) {
      expire(now);
      const words: string[] = [];
      if (!pending.size) return words;
      for (const id of removed) forget(chatId, ownerId, id);
      for (const { id, role } of messages) {
        if (role !== "user") continue;
        const item = pending.get(id);
        if (item?.chatId !== chatId || item.ownerId !== ownerId) continue;
        pending.delete(id);
        words.push(item.word);
      }
      return words;
    },
  };
}

const words = (text: string) => text.match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:['’\-][\p{L}\p{N}][\p{L}\p{M}\p{N}]*)*/gu) ?? [];

/**
 * Recognize one short replacement in the last completed voice insertion.
 * Plain appending, deleting, punctuation changes and edits before the voice
 * segment are not dictionary suggestions. Nothing is stored by detection.
 */
export function voiceDictionaryCorrection(options: {
  insertion: ComposerVoiceInsertion | null;
  text: string;
  ownerId?: string;
  chatId: string | null;
  incognito?: boolean;
  now?: number;
}): string | null {
  const { insertion, text } = options;
  if (!insertion?.userEdited || insertion.finalizedAt === undefined || !options.ownerId || options.incognito ||
      options.ownerId !== insertion.ownerId || options.chatId !== insertion.chatId) return null;
  const elapsed = (options.now ?? Date.now()) - insertion.finalizedAt;
  if (elapsed < 0 || elapsed > VOICE_CORRECTION_WINDOW_MS || !text.startsWith(insertion.prefix)) return null;
  const before = words(insertion.transcript);
  const after = words(text.slice(insertion.prefix.length));
  let left = 0;
  while (left < before.length && left < after.length && before[left] === after[left]) left++;
  let beforeEnd = before.length;
  let afterEnd = after.length;
  while (beforeEnd > left && afterEnd > left && before[beforeEnd - 1] === after[afterEnd - 1]) {
    beforeEnd--;
    afterEnd--;
  }
  const previous = before.slice(left, beforeEnd);
  const replacement = after.slice(left, afterEnd);
  if (!previous.length || !replacement.length || previous.length > 3 || replacement.length > 3) return null;
  // A matching word inside the changed region is evidence of disjoint edits;
  // don't turn several corrections into one compound dictionary entry.
  if (previous.some(word => replacement.includes(word))) return null;
  const phrase = replacement.join(" ");
  return /\p{L}/u.test(phrase) && phrase.length <= MAX_DICTIONARY_WORD_LENGTH ? phrase : null;
}

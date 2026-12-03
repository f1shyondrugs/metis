import { getAuthenticatedUserId } from "@/server/auth/auth";
import { getGlobalModelSettings, saveGlobalModelSettings } from "@/server/db/db-store";
import { normalizeVoiceSettings } from "@/server/agents/shared-context";
import { transaction } from "@/server/db/sqlite";
import { MAX_DICTIONARY_WORD_LENGTH, MAX_DICTIONARY_WORDS, normalizeVoiceDictionary } from "@/shared/forms/voice-dictionary";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const ownerId = await getAuthenticatedUserId(request);
  if (!ownerId) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const body = await request.json().catch(() => null) as { word?: unknown; expectedOwnerId?: unknown } | null;
  if (!body || typeof body.word !== "string" || body.word.length > MAX_DICTIONARY_WORD_LENGTH) {
    return Response.json({ error: "Enter a valid dictionary word or phrase." }, { status: 400 });
  }
  if (body.expectedOwnerId !== ownerId) return Response.json({ error: "The signed-in account changed." }, { status: 409 });
  const [word] = normalizeVoiceDictionary([body.word]);
  if (!word) return Response.json({ error: "Enter a valid dictionary word or phrase." }, { status: 400 });

  // Read and append under the same SQLite write lock. A toast confirms one
  // entry, not a replacement of the list last loaded by the browser.
  const outcome = transaction(() => {
    const current = getGlobalModelSettings(ownerId);
    const dictionary = normalizeVoiceDictionary(current.voiceInput?.dictionary);
    if (dictionary.some(entry => entry.toLocaleLowerCase() === word.toLocaleLowerCase())) return "duplicate";
    if (dictionary.length >= MAX_DICTIONARY_WORDS) return "full";
    saveGlobalModelSettings({
      ...current,
      voiceInput: normalizeVoiceSettings({ ...current.voiceInput, dictionary: [...dictionary, word] }),
    }, ownerId);
    return "added";
  });
  if (outcome === "full") return Response.json({ error: "Dictionary is full. Remove a word to add another." }, { status: 409 });
  return Response.json({ added: outcome === "added" });
}

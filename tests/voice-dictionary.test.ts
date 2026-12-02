import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import { normalizeVoiceDictionary, voiceDictionaryPrompt } from "../shared/forms/voice-dictionary";
import { composerTranscriptInsert } from "../features/chat/composer/composer-send";
import { createQueuedVoiceCorrections, voiceDictionaryCorrection, VOICE_CORRECTION_WINDOW_MS, type ComposerVoiceInsertion } from "../features/chat/composer/voice-dictionary-correction";

const dataDir = mkdtempSync(path.join(os.tmpdir(), "metis-dictionary-test-"));
process.env.CHAT_DATA_DIR = dataDir;
process.env.CHAT_DB_PATH = path.join(dataDir, "chat.sqlite");
process.env.AGENT_CWD = dataDir;
process.env.AI_CHAT_ROOT = dataDir;
process.env.CHAT_PASSWORD = "dictionary-test-password";
process.env.CHAT_LEGACY_HEADER_AUTH = "true";
process.env.OPENAI_API_KEY = "dictionary-test-key";

after(async () => { await rm(dataDir, { recursive: true, force: true }); });

test("dictionary cleans words, deduplicates and bounds malformed input", () => {
  assert.deepEqual(normalizeVoiceDictionary([" Metis AI ", "metis ai", null, "", "After   Effects"]), ["Metis AI", "After Effects"]);
  assert.deepEqual(normalizeVoiceDictionary("wrong"), []);
  assert.equal(normalizeVoiceDictionary(Array.from({ length: 120 }, (_, i) => "word" + i)).length, 100);
  assert.equal(normalizeVoiceDictionary(["x".repeat(200)])[0].length, 100);
  assert.equal(voiceDictionaryPrompt([]), undefined);
  assert.equal(voiceDictionaryPrompt(["Metis AI", "After Effects"]), "Metis AI, After Effects");
});

const now = 1_000_000;
const transcript = "Please open me this in the workspace.";
const full = composerTranscriptInsert("Reminder: ", transcript);
const insertion: ComposerVoiceInsertion = {
  prefix: full.slice(0, full.length - transcript.length), transcript,
  ownerId: "owner-a", chatId: "chat-a", finalizedAt: now - 20, userEdited: true,
};
const correct = (text: string, options: Partial<Parameters<typeof voiceDictionaryCorrection>[0]> = {}) =>
  voiceDictionaryCorrection({ insertion, text, ownerId: "owner-a", chatId: "chat-a", now, ...options });

test("offers only the short corrected word or phrase inside the finished dictation", () => {
  assert.equal(correct("Reminder: Please open Metis in the workspace."), "Metis");
  assert.equal(correct("Reminder: Please open Metis AI in the workspace."), "Metis AI");
  assert.equal(correct("Öffne Zähringen, bitte.", {
    insertion: { ...insertion, prefix: "", transcript: "Öffne Zehringen, bitte." },
  }), "Zähringen");
});

test("does not suggest appended typing, deletion, punctuation, prefix edits or disjoint rewriting", () => {
  assert.equal(correct(full), null);
  assert.equal(correct(full + " Add another task."), null);
  assert.equal(correct("Reminder: Please open in the workspace."), null);
  assert.equal(correct(full.replace(".", "?")), null);
  assert.equal(correct(full.replace("Reminder:", "Normal typing:").replace("me this", "Metis")), null);
  assert.equal(correct(full.replace("Please", "Quickly").replace("me this", "Metis")), null);
  assert.equal(correct(full.replace("me this", "a".repeat(101))), null);
  assert.equal(correct("Ordinary typing only", { insertion: null }), null);
});

test("ignores an interim or untouched insertion, a stale draft, an account/chat switch and incognito", () => {
  const edited = full.replace("me this", "Metis");
  assert.equal(correct(edited, { insertion: { ...insertion, userEdited: false } }), null);
  assert.equal(correct(edited, { insertion: { ...insertion, finalizedAt: undefined } }), null);
  assert.equal(correct(edited, { now: now + VOICE_CORRECTION_WINDOW_MS }), null);
  assert.equal(correct(edited, { ownerId: "owner-b" }), null);
  assert.equal(correct(edited, { chatId: "chat-b" }), null);
  assert.equal(correct(edited, { incognito: true }), null);
});

test("queued replacement waits for an exact persisted user message and is offered just once", () => {
  const pending = createQueuedVoiceCorrections();
  pending.remember("chat-a", "owner-a", "queued-a", "Metis", now);
  const message = { id: "queued-a", role: "user" };
  assert.deepEqual(pending.accept("chat-a", "owner-a", [], [], now), []);
  assert.deepEqual(pending.accept("chat-a", "owner-a", [{ ...message, role: "assistant" }], [], now), []);
  assert.deepEqual(pending.accept("chat-b", "owner-a", [message], [], now), []);
  assert.deepEqual(pending.accept("chat-a", "owner-b", [message], [], now), []);
  assert.deepEqual(pending.accept("chat-a", "owner-a", [message], [], now), ["Metis"]);
  assert.deepEqual(pending.accept("chat-a", "owner-a", [message], [], now), []);
});

test("queued replacements are discarded for removal, account cleanup and expiration", () => {
  const pending = createQueuedVoiceCorrections();
  pending.remember("chat-a", "owner-a", "cancel", "removed", now);
  assert.deepEqual(pending.accept("chat-a", "owner-a", [{ id: "cancel", role: "user" }], ["cancel"], now), []);
  pending.remember("chat-a", "owner-a", "age", "expired", now);
  assert.deepEqual(pending.accept("chat-a", "owner-a", [{ id: "age", role: "user" }], [], now + VOICE_CORRECTION_WINDOW_MS), []);
  pending.remember("chat-a", "owner-a", "logout", "cleared", now);
  pending.clear();
  assert.deepEqual(pending.accept("chat-a", "owner-a", [{ id: "logout", role: "user" }], [], now), []);
});

test("explicit correction appends atomically, retains settings, and stays bound to the confirming account", async () => {
  const { createUser, createUserSession, CHAT_COOKIE } = await import("../server/auth/auth");
  const { PATCH, GET } = await import("../app/api/preferences/route");
  const { POST } = await import("../app/api/voice/dictionary/route");
  const owner = createUser("voice-correction-owner", "test-password");
  const other = createUser("voice-correction-other", "test-password");
  const headers = { "content-type": "application/json", cookie: CHAT_COOKIE + "=" + createUserSession(owner.id).token };
  const otherHeaders = { ...headers, cookie: CHAT_COOKIE + "=" + createUserSession(other.id).token };
  const request = (body: unknown, activeHeaders: HeadersInit = headers) => new Request("http://localhost/api/voice/dictionary", {
    method: "POST", headers: activeHeaders, body: JSON.stringify(body),
  });
  const patch = (dictionary: string[]) => PATCH(new Request("http://localhost/api/preferences", {
    method: "PATCH", headers, body: JSON.stringify({ voiceInput: { dictionary, provider: "local", modelId: "my-whisper" } }),
  }));
  assert.equal((await patch(["Existing"])).status, 200);
  const add = (word: string) => POST(request({ word, expectedOwnerId: owner.id }));
  const [first, second] = await Promise.all([add("Metis AI"), add("Zähringen")]);
  assert.deepEqual(await first.json(), { added: true });
  assert.deepEqual(await second.json(), { added: true });
  assert.deepEqual(await (await add("metis   ai")).json(), { added: false });
  assert.equal((await POST(request({ word: "Cross account", expectedOwnerId: owner.id }, otherHeaders))).status, 409);
  assert.equal((await POST(request({ word: "No login", expectedOwnerId: owner.id }, {}))).status, 401);
  assert.equal((await add(" ".repeat(8))).status, 400);
  assert.equal((await add("x".repeat(101))).status, 400);
  const own = (await (await GET(new Request("http://localhost/api/preferences", { headers }))).json()).settings;
  assert.deepEqual(new Set(own.voiceInput.dictionary), new Set(["Existing", "Metis AI", "Zähringen"]));
  assert.equal(own.voiceInput.provider, "local");
  assert.equal(own.voiceInput.modelId, "my-whisper");
  const foreign = (await (await GET(new Request("http://localhost/api/preferences", { headers: otherHeaders }))).json()).settings;
  assert.equal(foreign.voiceInput?.dictionary?.length ?? 0, 0);
  assert.equal((await patch(Array.from({ length: 100 }, (_, i) => "Entry " + i))).status, 200);
  assert.equal((await add("Too many")).status, 409);
});

test("dictionary persists per owner, survives voice changes, reaches audio request and can be cleared", async () => {
  const { createUser } = await import("../server/auth/auth");
  const { PATCH, GET } = await import("../app/api/preferences/route");
  const { POST } = await import("../app/api/voice/transcribe/route");
  const owner = createUser("dictionary-owner", "test-password");
  const other = createUser("dictionary-other", "test-password");
  const headers = { "content-type": "application/json", "x-chat-password": "dictionary-test-password", "x-chat-username": owner.username };
  const patch = async (voiceInput: object) => {
    const response = await PATCH(new Request("http://localhost/api/preferences", { method: "PATCH", headers, body: JSON.stringify({ voiceInput }) }));
    assert.equal(response.status, 200);
    return (await response.json()).settings.voiceInput;
  };
  await patch({ provider: "openai", modelId: "whisper-1", maxDurationSeconds: 120 });
  const saved = await patch({ dictionary: [" Metis AI ", "After Effects"] });
  assert.equal(saved.modelId, "whisper-1");
  assert.equal(saved.maxDurationSeconds, 120);
  assert.deepEqual((await patch({ maxDurationSeconds: 60 })).dictionary, ["Metis AI", "After Effects"]);
  const own = await GET(new Request("http://localhost/api/preferences", { headers }));
  assert.deepEqual((await own.json()).settings.voiceInput.dictionary, ["Metis AI", "After Effects"]);
  const otherResponse = await GET(new Request("http://localhost/api/preferences", { headers: { ...headers, "x-chat-username": other.username } }));
  assert.equal((await otherResponse.json()).settings.voiceInput?.dictionary?.length ?? 0, 0);
  const originalFetch = globalThis.fetch;
  let captured: FormData | undefined;
  globalThis.fetch = async (_input, init) => {
    captured = init?.body as FormData;
    return Response.json({ text: "Metis AI uses After Effects." });
  };
  const transcribe = async () => {
    const form = new FormData();
    form.append("file", new File(["fake-audio"], "test.webm", { type: "audio/webm" }));
    form.append("durationSeconds", "1");
    form.append("modelId", "whisper-1");
    const response = await POST(new Request("http://localhost/api/voice/transcribe", { method: "POST", headers: { "x-chat-password": headers["x-chat-password"], "x-chat-username": headers["x-chat-username"] }, body: form }));
    assert.equal(response.status, 200, JSON.stringify(await response.json()));
  };
  try {
    await transcribe();
    assert.equal(captured?.get("prompt"), "Metis AI, After Effects");
    await patch({ dictionary: [] });
    await transcribe();
    assert.equal(captured?.has("prompt"), false);
  } finally { globalThis.fetch = originalFetch; }
  const denied = await PATCH(new Request("http://localhost/api/preferences", { method: "PATCH", body: JSON.stringify({ voiceInput: { dictionary: ["unauthorized"] } }) }));
  assert.equal(denied.status, 401);
});

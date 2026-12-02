import { createHash } from "node:crypto";
import { getNote } from "@/server/agents/shared-context";
import type { Chat, SharedNote } from "@/server/db/store";

export const MAX_CHAT_SHARE_NOTES = 6;
const MAX_PIN_CANDIDATES = 24;
const MAX_SHARED_NOTE_LENGTH = 16_000;

export type ChatShareNoteSelection = { id: string; revision: string };
export type ChatShareNoteChange = { shareId: string; id: string; publish: boolean; expectedRevision?: string };
export type ChatShareNoteSetting = { id: string; title: string; state: "not-shared" | "shared" | "changed" | "unavailable"; revision?: string };
export type PublicChatNoteArtifact = { title: string; text: string };

function notesOwner(chat: Chat) {
  return !chat.incognito && !chat.projectId ? chat.ownerId : undefined;
}

function eligibleNote(id: string, ownerId: string): SharedNote | null {
  const note = getNote(id, ownerId);
  if (!note || note.ownerId !== ownerId || note.archived || note.projectId || note.issueId || note.asset ||
      note.scope !== "global" || (note.kind && note.kind !== "note") ||
      typeof note.title !== "string" || typeof note.content !== "string" ||
      note.content.length > MAX_SHARED_NOTE_LENGTH) return null;
  return note;
}

function revision(note: SharedNote) {
  return createHash("sha256").update(JSON.stringify([note.id, note.version, note.updatedAt, note.title, note.content])).digest("hex");
}

function selectedNotes(chat: Chat): ChatShareNoteSelection[] {
  const value = chat.share?.noteArtifacts;
  if (!Array.isArray(value)) return [];
  return value.slice(0, MAX_CHAT_SHARE_NOTES).filter(item =>
    item && typeof item.id === "string" && item.id.length > 0 && item.id.length <= 128 &&
    typeof item.revision === "string" && /^[0-9a-f]{64}$/.test(item.revision));
}

function pinnedNotes(chat: Chat) {
  const value = chat.sessionState?.pinnedNoteIds;
  return Array.isArray(value) ? value.filter(id => typeof id === "string").slice(0, MAX_PIN_CANDIDATES) : [];
}

export function changeChatShareNote(chat: Chat, actorId: string | undefined, change: ChatShareNoteChange) {
  const ownerId = notesOwner(chat);
  if (!chat.share || chat.share.id !== change.shareId || !ownerId || actorId !== ownerId) return null;
  const previous = selectedNotes(chat);
  const next = previous.filter(item => item.id !== change.id);
  if (!change.publish) return next;
  // An already-selected note can be explicitly republished after editing.
  if ((!pinnedNotes(chat).includes(change.id) && next.length === previous.length) ||
      next.length >= MAX_CHAT_SHARE_NOTES) return null;
  const note = eligibleNote(change.id, ownerId);
  if (!note) return null;
  const currentRevision = revision(note);
  return change.expectedRevision === currentRevision ? [...next, { id: note.id, revision: currentRevision }] : null;
}

/** Only the authenticated personal chat owner gets candidate IDs or unpublished titles. */
export function chatShareNoteSettings(chat: Chat, actorId: string): ChatShareNoteSetting[] | undefined {
  const ownerId = notesOwner(chat);
  if (!ownerId || actorId !== ownerId) return undefined;
  const selections = new Map(selectedNotes(chat).map(item => [item.id, item.revision]));
  return [...new Set([...selections.keys(), ...pinnedNotes(chat)])].flatMap((id): ChatShareNoteSetting[] => {
    const note = eligibleNote(id, ownerId);
    const savedRevision = selections.get(id);
    if (!note) return savedRevision ? [{ id, title: "Unavailable note", state: "unavailable" }] : [];
    const currentRevision = revision(note);
    return [{ id, title: note.title, revision: currentRevision, state: savedRevision ? savedRevision === currentRevision ? "shared" : "changed" : "not-shared" }];
  });
}

/** A first share previews only bounded, currently pinned and eligible notes. */
export function defaultChatShareNotes(chat: Chat, actorId: string) {
  return (chatShareNoteSettings(chat, actorId) ?? []).flatMap(note =>
    note.state === "not-shared" && note.revision
      ? [{ id: note.id, title: note.title, revision: note.revision }]
      : []).slice(0, MAX_CHAT_SHARE_NOTES);
}

/** Commit exactly the previewed revisions; reject stale or foreign selections atomically. */
export function validateInitialChatShareNotes(chat: Chat, actorId: string | undefined, requested: ChatShareNoteSelection[]) {
  if (chat.share || requested.length > MAX_CHAT_SHARE_NOTES) return null;
  if (!requested.length) return [];
  if (!actorId || notesOwner(chat) !== actorId) return null;
  const eligible = new Map(defaultChatShareNotes(chat, actorId).map(note => [note.id, note.revision]));
  const seen = new Set<string>();
  for (const note of requested) {
    if (seen.has(note.id) || eligible.get(note.id) !== note.revision) return null;
    seen.add(note.id);
  }
  return requested.map(({ id, revision }) => ({ id, revision }));
}

/** Invoked only after validating the public share/password. No IDs, assets, link resolution or descendants. */
export function publicChatNoteArtifacts(chat: Chat): PublicChatNoteArtifact[] {
  const ownerId = notesOwner(chat);
  if (!ownerId || !chat.share?.active) return [];
  return selectedNotes(chat).flatMap(({ id, revision: saved }): PublicChatNoteArtifact[] => {
    const note = eligibleNote(id, ownerId);
    return note && revision(note) === saved ? [{ title: note.title, text: note.content }] : [];
  });
}

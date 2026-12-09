import type { SharedNote } from "@/server/db/store";

/**
 * Bounded results for the agent's list_notes / search_notes tools. Returning
 * every matching page with its whole content produced answers of 90–530 KB that
 * the model could not read; searches now return short snippets and a page is
 * read in full by its ID.
 */
export const NOTE_SEARCH_DEFAULT_LIMIT = 20;
export const NOTE_SEARCH_MAX_LIMIT = 50;
export const NOTE_LIST_DEFAULT_LIMIT = 50;
export const NOTE_LIST_MAX_LIMIT = 200;
export const NOTE_LIST_CONTENT_CHARS = 500;
const SNIPPET_RADIUS = 110;
const MAX_SNIPPETS = 3;
const PREVIEW_CHARS = 200;

export function noteLimit(value: unknown, fallback: number, max: number) {
  const requested = typeof value === "number" && Number.isFinite(value) ? Math.floor(value) : fallback;
  return Math.min(max, Math.max(1, requested));
}

/** Editor-only block copies (```metis-block {json}```) are noise for a reader. */
export function readableNoteText(content: string) {
  return content.replace(/```metis-block[\s\S]*?```/g, " ").replace(/\s+/g, " ").trim();
}

export function noteSnippets(content: string, query: string) {
  const text = readableNoteText(content);
  const needle = query.trim().toLocaleLowerCase();
  if (!text) return [];
  const haystack = text.toLocaleLowerCase();
  const snippets: string[] = [];
  let from = 0;
  let lastEnd = -1;
  while (needle && snippets.length < MAX_SNIPPETS) {
    const at = haystack.indexOf(needle, from);
    if (at < 0) break;
    from = at + needle.length;
    if (at < lastEnd) continue; // overlaps the previous snippet
    const start = Math.max(0, at - SNIPPET_RADIUS);
    const end = Math.min(text.length, at + needle.length + SNIPPET_RADIUS);
    snippets.push(`${start > 0 ? "…" : ""}${text.slice(start, end)}${end < text.length ? "…" : ""}`);
    lastEnd = end;
  }
  if (!snippets.length) snippets.push(text.length > PREVIEW_CHARS ? `${text.slice(0, PREVIEW_CHARS)}…` : text);
  return snippets;
}

type NoteLike = SharedNote & { childCount?: number; hasChildren?: boolean };

function noteSummary(note: NoteLike) {
  return {
    id: note.id,
    title: note.title,
    kind: note.kind ?? "note",
    scope: note.scope,
    projectId: note.projectId ?? null,
    parentId: note.parentId ?? null,
    chatId: note.chatId,
    updatedAt: note.updatedAt,
    archived: note.archived,
    version: note.version,
    childCount: note.childCount ?? 0,
    contentLength: note.content.length,
  };
}

/** Title matches first, then the most recently edited page. */
export function searchNoteResults(notes: NoteLike[], query: string, limit: number) {
  const needle = query.trim().toLocaleLowerCase();
  const ranked = notes
    .map((note) => ({ note, title: needle ? note.title.toLocaleLowerCase().includes(needle) : false }))
    .sort((a, b) => Number(b.title) - Number(a.title) || b.note.updatedAt.localeCompare(a.note.updatedAt));
  const hits = ranked.slice(0, limit).map(({ note }) => ({
    ...noteSummary(note),
    snippets: noteSnippets(note.content, query),
  }));
  return { notes: hits, total: ranked.length, returned: hits.length, truncated: ranked.length > hits.length };
}

/** Same page objects as before, but with a bounded content excerpt. */
export function listNoteResults(notes: NoteLike[], limit: number, contentChars = NOTE_LIST_CONTENT_CHARS) {
  const page = notes.slice(0, limit).map((note) => {
    const truncated = note.content.length > contentChars;
    return {
      ...note,
      content: truncated ? note.content.slice(0, contentChars) : note.content,
      contentLength: note.content.length,
      contentTruncated: truncated,
    };
  });
  return { notes: page, total: notes.length, returned: page.length, truncated: notes.length > page.length };
}

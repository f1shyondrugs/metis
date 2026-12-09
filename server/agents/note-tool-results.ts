import type { SharedNote } from "@/server/db/store";

/**
 * Bounded results for the agent's list_notes / search_notes tools, shaped like
 * a file search: a hit is the page's title and ID plus a few matching lines as
 * `line: text`. Returning every matching page with its whole content produced
 * answers of 90–530 KB that the model could not read. A page is then read in
 * line ranges, with the same numbering the search reported.
 */
export const NOTE_SEARCH_DEFAULT_LIMIT = 15;
export const NOTE_SEARCH_MAX_LIMIT = 50;
export const NOTE_LIST_DEFAULT_LIMIT = 50;
export const NOTE_LIST_MAX_LIMIT = 200;
export const NOTE_READ_DEFAULT_LINES = 300;
export const NOTE_READ_MAX_LINES = 1_000;
const NOTE_READ_MAX_CHARS = 30_000;
const MATCH_LINES_PER_PAGE = 3;
const LINE_CHARS = 140;
const PREVIEW_CHARS = 160;

export type NoteSearchField = "title" | "content" | "both";

export function noteLimit(value: unknown, fallback: number, max: number) {
  const requested = typeof value === "number" && Number.isFinite(value) ? Math.floor(value) : fallback;
  return Math.min(max, Math.max(1, requested));
}

export function noteSearchField(value: unknown): NoteSearchField {
  return value === "title" || value === "content" ? value : "both";
}

const normalize = (value: string) => value.toLocaleLowerCase();
export const noteSearchTerms = (query: string) => normalize(query).split(/\s+/).filter(Boolean);

type Line = { number: number; text: string };

/** Content lines with their real 1-based numbers; the editor's ```metis-block``` copies are skipped. */
function readableLines(content: string): Line[] {
  const lines: Line[] = [];
  let fenced = false;
  content.split("\n").forEach((raw, index) => {
    const trimmed = raw.trim();
    if (trimmed.startsWith("```")) {
      if (fenced) { fenced = false; return; }
      if (trimmed.startsWith("```metis-block")) { fenced = true; return; }
    }
    if (fenced || !trimmed) return;
    lines.push({ number: index + 1, text: trimmed.replace(/\s+/g, " ") });
  });
  return lines;
}

function clip(text: string, terms: string[]) {
  if (text.length <= LINE_CHARS) return text;
  const lower = normalize(text);
  const at = Math.min(...terms.map((term) => lower.indexOf(term)).filter((position) => position >= 0), text.length);
  const start = Math.max(0, Math.min(at - 50, text.length - LINE_CHARS));
  const end = Math.min(text.length, start + LINE_CHARS);
  return `${start > 0 ? "…" : ""}${text.slice(start, end)}${end < text.length ? "…" : ""}`;
}

/** The best matching lines: lines with every term if there are any, else most terms first; shown in document order. */
export function noteMatchLines(content: string, terms: string[]) {
  const scored = readableLines(content)
    .map((line) => {
      const lower = normalize(line.text);
      return { line, score: terms.filter((term) => lower.includes(term)).length };
    })
    .filter((entry) => entry.score > 0);
  // Lines holding every word beat lines holding only some of them.
  const top = Math.max(0, ...scored.map((entry) => entry.score));
  const strong = top === terms.length ? scored.filter((entry) => entry.score === top) : scored;
  const best = [...strong].sort((a, b) => b.score - a.score || a.line.number - b.line.number).slice(0, MATCH_LINES_PER_PAGE);
  return {
    matchCount: strong.length,
    matches: best.sort((a, b) => a.line.number - b.line.number).map(({ line }) => `${line.number}: ${clip(line.text, terms)}`),
  };
}

type NoteLike = SharedNote & { childCount?: number; hasChildren?: boolean };

const lineCount = (content: string) => (content ? content.split("\n").length : 0);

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
    lines: lineCount(note.content),
  };
}

/**
 * Pages whose title and/or content contain every search term. Title matches
 * come first, then the most recently edited page.
 */
export function searchNoteResults(notes: NoteLike[], query: string, limit: number, field: NoteSearchField = "both") {
  const terms = noteSearchTerms(query);
  const ranked = notes
    .map((note) => {
      const title = normalize(note.title);
      const body = normalize(note.content);
      const inTitle = terms.length > 0 && terms.every((term) => title.includes(term));
      const inContent = terms.length > 0 && terms.every((term) => body.includes(term));
      const inEither = terms.length > 0 && terms.every((term) => title.includes(term) || body.includes(term));
      const matched = field === "title" ? inTitle : field === "content" ? inContent : inEither;
      return { note, inTitle, matched };
    })
    .filter((entry) => entry.matched || terms.length === 0)
    .sort((a, b) => Number(b.inTitle) - Number(a.inTitle) || b.note.updatedAt.localeCompare(a.note.updatedAt));
  const hits = ranked.slice(0, limit).map(({ note, inTitle }) => {
    const lines = field === "title" || !terms.length ? { matchCount: 0, matches: [] as string[] } : noteMatchLines(note.content, terms);
    return {
      id: note.id,
      title: note.title,
      projectId: note.projectId ?? null,
      updatedAt: note.updatedAt,
      lines: lineCount(note.content),
      matchedIn: [...(inTitle ? ["title"] : []), ...(lines.matchCount ? ["content"] : [])],
      matchCount: lines.matchCount,
      matches: lines.matches,
    };
  });
  return { notes: hits, total: ranked.length, returned: hits.length, truncated: ranked.length > hits.length };
}

/** Page metadata and a one-line preview, no content. */
export function listNoteResults(notes: NoteLike[], limit: number) {
  const page = notes.slice(0, limit).map((note) => {
    const first = readableLines(note.content)[0]?.text ?? "";
    return {
      ...noteSummary(note),
      preview: first.length > PREVIEW_CHARS ? `${first.slice(0, PREVIEW_CHARS)}…` : first,
      ...(note.todos?.length ? { todos: note.todos } : {}),
    };
  });
  return { notes: page, total: notes.length, returned: page.length, truncated: notes.length > page.length };
}

/** One page read by line range, like a file read: numbering matches the search hits. */
export function readNoteLines(note: NoteLike, fromLine: unknown, count: unknown) {
  const all = note.content.split("\n");
  const start = noteLimit(fromLine, 1, Math.max(1, all.length));
  const wanted = noteLimit(count, NOTE_READ_DEFAULT_LINES, NOTE_READ_MAX_LINES);
  let end = Math.min(all.length, start - 1 + wanted);
  let text = all.slice(start - 1, end).join("\n");
  if (text.length > NOTE_READ_MAX_CHARS) {
    // Cut on a whole line so nextFromLine continues exactly where this stopped.
    const lines = all.slice(start - 1, end);
    let used = 0;
    let keep = 0;
    for (const line of lines) {
      if (keep > 0 && used + line.length + 1 > NOTE_READ_MAX_CHARS) break;
      used += line.length + 1;
      keep += 1;
    }
    end = start - 1 + keep;
    text = lines.slice(0, keep).join("\n");
  }
  return {
    ...noteSummary(note),
    content: text,
    fromLine: start,
    toLine: end,
    truncated: end < all.length,
    ...(end < all.length ? { nextFromLine: end + 1 } : {}),
  };
}

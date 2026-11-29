import type { Node } from "@tiptap/pm/model";

export const DOCUMENT_FIND_EVENT = "metis:document-find";
const selector = "[data-document-find-target]";
export const DOCUMENT_FIND_LIMIT = 2000;

export function isDocumentFindShortcut(event: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey" | "isComposing" | "defaultPrevented">) {
  return !event.defaultPrevented && !event.isComposing && !event.altKey && !event.shiftKey
    && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f";
}

/** The caller supplies the currently visible workspace; never search another pane. */
export function requestDocumentFind(scope: Element | null, source: Element | null) {
  if (!scope) return false;
  const focused = source?.closest(selector);
  const targets = scope.querySelectorAll(selector);
  const available = (element: Element) => !element.closest("[hidden], [inert]") && element.getClientRects().length > 0;
  const dispatch = (element: Element) => available(element)
    && !element.dispatchEvent(new Event(DOCUMENT_FIND_EVENT, { cancelable: true }));
  if (focused && scope.contains(focused) && dispatch(focused)) return true;
  for (const element of targets) if (element !== focused && dispatch(element)) return true;
  return false;
}

export type FindRange = { from: number; to: number };

export function findTextRanges(text: string, query: string, limit = DOCUMENT_FIND_LIMIT): FindRange[] {
  if (!query || limit < 1) return [];
  const matches: FindRange[] = [];
  const pattern = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu");
  for (const match of text.matchAll(pattern)) {
    matches.push({ from: match.index, to: match.index + match[0].length });
    if (matches.length >= limit) break;
  }
  return matches;
}

export function findRichTextRanges(doc: Node, query: string): FindRange[] {
  if (!query) return [];
  const matches: FindRange[] = [];
  doc.descendants((block, pos) => {
    if (matches.length >= DOCUMENT_FIND_LIMIT) return false;
    if (!block.isTextblock) return true;
    let offset = 0;
    let start = 0;
    let text = "";
    const flush = () => {
      for (const item of findTextRanges(text, query, DOCUMENT_FIND_LIMIT - matches.length)) {
        matches.push({ from: pos + 1 + start + item.from, to: pos + 1 + start + item.to });
      }
      text = "";
    };
    block.forEach(inline => {
      if (inline.isText) {
        if (!text) start = offset;
        text += inline.text;
      } else flush(); // Never manufacture a match across an inline atom or break.
      offset += inline.nodeSize;
    });
    flush();
    return false;
  });
  return matches;
}

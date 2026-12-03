"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { ChevronDown, ChevronUp, Search, X } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { DOCUMENT_FIND_EVENT, DOCUMENT_FIND_LIMIT, isDocumentFindShortcut } from "@/shared/editor/document-find";

export function useDocumentFindTarget(root: RefObject<HTMLElement | null>, openFind: () => boolean, enabled = true) {
  const openRef = useRef(openFind);
  openRef.current = openFind;
  useEffect(() => {
    const element = root.current;
    if (!element || !enabled) return;
    const open = (event: Event) => { if (openRef.current()) event.preventDefault(); };
    const key = (event: KeyboardEvent) => { if (isDocumentFindShortcut(event)) open(event); };
    element.addEventListener(DOCUMENT_FIND_EVENT, open);
    element.addEventListener("keydown", key);
    return () => {
      element.removeEventListener(DOCUMENT_FIND_EVENT, open);
      element.removeEventListener("keydown", key);
    };
  }, [root, enabled]);
}

export function useDocumentFind(root: RefObject<HTMLElement | null>, enabled = true) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  useDocumentFindTarget(root, () => {
    if (!open) {
      previousFocus.current = document.activeElement instanceof HTMLElement && root.current?.contains(document.activeElement)
        ? document.activeElement : null;
      setOpen(true);
    } else {
      input.current?.focus();
      input.current?.select();
    }
    return true;
  }, enabled);
  useEffect(() => { if (open) input.current?.focus(); }, [open]);
  return {
    open, query, index, input,
    setQuery(value: string) { setQuery(value); setIndex(0); },
    cycle(step: number, count: number) {
      if (count) setIndex(current => (current % count + step + count) % count);
    },
    close() {
      setOpen(false);
      setQuery("");
      setIndex(0);
      previousFocus.current?.focus({ preventScroll: true });
    },
  };
}

export function DocumentFindBar({ find, count }: { find: ReturnType<typeof useDocumentFind>; count: number }) {
  if (!find.open) return null;
  const current = count ? find.index % count + 1 : 0;
  return <div data-document-find-ui role="search" aria-label="Find in document"
    className="sticky top-0 z-20 flex flex-wrap items-center gap-1 rounded-md border border-border bg-popover p-1 text-popover-foreground"
    onKeyDown={event => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); find.close(); }
      else if (event.key === "Enter" && event.target === find.input.current) {
        event.preventDefault(); event.stopPropagation(); find.cycle(event.shiftKey ? -1 : 1, count);
      }
    }}>
    <Search className="ml-1 size-4 shrink-0 text-muted-foreground" aria-hidden="true"/>
    <Input ref={find.input} className="h-8 min-w-20 flex-1 text-sm" aria-label="Find in document" placeholder="Find in document"
      value={find.query} maxLength={250} onChange={event => find.setQuery(event.target.value)} />
    <span role="status" aria-live="polite" className="min-w-12 text-center text-xs tabular-nums text-muted-foreground">
      {find.query ? count ? `${current} / ${count}${count === DOCUMENT_FIND_LIMIT ? "+" : ""}` : "No matches" : "0 / 0"}
    </span>
    <Button type="button" size="icon-xs" variant="ghost" aria-label="Previous document match" disabled={!count} onClick={() => find.cycle(-1, count)}><ChevronUp className="size-4" /></Button>
    <Button type="button" size="icon-xs" variant="ghost" aria-label="Next document match" disabled={!count} onClick={() => find.cycle(1, count)}><ChevronDown className="size-4" /></Button>
    <Button type="button" size="icon-xs" variant="ghost" aria-label="Close document find" onClick={find.close}><X className="size-4" /></Button>
  </div>;
}

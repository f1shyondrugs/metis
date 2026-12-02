"use client";

import { useContext, useEffect, useMemo, useRef } from "react";
import { Compartment, EditorState, Transaction } from "@codemirror/state";
import { Decoration, EditorView, keymap, placeholder } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { markdown } from "@codemirror/lang-markdown";
import { createEditorValueSync } from "@/shared/editor/editor-value-sync";
import { minimalMarkdownChange } from "@/shared/editor/markdown-editor";
import { markdownLengthChangeFitsLimit } from "@/shared/editor/shared-markdown-editor";
import { resolveMarkdownSourceLocation } from "@/shared/editor/markdown-source-location";
import type { WorkspaceFileLocation } from "@/shared/attachments/workspace-file-link";
import { NotesSpellcheckContext } from "./spellcheck-context";
import { notesSpellcheckAttributes } from "@/shared/editor/notes-spellcheck";
import { DocumentFindBar, useDocumentFind } from "@/shared/editor/document-find-view";
import { findTextRanges } from "@/shared/editor/document-find";
import "./block-editor.css";

export function MarkdownSourceEditor({ value, onChange, disabled, maxLength, ariaLabel, placeholderText, autoFocus, sourceLocation, onExceeded, onFiles }: {
  value: string; onChange: (value: string) => void; disabled: boolean; maxLength: number; ariaLabel: string; placeholderText?: string;
  autoFocus?: boolean; sourceLocation?: WorkspaceFileLocation | null; onExceeded: () => void; onFiles: (files: File[]) => Promise<void>;
}) {
  const spellcheckChoice = useContext(NotesSpellcheckContext);
  const findRoot = useRef<HTMLDivElement>(null);
  const host = useRef<HTMLDivElement>(null), view = useRef<EditorView | null>(null);
  const find = useDocumentFind(findRoot);
  const findQuery = find.open ? find.query : "";
  const matches = useMemo(() => findQuery ? findTextRanges(value.replace(/\r\n/g, "\n"), findQuery) : [], [value, findQuery]);
  const activeMatch = matches.length ? find.index % matches.length : -1;
  const callback = useRef(onChange), current = useRef(value), syncing = useRef(false);
  const valueSync = useRef(createEditorValueSync(value));
  const settings = useRef({ disabled, maxLength, onExceeded, onFiles }); settings.current = { disabled, maxLength, onExceeded, onFiles };
  const config = useMemo(() => new Compartment(), []), highlights = useMemo(() => new Compartment(), []);
  const findHighlights = useMemo(() => new Compartment(), []);
  callback.current = onChange;
  useEffect(() => {
    if (!host.current) return;
    const instance = new EditorView({
      parent: host.current,
      state: EditorState.create({ doc: current.current, extensions: [
        markdown(), history(), keymap.of([...defaultKeymap, ...historyKeymap]), EditorView.lineWrapping,
        EditorState.lineSeparator.of(current.current.includes("\r\n") ? "\r\n" : "\n"),
        config.of([EditorState.readOnly.of(disabled), EditorView.editable.of(!disabled),
          placeholder(placeholderText || "Write Markdown…"), EditorView.contentAttributes.of({ "aria-label": ariaLabel, ...notesSpellcheckAttributes(spellcheckChoice) })]),
        highlights.of([]), findHighlights.of([]),
        EditorState.changeFilter.of((transaction) => {
          if (syncing.current) return true;
          if (settings.current.disabled) return false;
          const separatorExtra = (transaction.startState.facet(EditorState.lineSeparator) || "\n").length - 1;
          const previousLength = transaction.startState.doc.length + (transaction.startState.doc.lines - 1) * separatorExtra;
          const nextLength = transaction.newDoc.length + (transaction.newDoc.lines - 1) * separatorExtra;
          if (markdownLengthChangeFitsLimit(previousLength, nextLength, settings.current.maxLength)) return true;
          settings.current.onExceeded(); return false;
        }),
        EditorView.domEventHandlers({
          paste(event) { const files = Array.from(event.clipboardData?.files || []); if (!files.length) return false; event.preventDefault(); void settings.current.onFiles(files); return true; },
          drop(event) { const files = Array.from(event.dataTransfer?.files || []); if (!files.length) return false; event.preventDefault(); void settings.current.onFiles(files); return true; },
        }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged && !syncing.current) {
            current.current = update.state.sliceDoc();
            valueSync.current.published(current.current);
            // Synchronous by contract: parent Save/navigation must see the very last keystroke.
            callback.current(current.current);
          }
        }),
      ] }),
    });
    view.current = instance; if (autoFocus) instance.focus();
    return () => { view.current = null; instance.destroy(); };
    // Source instance owns cursor/history. Changing props is handled through compartments below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    const instance = view.current; if (!instance) return;
    instance.dispatch({ effects: config.reconfigure([
      EditorState.readOnly.of(disabled), EditorView.editable.of(!disabled), placeholder(placeholderText || "Write Markdown…"),
      EditorView.contentAttributes.of({ "aria-label": ariaLabel, ...notesSpellcheckAttributes(spellcheckChoice) }),
    ]) });
  }, [ariaLabel, config, disabled, placeholderText, spellcheckChoice]);
  useEffect(() => {
    if (!valueSync.current.receive(value)) return;
    current.current = value;
    const instance = view.current; if (!instance) return;
    const change = minimalMarkdownChange(instance.state.doc.toString(), instance.state.toText(value).toString());
    if (change) { syncing.current = true; try { instance.dispatch({ changes: change, annotations: Transaction.addToHistory.of(false) }); } finally { syncing.current = false; } }
  }, [value]);
  useEffect(() => {
    const instance = view.current; if (!instance || !sourceLocation) return;
    const location = resolveMarkdownSourceLocation(instance.state.doc.toString(), sourceLocation);
    const ranges = location.changes.filter((change) => change.to > change.from).map((change) =>
      Decoration.mark({ class: "notes-source-change notes-source-change-" + change.kind }).range(change.from, change.to));
    instance.dispatch({ selection: { anchor: location.from, head: location.to },
      effects: [highlights.reconfigure(EditorView.decorations.of(Decoration.set(ranges, true))), EditorView.scrollIntoView(location.from, { y: "center" })] });
    instance.focus();
  }, [sourceLocation, highlights]);
  useEffect(() => {
    const instance = view.current; if (!instance) return;
    const ranges = matches.filter(({ to }) => to <= instance.state.doc.length).map(({ from, to }, index) =>
      Decoration.mark({ class: index === activeMatch ? "notes-find-current" : "notes-find-match" }).range(from, to));
    const active = matches[activeMatch];
    const effects = [findHighlights.reconfigure(EditorView.decorations.of(Decoration.set(ranges, true))),
      ...(active && active.to <= instance.state.doc.length ? [EditorView.scrollIntoView(active.from, { y: "center" })] : [])];
    instance.dispatch({ effects, annotations: Transaction.addToHistory.of(false) });
  }, [activeMatch, findHighlights, matches]);
  return <div ref={findRoot} data-document-find-target="">
    <DocumentFindBar find={find} count={matches.length} />
    <div ref={host} className="notes-markdown-source" />
  </div>;
}

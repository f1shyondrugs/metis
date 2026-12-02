import { Extension } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import type { FindRange } from "@/shared/editor/document-find";

export const notesFindDecorations = new PluginKey<DecorationSet>("metisDocumentFind");
type FindState = { matches: FindRange[]; active: number };

export const NotesFindDecoration = Extension.create({
  name: "metisDocumentFind",
  addProseMirrorPlugins() {
    return [new Plugin({
      key: notesFindDecorations,
      state: {
        init: () => DecorationSet.empty,
        apply(transaction, previous) {
          const state = transaction.getMeta(notesFindDecorations) as FindState | undefined;
          if (!state) return previous.map(transaction.mapping, transaction.doc);
          return DecorationSet.create(transaction.doc, state.matches.map(({ from, to }, index) =>
            Decoration.inline(from, to, { class: index === state.active ? "notes-find-current" : "notes-find-match" })));
        },
      },
      props: { decorations: state => notesFindDecorations.getState(state) },
    })];
  },
});

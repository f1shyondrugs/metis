import { useEffect, useRef, type RefObject } from "react";

type Caret = {
  draft: string;
  start: number;
  end: number;
  direction: "forward" | "backward" | "none";
  scrollTop: number;
};

/** This tab's bounded selection history. It never changes, sends, or writes a draft. */
export function createComposerCaretMemory() {
  const saved = new Map<string, Caret>();
  return {
    clear: () => saved.clear(),
    remember(scope: string, editor: HTMLTextAreaElement) {
      saved.delete(scope);
      if (!editor.value || editor.value.length > 100_000) return;
      if (saved.size >= 24) saved.delete(saved.keys().next().value!);
      saved.set(scope, {
        draft: editor.value,
        start: editor.selectionStart,
        end: editor.selectionEnd,
        direction: editor.selectionDirection,
        scrollTop: editor.scrollTop,
      });
    },
    get: (scope: string) => saved.get(scope),
  };
}

export function restoreComposerCaret(editor: HTMLTextAreaElement, caret: Caret | undefined, context: {
  active: Element | null;
  body: HTMLElement;
  mayRefocus: boolean;
}) {
  if (!caret || editor.value !== caret.draft || editor.disabled || editor.readOnly) return false;
  const { active, body, mayRefocus } = context;
  if (active !== editor && active && active !== body) {
    // Restore the selection without taking focus away from a clicked chat or another input.
    if (mayRefocus) return false;
  } else if (mayRefocus && active !== editor) {
    editor.focus({ preventScroll: true });
  }
  if (editor.selectionStart !== caret.start || editor.selectionEnd !== caret.end || editor.selectionDirection !== caret.direction) {
    editor.setSelectionRange(caret.start, caret.end, caret.direction);
  }
  editor.scrollTop = caret.scrollTop;
  return true;
}

export function useComposerResume(ref: RefObject<HTMLTextAreaElement | null>, owner: string | null, scope: string | null) {
  const memory = useRef<ReturnType<typeof createComposerCaretMemory> | null>(null);
  memory.current ??= createComposerCaretMemory();
  useEffect(() => { memory.current?.clear(); }, [owner]);
  useEffect(() => {
    if (!scope) return;
    const editor = ref.current;
    if (!editor) return;
    let frame = 0;
    let composing = false;
    let leftWithComposer = false;
    let ownedFocus = document.activeElement === editor;
    const usable = () => ref.current === editor && editor.isConnected && !editor.disabled && !editor.readOnly
      && editor.getClientRects().length > 0 && !editor.closest("[inert], [aria-hidden=true]");
    const remember = () => {
      if (!composing && usable() && document.activeElement === editor) memory.current?.remember(scope, editor);
    };
    const schedule = (mayRefocus: boolean) => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (mayRefocus && !leftWithComposer) return;
        if (document.hidden || !document.hasFocus()) return;
        leftWithComposer = false;
        if (!composing && usable() && !document.querySelector("[aria-modal=true]")) {
          restoreComposerCaret(editor, memory.current?.get(scope), {
            active: document.activeElement,
            body: document.body, mayRefocus,
          });
        }
      });
    };
    const leave = () => {
      if (!composing && usable() && (document.activeElement === editor || (ownedFocus && document.activeElement === document.body))) {
        memory.current?.remember(scope, editor);
        leftWithComposer = true;
      }
    };
    const resume = () => { if (leftWithComposer) schedule(true); };
    const visibility = () => { if (document.hidden) leave(); else resume(); };
    const compositionStart = () => { composing = true; leftWithComposer = false; };
    const compositionEnd = () => { composing = false; remember(); };
    const otherTarget = (event: Event) => {
      ownedFocus = event.target === editor;
      if (!ownedFocus) leftWithComposer = false;
    };
    editor.addEventListener("compositionstart", compositionStart);
    editor.addEventListener("compositionend", compositionEnd);
    window.addEventListener("blur", leave);
    window.addEventListener("focus", resume);
    document.addEventListener("visibilitychange", visibility);
    document.addEventListener("focusin", otherTarget);
    document.addEventListener("pointerdown", otherTarget, true);
    schedule(false);
    return () => {
      cancelAnimationFrame(frame);
      editor.removeEventListener("compositionstart", compositionStart);
      editor.removeEventListener("compositionend", compositionEnd);
      window.removeEventListener("blur", leave);
      window.removeEventListener("focus", resume);
      document.removeEventListener("visibilitychange", visibility);
      document.removeEventListener("focusin", otherTarget);
      document.removeEventListener("pointerdown", otherTarget, true);
    };
  }, [ref, scope]);
  return (value: string) => {
    const editor = ref.current;
    if (scope && editor && editor.value === value && !editor.disabled && document.activeElement === editor) {
      // RichComposerInput suppresses its selection callback while an IME composition is active.
      memory.current?.remember(scope, editor);
    }
  };
}

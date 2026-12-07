"use client";
import type { ChatSessionSnapshotState } from "@/features/chat/session/chat-session-snapshot-state";
import { REFERENCE_KINDS } from "@/shared/references/reference-search";
import { type ComposerCommand } from "@/features/chat/composer/composer-command-picker";
import { composerMentionQuery, composerReferenceLabel, composerReferenceLabels, replaceComposerMention, replaceComposerMentionCategory, composerReferenceKeyAction, composerIsComposing, removeComposerReferenceItemMention, type ComposerMentionQuery } from "@/shared/references/composer-references";
import { resolveReferenceQuery } from "@/shared/references/reference-query";
import type { KeyboardEvent } from "react";
import { consumeSlashTrigger, slashTrigger, slashTriggerIdentity, type SlashTrigger } from "@/features/chat/composer/slash-commands";
import { COMPOSER_STATE_COMMIT_MS, composerUserEditMeta, shouldCommitComposerParentState } from "@/features/chat/composer/composer-send";
import type { ReferenceItem, ReferenceKind } from "@/shared/contracts/chat-client";


type createComposerInputActionsBindings = {
  inputEpochRef: React.RefObject<number>;
  setInputState: React.Dispatch<React.SetStateAction<string>>;
  previousComposerInputRef: React.RefObject<string>;
  draftInputRef: React.RefObject<string>;
  stateRef: React.RefObject<ChatSessionSnapshotState>;
  inputUpdatedAtRef: React.RefObject<string>;
  composerDirtyUntilRef: React.RefObject<number>;
  activeChatIdRef: React.RefObject<string | null>;
  composerPersistChatRef: React.RefObject<string | null>;
  inputCommitTimerRef: React.RefObject<number>;
  slashDismissedRef: React.RefObject<string | null>;
  setSlashMenu: React.Dispatch<React.SetStateAction<{ trigger: import("@/features/chat/composer/slash-commands").SlashTrigger | null; path: string[]; query: string; } | null>>;
  setReferenceMenu: React.Dispatch<React.SetStateAction<ComposerMentionQuery | null>>;
  slashMenu: { trigger: import("@/features/chat/composer/slash-commands").SlashTrigger | null; path: string[]; query: string; } | null;
  setSlashIndex: React.Dispatch<React.SetStateAction<number>>;
  referenceAutocompleteDismissedRef: React.RefObject<number | null>;
  referenceMenu: ComposerMentionQuery | null;
  setReferenceIndex: React.Dispatch<React.SetStateAction<number>>;
  textareaRef: React.RefObject<HTMLTextAreaElement | null>;
  slashSearchInputRef: React.RefObject<HTMLInputElement | null>;
  setInput: React.Dispatch<React.SetStateAction<string>>;
  setComposerSyncNonce: React.Dispatch<React.SetStateAction<number>>;
  slashRows: import("@/features/chat/composer/composer-command-picker").ComposerCommand[];
  selectedSlashIndex: number;
  referenceSearchKind: import("@/shared/contracts/chat-client").ReferenceKind | null;
  referenceSearchQuery: string;
  referenceCategoriesVisible: boolean;
  referenceResults: import("@/shared/contracts/chat-client").ReferenceItem[];
  referenceIndex: number;
  referenceLoading: boolean;
  referenceError: string | undefined;
  setReferences: (next: import("@/shared/contracts/chat-client").ReferenceItem[] | ((current: import("@/shared/contracts/chat-client").ReferenceItem[]) => import("@/shared/contracts/chat-client").ReferenceItem[])) => void;
  referencesRef: React.RefObject<import("@/shared/contracts/chat-client").ReferenceItem[]>;
  composerFullscreen: boolean;
  setComposerFullscreen: React.Dispatch<React.SetStateAction<boolean>>;
  setComposerMotion: React.Dispatch<React.SetStateAction<"expand" | "collapse" | null>>;
};
export function createComposerInputActions({
  inputEpochRef, setInputState, previousComposerInputRef, draftInputRef, stateRef, inputUpdatedAtRef,
  composerDirtyUntilRef, activeChatIdRef, composerPersistChatRef, inputCommitTimerRef,
  slashDismissedRef, setSlashMenu, setReferenceMenu, slashMenu, setSlashIndex,
  referenceAutocompleteDismissedRef, referenceMenu, setReferenceIndex, textareaRef, slashSearchInputRef,
  setInput, setComposerSyncNonce, slashRows, selectedSlashIndex,
  referenceSearchKind, referenceSearchQuery, referenceCategoriesVisible, referenceResults,
  referenceIndex, referenceLoading, referenceError, setReferences, referencesRef, composerFullscreen, setComposerFullscreen, setComposerMotion,
}: createComposerInputActionsBindings) {

  function commitComposerParentState(value: string) {
    const editEpoch = ++inputEpochRef.current;
    setInputState((current) => editEpoch === inputEpochRef.current ? value : current);
  }

  function handleComposerInputChange(value: string, cursorPosition: number) {
    const previousValue = previousComposerInputRef.current;
    previousComposerInputRef.current = value;
    draftInputRef.current = value;
    stateRef.current.input = value;
    const edit = composerUserEditMeta();
    inputUpdatedAtRef.current = edit.updatedAt;
    composerDirtyUntilRef.current = edit.dirtyUntil;
    if (activeChatIdRef.current) composerPersistChatRef.current = activeChatIdRef.current;
    if (inputCommitTimerRef.current) window.clearTimeout(inputCommitTimerRef.current);
    if (shouldCommitComposerParentState(previousValue, value)) {
      inputCommitTimerRef.current = 0;
      commitComposerParentState(value);
    } else {
      inputCommitTimerRef.current = window.setTimeout(() => {
        inputCommitTimerRef.current = 0;
        commitComposerParentState(draftInputRef.current);
      }, COMPOSER_STATE_COMMIT_MS);
    }
    updateComposerReferenceMenu(value, cursorPosition, cursorPosition);
  }

  function updateComposerReferenceMenu(value: string, cursorPosition: number, selectionEnd = cursorPosition) {
    const mention = composerMentionQuery(value, cursorPosition, selectionEnd, referencesRef.current.flatMap(composerReferenceLabels));
    const scope = mention ? resolveReferenceQuery(mention.query) : null;
    const filePathQuery = scope?.kind === "file" && scope.query.startsWith("/");
    const trigger = filePathQuery ? null : slashTrigger(value, cursorPosition, selectionEnd);
    if (!trigger) {
      slashDismissedRef.current = null;
      setSlashMenu(current => current?.trigger ? null : current);
    } else if (slashTriggerIdentity(trigger) !== slashDismissedRef.current) {
      setReferenceMenu(null);
      if (slashTriggerIdentity(slashMenu?.trigger) !== slashTriggerIdentity(trigger)) {
        setSlashIndex(0);
        setSlashMenu({ trigger, path: trigger.scope ? [trigger.scope] : [], query: trigger.query });
      }
      return;
    }
    if (!mention) {
      referenceAutocompleteDismissedRef.current = null;
      setReferenceMenu(null);
      return;
    }
    setSlashMenu(null);
    if (referenceAutocompleteDismissedRef.current === mention.start) {
      setReferenceMenu(null);
      return;
    }
    referenceAutocompleteDismissedRef.current = null;
    setReferenceMenu(current => {
      if (current?.start === mention.start && current.query === mention.query && current.end === mention.end) return current;
      return mention;
    });
    if (referenceMenu?.query !== mention.query) setReferenceIndex(0);
  }

  function focusComposerAfterPicker(cursor?: number) {
    const chat = activeChatIdRef.current;
    window.requestAnimationFrame(() => {
      const element = textareaRef.current;
      if (!element || chat !== activeChatIdRef.current) return;
      element.focus();
      if (cursor !== undefined) element.setSelectionRange(cursor, cursor);
    });
  }

  function openSlashMenu(trigger: SlashTrigger | null, path = trigger?.scope ? [trigger.scope] : []) {
    setReferenceMenu(null);
    slashDismissedRef.current = null;
    setSlashIndex(0);
    setSlashMenu({ trigger, path, query: trigger?.query || "" });
    window.requestAnimationFrame(() => slashSearchInputRef.current?.focus());
  }

  function dismissSlashMenu(restoreFocus = false) {
    if (!slashMenu) return;
    slashDismissedRef.current = slashTriggerIdentity(slashMenu.trigger);
    setSlashMenu(null);
    if (restoreFocus) focusComposerAfterPicker(slashMenu.trigger ? (slashMenu.trigger.start ?? 0) + slashMenu.trigger.raw.length : undefined);
  }

  function selectSlashCommand(item: ComposerCommand | undefined) {
    if (!slashMenu || !item || item.disabled) return;
    const live = textareaRef.current?.value ?? draftInputRef.current;
    const rest = consumeSlashTrigger(live, slashMenu.trigger);
    if (rest === null) { dismissSlashMenu(true); return; }
    if ("children" in item) {
      const path = item.parentId ? [item.parentId, item.id] : [...slashMenu.path, item.id];
      setSlashMenu({ ...slashMenu, path, query: item.number?.value || "" });
      setSlashIndex(0);
      window.requestAnimationFrame(() => slashSearchInputRef.current?.focus());
      return;
    }
    if (item.composerPrefix !== undefined) {
      dismissSlashMenu();
      setInput(item.composerPrefix + rest.trimStart());
      setComposerSyncNonce(current => current + 1);
      focusComposerAfterPicker(item.composerPrefix.length);
      return;
    }
    const cursor = slashMenu.trigger ? slashMenu.trigger.start ?? 0 : undefined;
    dismissSlashMenu();
    if (live !== rest) {
      setInput(rest);
      setComposerSyncNonce(current => current + 1);
    }
    item.run({ cursor });
    if (item.restoreFocus !== false) focusComposerAfterPicker(cursor);
  }

  function backSlashMenu() {
    if (!slashMenu) return;
    setSlashMenu({ ...slashMenu, path: slashMenu.path.slice(0, -1), query: "" });
    setSlashIndex(0);
    window.requestAnimationFrame(() => slashSearchInputRef.current?.focus());
  }

  function handleSlashKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (!slashMenu || composerIsComposing(event.nativeEvent)) return false;
    const inSearch = event.target === slashSearchInputRef.current;
    if (inSearch && !slashMenu.query && slashMenu.path.length && ["Backspace", "ArrowLeft"].includes(event.key)) {
      event.preventDefault();
      backSlashMenu();
      return true;
    }
    const action = composerReferenceKeyAction({
      key: event.key, shiftKey: event.shiftKey, repeat: event.repeat, count: slashRows.length, index: selectedSlashIndex,
    });
    if (action?.type === "dismiss") { event.preventDefault(); dismissSlashMenu(true); return true; }
    if (action?.type === "move") { event.preventDefault(); setSlashIndex(action.index); return true; }
    if (action?.type === "select" && !slashRows[action.index]?.disabled) {
      event.preventDefault();
      selectSlashCommand(slashRows[action.index]);
      return true;
    }
    if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); return true; }
    return false;
  }

  function syncComposerMention(value: string, cursor: number) {
    handleComposerInputChange(value, cursor);
    if (inputCommitTimerRef.current) window.clearTimeout(inputCommitTimerRef.current);
    inputCommitTimerRef.current = 0;
    setInput(value);
    setComposerSyncNonce(current => current + 1);
  }

  function selectReferenceCategory(kind: ReferenceKind | null) {
    if (!referenceMenu) return;
    const live = textareaRef.current?.value ?? draftInputRef.current;
    const replacement = replaceComposerMentionCategory(live, referenceMenu, kind);
    if (!replacement) return;
    syncComposerMention(replacement.value, replacement.cursor);
    setReferenceIndex(0);
    focusComposerAfterPicker(replacement.cursor);
  }

  function handleReferenceKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (!referenceMenu || composerIsComposing(event.nativeEvent)) return false;
    if (event.key === "Backspace" && !event.altKey && !event.ctrlKey && !event.metaKey && referenceSearchKind && !referenceSearchQuery
      && event.target === textareaRef.current && textareaRef.current?.selectionStart === referenceMenu.end
      && textareaRef.current.selectionEnd === referenceMenu.end) {
      event.preventDefault(); selectReferenceCategory(null); return true;
    }
    const action = composerReferenceKeyAction({
      key: event.key, shiftKey: event.shiftKey, repeat: event.repeat,
      count: referenceCategoriesVisible ? REFERENCE_KINDS.length : referenceResults.length,
      index: referenceIndex,
    });
    if (action) {
      event.preventDefault();
      if (action.type === "move") setReferenceIndex(action.index);
      else if (action.type === "dismiss") {
        referenceAutocompleteDismissedRef.current = referenceMenu.start;
        setReferenceMenu(null);
        focusComposerAfterPicker(referenceMenu.end);
      } else if (referenceCategoriesVisible) selectReferenceCategory(REFERENCE_KINDS[action.index]);
      else if (!referenceLoading && !referenceError) void selectReference(referenceResults[action.index]);
      return true;
    }
    // A picker with no results must never turn Enter into a chat submission.
    if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); return true; }
    return false;
  }

  async function selectReference(reference: ReferenceItem) {
    if (!referenceMenu || !reference) return;
    const chatId = activeChatIdRef.current;
    const live = textareaRef.current?.value ?? draftInputRef.current;
    const replacement = replaceComposerMention(live, referenceMenu, composerReferenceLabel(reference));
    if (!replacement) return;
    // Select immediately; a slow terminal snapshot cannot overwrite new typing.
    setReferences(current => current.some(item => item.kind === reference.kind && item.id === reference.id)
      ? current : [...current, reference]);
    syncComposerMention(replacement.value, replacement.cursor);
    referenceAutocompleteDismissedRef.current = null;
    setReferenceMenu(null);
    focusComposerAfterPicker(replacement.cursor);
    if (reference.kind === "terminal" && reference.sessionId && !reference.content) {
      try {
        const response = await fetch(`/api/remote?sessionId=${encodeURIComponent(reference.sessionId)}&cursor=0`, { cache: "no-store" });
        if (!response.ok || activeChatIdRef.current !== chatId) return;
        const data = await response.json() as { chunks?: Array<{ data?: string }> };
        if (activeChatIdRef.current !== chatId) return;
        const content = (data.chunks || []).map(chunk => chunk.data || "").join("").slice(-30_000);
        setReferences(current => current.map(item => item.kind === reference.kind && item.id === reference.id ? { ...item, content } : item));
      } catch { /* Keep the selected terminal usable without a live snapshot. */ }
    }
  }

  function removeReference(reference: ReferenceItem) {
    const live = textareaRef.current?.value ?? draftInputRef.current;
    const value = removeComposerReferenceItemMention(live, reference, referencesRef.current);
    setReferences((current) => current.filter(
      (item) => !(item.kind === reference.kind && item.id === reference.id),
    ));
    syncComposerMention(value, Math.min(textareaRef.current?.selectionStart ?? value.length, value.length));
    setReferenceMenu(null);
  }

  function toggleComposerFullscreen() {
    setComposerMotion(composerFullscreen ? "collapse" : "expand");
    setComposerFullscreen(!composerFullscreen);
    textareaRef.current?.focus({ preventScroll: true });
  }
  return { commitComposerParentState, handleComposerInputChange, updateComposerReferenceMenu, focusComposerAfterPicker, openSlashMenu, dismissSlashMenu, selectSlashCommand, backSlashMenu, handleSlashKeyDown, selectReferenceCategory, handleReferenceKeyDown, selectReference, removeReference, toggleComposerFullscreen };
}

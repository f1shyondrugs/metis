"use client";
import { useEffect } from "react";
import { toast } from "sonner";
import { slashTriggerIdentity } from "@/features/chat/composer/slash-commands";


type UseResetComposerVoiceInsertionBindings = {
  voiceInsertionRef: React.RefObject<import("@/features/chat/composer/voice-dictionary-correction").ComposerVoiceInsertion | null>;
};
export function useResetComposerVoiceInsertion(read: () => UseResetComposerVoiceInsertionBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      voiceInsertionRef,
    } = read();
    voiceInsertionRef.current = null;
  }, dependencies);
}

type UseClearVoiceCorrectionsBindings = {
  queuedVoiceCorrectionsRef: React.RefObject<{ clear: () => void; forget: (chatId: string, ownerId: string, id: string) => void; remember(chatId: string, ownerId: string, id: string, word: string, now?: number): void; accept(chatId: string, ownerId: string, messages: Iterable<{ id: string; role: string; }>, removed?: Iterable<string>, now?: number): string[]; } | null>;
};
export function useClearVoiceCorrections(read: () => UseClearVoiceCorrectionsBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      queuedVoiceCorrectionsRef,
    } = read();
    queuedVoiceCorrectionsRef.current?.clear();
  }, dependencies);
}

type UseDismissOutdatedVoiceToastsBindings = {
  queuedVoiceToastsRef: React.RefObject<Map<string | number, { chatId: string; ownerId: string; }>>;
  incognito: boolean;
  authenticatedOwner: string | undefined;
  activeChatId: string | null;
};
export function useDismissOutdatedVoiceToasts(read: () => UseDismissOutdatedVoiceToastsBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      queuedVoiceToastsRef, incognito, authenticatedOwner, activeChatId,
    } = read();
    for (const [id, scope] of queuedVoiceToastsRef.current) {
      if (incognito || scope.ownerId !== authenticatedOwner || scope.chatId !== activeChatId) {
        queuedVoiceToastsRef.current.delete(id);
        toast.dismiss(id);
      }
    }
  }, dependencies);
}

type UseResetSlashMenuBindings = {
  setSlashMenu: React.Dispatch<React.SetStateAction<{ trigger: import("@/features/chat/composer/slash-commands").SlashTrigger | null; path: string[]; query: string; } | null>>;
  slashDismissedRef: React.RefObject<string | null>;
};
export function useResetSlashMenu(read: () => UseResetSlashMenuBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      setSlashMenu, slashDismissedRef,
    } = read();
    setSlashMenu(null);
    slashDismissedRef.current = null;
  }, dependencies);
}

type UseDismissSlashOnPointerBindings = {
  slashMenu: { trigger: import("@/features/chat/composer/slash-commands").SlashTrigger | null; path: string[]; query: string; } | null;
  composerFormRef: React.RefObject<HTMLFormElement | null>;
  slashDismissedRef: React.RefObject<string | null>;
  setSlashMenu: React.Dispatch<React.SetStateAction<{ trigger: import("@/features/chat/composer/slash-commands").SlashTrigger | null; path: string[]; query: string; } | null>>;
};
export function useDismissSlashOnPointer(read: () => UseDismissSlashOnPointerBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      slashMenu, composerFormRef, slashDismissedRef, setSlashMenu,
    } = read();
    if (!slashMenu) return;
    const dismiss = (event: PointerEvent) => {
      if (!(event.target instanceof Node) || composerFormRef.current?.contains(event.target)) return;
      slashDismissedRef.current = slashTriggerIdentity(slashMenu.trigger);
      setSlashMenu(null);
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, dependencies);
}

type UseCancelVoiceWhenSwitchingBindings = {
  voiceRecording: boolean;
  voiceState: string;
  resetVoiceComposer: () => void;
};
export function useCancelVoiceWhenSwitching(read: () => UseCancelVoiceWhenSwitchingBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      voiceRecording, voiceState, resetVoiceComposer,
    } = read();
    if (!voiceRecording && voiceState === "idle") return;
    resetVoiceComposer();
  // eslint-disable-next-line react-hooks/exhaustive-deps -- drop a stale waveform after view/chat changes
  }, dependencies);
}

type UseComposerKeyboardInsetBindings = {
  composerFocused: boolean;
  setMobileKeyboardInset: React.Dispatch<React.SetStateAction<number>>;
  mobileKeyboardBaselineRef: React.RefObject<number>;
};
export function useComposerKeyboardInset(read: () => UseComposerKeyboardInsetBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      composerFocused, setMobileKeyboardInset, mobileKeyboardBaselineRef,
    } = read();
    const viewport = window.visualViewport;
    if (!viewport) return;

    const updateKeyboardInset = () => {
      if (!composerFocused || !window.matchMedia("(max-width: 767px), (pointer: coarse)").matches) {
        setMobileKeyboardInset(0);
        return;
      }
      const visibleBottom = viewport.height + viewport.offsetTop;
      const currentLayoutHeight = Math.max(window.innerHeight, document.documentElement.clientHeight);
      if (mobileKeyboardBaselineRef.current <= 0) {
        mobileKeyboardBaselineRef.current = Math.max(currentLayoutHeight, visibleBottom);
      }
      const visualShrink = Math.max(0, mobileKeyboardBaselineRef.current - visibleBottom);
      const layoutShrink = Math.max(0, mobileKeyboardBaselineRef.current - currentLayoutHeight);
      const obscured = Math.max(0, visualShrink - layoutShrink);
      setMobileKeyboardInset(obscured > 80 ? Math.round(obscured) : 0);
    };

    updateKeyboardInset();
    viewport.addEventListener("resize", updateKeyboardInset);
    viewport.addEventListener("scroll", updateKeyboardInset);
    window.addEventListener("resize", updateKeyboardInset);
    return () => {
      viewport.removeEventListener("resize", updateKeyboardInset);
      viewport.removeEventListener("scroll", updateKeyboardInset);
      window.removeEventListener("resize", updateKeyboardInset);
    };
  }, dependencies);
}

type UseResetComposerFullscreenBindings = {
  setComposerFullscreen: React.Dispatch<React.SetStateAction<boolean>>;
};
export function useResetComposerFullscreen(read: () => UseResetComposerFullscreenBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      setComposerFullscreen,
    } = read();
    setComposerFullscreen(false);
  }, dependencies);
}

type UseMeasureComposerDockBindings = {
  composerContainerRef: React.RefObject<HTMLDivElement | null>;
  composerFullscreen: boolean;
  setComposerHeight: React.Dispatch<React.SetStateAction<number>>;
};
export function useMeasureComposerDock(read: () => UseMeasureComposerDockBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      composerContainerRef, composerFullscreen, setComposerHeight,
    } = read();
    const el = composerContainerRef.current;
    // Keep the collapsed transcript spacer while the editor fills the chat pane.
    if (!el || composerFullscreen) return;

    const updateComposerSpace = () => {
      const height = Math.ceil(el.getBoundingClientRect().height);
      setComposerHeight((current) => (current === height ? current : height));
    };

    updateComposerSpace();
    const observer = new ResizeObserver(updateComposerSpace);
    observer.observe(el);
    return () => observer.disconnect();
  }, dependencies);
}

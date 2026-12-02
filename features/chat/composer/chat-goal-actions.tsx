"use client";
import { retainComposerDraftReferences } from "@/shared/references/composer-references";
import type { ReferenceItem } from "@/shared/contracts/chat-client";


type createChatGoalActionsBindings = {
  activeChatIdRef: React.RefObject<string | null>;
  ensureChatId: () => Promise<string | null>;
  chatCacheRef: React.RefObject<Map<string, import("@/shared/contracts/chat-client").ChatSnapshot>>;
  setChatGoal: React.Dispatch<React.SetStateAction<string>>;
  setChatGoalReferences: React.Dispatch<React.SetStateAction<import("@/shared/contracts/chat-client").ReferenceItem[]>>;
  goalCommandEditor: { chatId: string | null; initialGoal: string; cursor?: number | undefined; } | null;
  setGoalCommandEditor: React.Dispatch<React.SetStateAction<{ chatId: string | null; initialGoal: string; cursor?: number | undefined; } | null>>;
  focusComposerAfterPicker: (cursor?: number | undefined) => void;
};
export function createChatGoalActions({
  activeChatIdRef, ensureChatId, chatCacheRef, setChatGoal, setChatGoalReferences, goalCommandEditor,
  setGoalCommandEditor, focusComposerAfterPicker,
}: createChatGoalActionsBindings) {

  async function saveComposerGoal(value: string, expectedChatId: string | null, candidates: readonly ReferenceItem[]) {
    const goal = value.trim().slice(0, 4000);
    if (activeChatIdRef.current !== expectedChatId) throw new Error("The chat changed. Open /goal in the current chat.");
    const chatId = expectedChatId ?? (goal ? await ensureChatId() : null);
    if (!chatId && goal) throw new Error("Could not create a chat for this goal.");
    if (activeChatIdRef.current !== chatId) throw new Error("The chat changed. Open /goal in the current chat.");
    const goalReferences = goal ? [...new Map(retainComposerDraftReferences(goal, candidates)
      .map(reference => [JSON.stringify([reference.kind, reference.id]), reference] as const)).values()].slice(0, 20) : [];
    if (chatId) {
      // This patch owns only goal metadata. Other tabs may edit the draft,
      // browser or workspace while the goal editor is open.
      const response = await fetch(`/api/chats/${chatId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionState: { goal: goal || null, goalReferences } }),
      });
      if (!response.ok) throw new Error("Could not save the chat goal.");
      const cached = chatCacheRef.current.get(chatId);
      if (cached) {
        const sessionState = { ...cached.sessionState, goal: goal || undefined, goalReferences };
        chatCacheRef.current.set(chatId, { ...cached, sessionState });
      }
    }
    if (activeChatIdRef.current === chatId) {
      setChatGoal(goal);
      setChatGoalReferences(goalReferences);
    }
    return chatId;
  }

  function dismissComposerGoal(focusChatId = goalCommandEditor?.chatId) {
    const cursor = goalCommandEditor?.cursor;
    setGoalCommandEditor(null);
    if (activeChatIdRef.current === focusChatId) focusComposerAfterPicker(cursor);
  }
  return { saveComposerGoal, dismissComposerGoal };
}

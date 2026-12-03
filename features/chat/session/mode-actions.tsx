"use client";
import { toast } from "sonner";
import { RUNTIME_MODES, type RuntimeMode } from "@/shared/contracts/runtime-mode";
import { normalizeBrowserContext } from "@/features/workspace/workspace-session";
import { MODE_STORAGE_KEY } from "@/features/chat/session/chat-preference-contract";
import { RUNTIME_MODE_STORAGE_KEY } from "@/features/chat/session/chat-preference-contract";

type createModeActionsBindings = {
  modes: import("@/server/db/store").AgentMode[];
  setModeId: React.Dispatch<React.SetStateAction<string>>;
  activeChatId: string | null;
  chatCacheRef: React.RefObject<Map<string, import("@/shared/contracts/chat-client").ChatSnapshot>>;
  setRuntimeMode: React.Dispatch<React.SetStateAction<"approval-required" | "auto-accept-edits" | "auto" | "full-access">>;
  chatTitle: string;
  modelId: string;
  loadChats: () => Promise<void>;
};
export function createModeActions({
  modes, setModeId, activeChatId, chatCacheRef, setRuntimeMode, chatTitle, modelId, loadChats,
}: createModeActionsBindings) {

  async function selectMode(nextModeId: string) {
    if (!modes.some((mode) => mode.id === nextModeId)) return;
    setModeId(nextModeId);
    localStorage.setItem(MODE_STORAGE_KEY, nextModeId);
    if (!activeChatId) return;
    const response = await fetch(`/api/chats/${activeChatId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sessionState: {
          ...(chatCacheRef.current.get(activeChatId)?.sessionState || {}),
          modeId: nextModeId,
        },
      }),
    });
    if (!response.ok) {
      toast.error("Could not save agent mode");
      return;
    }
    const cached = chatCacheRef.current.get(activeChatId);
    if (cached) {
      chatCacheRef.current.set(activeChatId, {
        ...cached,
        sessionState: { ...(cached.sessionState || {}), modeId: nextModeId },
      });
    }
  }

  async function selectRuntimeMode(nextRuntimeMode: RuntimeMode) {
    if (!RUNTIME_MODES.includes(nextRuntimeMode)) return;
    setRuntimeMode(nextRuntimeMode);
    localStorage.setItem(RUNTIME_MODE_STORAGE_KEY, nextRuntimeMode);
    if (!activeChatId) return;
    const cached = chatCacheRef.current.get(activeChatId);
    const response = await fetch(`/api/chats/${activeChatId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        runtimeMode: nextRuntimeMode,
        sessionState: { ...(cached?.sessionState || {}) },
      }),
    });
    if (!response.ok) {
      toast.error("Could not save runtime mode");
      return;
    }
    chatCacheRef.current.set(activeChatId, {
      ...(cached || {
        id: activeChatId,
        messages: [],
        chatTitle,
        modelId,
        modelParams: [],
        queuedMessages: [],
        workspaces: [],
        browserContext: normalizeBrowserContext(undefined, activeChatId),
        sessionState: {},
        messageOffset: 0,
        hasEarlierMessages: false,
      }),
      runtimeMode: nextRuntimeMode,
    });
    await loadChats();
  }
  return { selectMode, selectRuntimeMode };
}

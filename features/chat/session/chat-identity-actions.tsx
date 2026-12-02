"use client";
import type { ChatSessionSnapshotState } from "@/features/chat/session/chat-session-snapshot-state";
import { normalizeComposerDraftReferences } from "@/shared/references/composer-references";
import { composerAttachmentKey } from "@/features/chat/composer/chat-draft-attachments";
import { serializeQueuedFollowUps } from "@/features/chat/queue/queue-client";
import { deleteClientChatSnapshot } from "@/features/chat/session/client-chat-cache";
import { normalizeRuntimeMode } from "@/shared/contracts/runtime-mode";
import type { Chat } from "@/shared/contracts/chat-client";
import { normalizeBrowserContext } from "@/features/workspace/workspace-session";


type createChatIdentityActionsBindings = {
  incognito: boolean;
  activeChatIdRef: React.RefObject<string | null>;
  activeChatIncognito: boolean;
  chatCacheRef: React.RefObject<Map<string, import("@/shared/contracts/chat-client").ChatSnapshot>>;
  chatCacheScope: string;
  openDraft: (opts?: { skipNav?: boolean | undefined; projectId?: string | null | undefined; } | undefined) => void;
  setIncognito: React.Dispatch<React.SetStateAction<boolean>>;
  setReferences: (next: import("@/shared/contracts/chat-client").ReferenceItem[] | ((current: import("@/shared/contracts/chat-client").ReferenceItem[]) => import("@/shared/contracts/chat-client").ReferenceItem[])) => void;
  setReferenceText: React.Dispatch<React.SetStateAction<string>>;
  setReferenceMenu: React.Dispatch<React.SetStateAction<{ query: string; kind: "canvas" | "plan" | "terminal" | "browser" | "memory" | "chat" | "file" | "note" | "issue" | "calendar-event" | "automation" | "skill" | null; search?: string | undefined; start: number; end: number; } | null>>;
  creatingChatRef: React.RefObject<Promise<string | null> | null>;
  stateRef: React.RefObject<ChatSessionSnapshotState>;
  modeId: string;
  runtimeMode: "approval-required" | "auto-accept-edits" | "auto" | "full-access";
  draftProjectIdRef: React.RefObject<string | null>;
  referencesRef: React.RefObject<import("@/shared/contracts/chat-client").ReferenceItem[]>;
  inputUpdatedAtRef: React.RefObject<string>;
  composerPersistChatRef: React.RefObject<string | null>;
  saveNewChatDraft: (draftInput: string, references: import("@/shared/contracts/chat-client").ReferenceItem[]) => void;
  setQueuedState: React.Dispatch<React.SetStateAction<import("@/features/chat/queue/queue-client").ChatQueueState<import("@/shared/contracts/chat-client").QueuedMessage>>>;
  pendingByChatRef: React.RefObject<Map<string, import("@/shared/contracts/chat-client").PendingFile[]>>;
  privateAttachmentDraftKeys: React.RefObject<Set<string>>;
  persistDraftAttachments: (key: string) => void;
  setActiveChatId: React.Dispatch<React.SetStateAction<string | null>>;
  setActiveChatIncognito: React.Dispatch<React.SetStateAction<boolean>>;
  setChatTitle: React.Dispatch<React.SetStateAction<string>>;
  navigateChat: (id: string | null, replace?: boolean) => void;
  loadChats: () => Promise<void>;
};
export function createChatIdentityActions({
  incognito, activeChatIdRef, activeChatIncognito, chatCacheRef, chatCacheScope, openDraft,
  setIncognito, setReferences, setReferenceText, setReferenceMenu, creatingChatRef, stateRef, modeId,
  runtimeMode, draftProjectIdRef, referencesRef, inputUpdatedAtRef, composerPersistChatRef,
  saveNewChatDraft, setQueuedState, pendingByChatRef, privateAttachmentDraftKeys,
  persistDraftAttachments, setActiveChatId, setActiveChatIncognito, setChatTitle, navigateChat,
  loadChats,
}: createChatIdentityActionsBindings) {

  async function toggleIncognito() {
    if (incognito) {
      const id = activeChatIdRef.current;
      if (id && activeChatIncognito) {
        await fetch(`/api/chats/${id}`, { method: "DELETE" });
        chatCacheRef.current.delete(id);
        void deleteClientChatSnapshot(chatCacheScope, id);
        await openDraft();
      } else {
        setIncognito(false);
      }
      return;
    }
    setIncognito(true);
    setReferences([]);
    setReferenceText("");
    setReferenceMenu(null);
  }

  async function ensureChatId(): Promise<string | null> {
    if (activeChatIdRef.current) return activeChatIdRef.current;
    if (creatingChatRef.current) return creatingChatRef.current;
    const createPromise = (async () => {
      const browserContext = normalizeBrowserContext(
        {
          tabs: stateRef.current.browserTabs,
          activeTabId: stateRef.current.activeBrowserTabId,
          sessionKey: "draft",
          updatedAt: new Date().toISOString(),
        },
        "draft",
      );
      const res = await fetch("/api/chats", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          browserContext,
          modelId: stateRef.current.modelId,
          modelParams: stateRef.current.modelParams,
          incognito,
          modeId,
          runtimeMode,
          ...(!incognito && draftProjectIdRef.current ? { projectId: draftProjectIdRef.current } : {}),
        }),
      });
      if (!res.ok) return null;
      const data = (await res.json()) as { chat: Chat };
      const draftQueuedMessages = stateRef.current.chatId === null ? stateRef.current.queuedMessages : [];
      chatCacheRef.current.set(data.chat.id, {
        messages: stateRef.current.messages,
        chatTitle: data.chat.title,
        incognito: Boolean(data.chat.incognito),
        agentId: undefined,
        modelId: stateRef.current.modelId,
        modelParams: stateRef.current.modelParams,
        runtimeMode: normalizeRuntimeMode(data.chat.runtimeMode),
        queuedMessages: serializeQueuedFollowUps(draftQueuedMessages, "snapshot"),
        workspaces: [],
        browserContext: normalizeBrowserContext(data.chat.browserContext, data.chat.id),
        sessionState: {
          ...(!data.chat.incognito && !activeChatIdRef.current ? {
            input: stateRef.current.input,
            draftReferences: normalizeComposerDraftReferences(referencesRef.current),
            inputUpdatedAt: inputUpdatedAtRef.current || undefined,
          } : {}),
          terminalCwd: stateRef.current.remoteTerminalCwd,
          fileCwd: stateRef.current.remoteFileCwd,
          terminalTabs: stateRef.current.terminalTabs,
          activeTerminalTabId: stateRef.current.activeTerminalTabId || undefined,
          workspaceTab: stateRef.current.workspaceTab,
          activeWorkspaceId: stateRef.current.activeWorkspaceId,
          workspaceOpen: stateRef.current.workspaceOpen,
          workspaceWidth: stateRef.current.workspaceWidth,
        },
        messageOffset: 0,
        hasEarlierMessages: false,
      });
      const stillOnDraft = !activeChatIdRef.current;
      if (stillOnDraft) {
        if (!data.chat.incognito) {
          composerPersistChatRef.current = data.chat.id;
          saveNewChatDraft("", []);
        }
        setQueuedState({ chatId: data.chat.id, messages: draftQueuedMessages });
        const draftAttachmentKey = composerAttachmentKey(null, Boolean(data.chat.incognito));
        const files = pendingByChatRef.current.get(draftAttachmentKey);
        if (files) {
          pendingByChatRef.current.set(data.chat.id, files);
          pendingByChatRef.current.delete(draftAttachmentKey);
          if (data.chat.incognito) privateAttachmentDraftKeys.current.add(data.chat.id);
          else {
            persistDraftAttachments(data.chat.id);
            persistDraftAttachments(draftAttachmentKey);
          }
        }
        setActiveChatId(data.chat.id);
        activeChatIdRef.current = data.chat.id;
        setActiveChatIncognito(Boolean(data.chat.incognito));
        setChatTitle(data.chat.title);
        navigateChat(data.chat.id, true);
      }
      void loadChats();
      return data.chat.id;
    })();
    creatingChatRef.current = createPromise;
    try {
      return await createPromise;
    } finally {
      if (creatingChatRef.current === createPromise) creatingChatRef.current = null;
    }
  }
  return { toggleIncognito, ensureChatId };
}

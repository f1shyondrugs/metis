"use client";
import { flushNoteEditors } from "@/features/notebooks/note-editor-lifecycle";
import { cancelUpload } from "@/shared/attachments/background-uploads";
import { toast } from "sonner";
import { clearClientChatSnapshots } from "@/features/chat/session/client-chat-cache";
import { saveUnreadChatIds } from "@/features/chat/session/chat-navigation";


type createShellAccountActionsBindings = {
  workspaceDraftSaver: { edit(chatId: string, workspace: import("@/server/db/store").WorkspaceItem, patch: import("@/features/workspace/workspace-drafts").WorkspaceDraftPatch): void; merge(chatId: string, server: import("@/server/db/store").WorkspaceItem, local?: import("@/server/db/store").WorkspaceItem | undefined): import("@/server/db/store").WorkspaceItem; discard(chatId: string, workspaceId: string): void; clear(): void; };
  resolvingApprovalsRef: React.RefObject<Set<string>>;
  setResolvingApprovals: React.Dispatch<React.SetStateAction<ReadonlySet<string>>>;
  chatModelSettingsRef: React.RefObject<{ revision: (chatId: string) => number; pending: (chatId: string) => boolean; acceptsSnapshot: (chatId: string, readRevision: number) => boolean; dispose(): void; resolve(chatId: string, saved: import("@/features/chat/session/chat-model-settings").ChatModelSettingsSelection, readRevision?: number | undefined): import("@/features/chat/session/chat-model-settings").ChatModelSettingsSelection; save(chatId: string, next: import("@/features/chat/session/chat-model-settings").ChatModelSettingsSelection, baseline: import("@/features/chat/session/chat-model-settings").ChatModelSettingsSelection): Promise<import("@/features/chat/session/chat-model-settings").ChatModelSettingsResult>; } | null>;
  chatRefreshEtagRef: React.RefObject<Map<string, string>>;
  setAccountView: React.Dispatch<React.SetStateAction<import("@/features/account/account-panel").AccountView | null>>;
  setMobileNavOpen: React.Dispatch<React.SetStateAction<boolean>>;
  authedRef: React.RefObject<boolean | null>;
  setAuthed: React.Dispatch<React.SetStateAction<boolean | null>>;
  chatLoadRequestRef: React.RefObject<number>;
  setActiveChatId: React.Dispatch<React.SetStateAction<string | null>>;
  activeChatIdRef: React.RefObject<string | null>;
  setMessages: React.Dispatch<React.SetStateAction<import("@/shared/contracts/chat-client").Msg[]>>;
  setQueuedState: React.Dispatch<React.SetStateAction<import("@/features/chat/queue/queue-client").ChatQueueState<import("@/shared/contracts/chat-client").QueuedMessage>>>;
  removedQueueIdsRef: React.RefObject<Map<string, Set<string>>>;
  attachmentDraftOwnerRef: React.RefObject<string | undefined>;
  pendingByChatRef: React.RefObject<Map<string, import("@/shared/contracts/chat-client").PendingFile[]>>;
  privateAttachmentDraftKeys: React.RefObject<Set<string>>;
  pendingFilesRef: React.RefObject<import("@/shared/contracts/chat-client").PendingFile[]>;
  setVisiblePendingFiles: React.Dispatch<React.SetStateAction<import("@/shared/contracts/chat-client").PendingFile[]>>;
  restoredAttachmentsRef: React.RefObject<Map<string | null, import("@/features/chat/transcript/chat-attachment-previews").ChatAttachment[]>>;
  setRestoredAttachmentsByChat: React.Dispatch<React.SetStateAction<Map<string | null, import("@/features/chat/transcript/chat-attachment-previews").ChatAttachment[]>>>;
  draftInputLoadedRef: React.RefObject<boolean>;
  draftInputRef: React.RefObject<string>;
  newChatDraftRef: React.RefObject<{ draftInput: string; draftReferences: import("@/shared/contracts/chat-client").ReferenceItem[]; }>;
  setInput: React.Dispatch<React.SetStateAction<string>>;
  setComposerSyncNonce: React.Dispatch<React.SetStateAction<number>>;
  setReferences: (next: import("@/shared/contracts/chat-client").ReferenceItem[] | ((current: import("@/shared/contracts/chat-client").ReferenceItem[]) => import("@/shared/contracts/chat-client").ReferenceItem[])) => void;
  setChats: (value: import("@/server/db/store").ChatIndexEntry[] | ((current: import("@/server/db/store").ChatIndexEntry[]) => import("@/server/db/store").ChatIndexEntry[])) => void;
  chatCacheRef: React.RefObject<Map<string, import("@/shared/contracts/chat-client").ChatSnapshot>>;
  setDurableContext: React.Dispatch<React.SetStateAction<{ chatId: string; revision: number; usage: import("@/shared/model-picker/chat-context-usage").ChatContextUsage; } | undefined>>;
  setUnreadChatIds: React.Dispatch<React.SetStateAction<string[]>>;
  navigateChat: (id: string | null, replace?: boolean) => void;
};
export function createShellAccountActions({
  workspaceDraftSaver, resolvingApprovalsRef, setResolvingApprovals, chatModelSettingsRef,
  chatRefreshEtagRef, setAccountView, setMobileNavOpen, authedRef, setAuthed, chatLoadRequestRef,
  setActiveChatId, activeChatIdRef, setMessages, setQueuedState, removedQueueIdsRef,
  attachmentDraftOwnerRef, pendingByChatRef, privateAttachmentDraftKeys, pendingFilesRef,
  setVisiblePendingFiles, restoredAttachmentsRef, setRestoredAttachmentsByChat, draftInputLoadedRef,
  draftInputRef, newChatDraftRef, setInput, setComposerSyncNonce, setReferences, setChats, chatCacheRef,
  setDurableContext, setUnreadChatIds, navigateChat,
}: createShellAccountActionsBindings) {



  async function logout() {
    if (!(await flushNoteEditors())) {
      toast.error("Save or resolve your note drafts before signing out.");
      return;
    }
    workspaceDraftSaver.clear();
    resolvingApprovalsRef.current = new Set();
    setResolvingApprovals(new Set());
    await fetch("/api/auth", { method: "DELETE" });
    chatModelSettingsRef.current?.dispose();
    chatModelSettingsRef.current = null;
    chatRefreshEtagRef.current.clear();
    window.dispatchEvent(new Event("metis:auth-changed"));
    setAccountView(null);
    setMobileNavOpen(false);
    authedRef.current = false;
    setAuthed(false);
    chatLoadRequestRef.current += 1;
    setActiveChatId(null);
    activeChatIdRef.current = null;
    setMessages([]);
    setQueuedState({ chatId: null, messages: [] });
    removedQueueIdsRef.current.clear();
    attachmentDraftOwnerRef.current = undefined;
    for (const files of pendingByChatRef.current.values()) {
      for (const pending of files) {
        if (pending.previewUrl?.startsWith("blob:")) URL.revokeObjectURL(pending.previewUrl);
        if (pending.uploadTaskId) cancelUpload(pending.uploadTaskId);
      }
    }
    pendingByChatRef.current.clear();
    privateAttachmentDraftKeys.current.clear();
    pendingFilesRef.current = [];
    setVisiblePendingFiles([]);
    restoredAttachmentsRef.current.clear();
    setRestoredAttachmentsByChat(new Map());
    draftInputLoadedRef.current = false;
    draftInputRef.current = "";
    newChatDraftRef.current = { draftInput: "", draftReferences: [] };
    setInput("");
    setComposerSyncNonce((current) => current + 1);
    setReferences([]);
    setChats([]);
    chatCacheRef.current.clear();
    setDurableContext(undefined);
    void clearClientChatSnapshots();
    setUnreadChatIds([]);
    saveUnreadChatIds([]);
    navigateChat(null, true);
  }

  async function resetMetis() {
    const response = await fetch("/api/admin/reset", { method: "POST" });
    const data = (await response.json().catch(() => ({}))) as { error?: string };
    if (!response.ok) throw new Error(data.error || "Metis reset failed.");
    window.localStorage.clear();
    window.sessionStorage.clear();
    toast.success("Metis was reset. Showing the initial setup.");
    window.location.assign("/");
  }
  return { logout, resetMetis };
}

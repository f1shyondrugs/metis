"use client";
import type { ChatSessionSnapshotState } from "@/features/chat/session/chat-session-snapshot-state";
import type { ChatShareNoteChange, ChatShareNoteSelection } from "@/server/chats/chat-share-note-artifacts";
import type { ChatShareDraft } from "@/server/chats/chat-share-defaults";
import { toast } from "sonner";
import type { ChatLogEntry } from "@/server/chats/chat-logs";
import { deleteClientChatSnapshot } from "@/features/chat/session/client-chat-cache";
import type { ChatShareSettings } from "@/shared/contracts/chat-client";
import { fetchReadWithRetry } from "@/features/chat/session/chat-navigation";


type createChatManagementActionsBindings = {
  stateRef: React.RefObject<ChatSessionSnapshotState>;
  setRenameChatId: React.Dispatch<React.SetStateAction<string | null>>;
  setRenameValue: React.Dispatch<React.SetStateAction<string>>;
  setRenameAgentTitleLocked: React.Dispatch<React.SetStateAction<boolean>>;
  setRenameOpen: React.Dispatch<React.SetStateAction<boolean>>;
  renameChatId: string | null;
  renameValue: string;
  renameAgentTitleLocked: boolean;
  activeChatId: string | null;
  setChatTitle: React.Dispatch<React.SetStateAction<string>>;
  loadChats: () => Promise<void>;
  setDeletingChat: React.Dispatch<React.SetStateAction<boolean>>;
  chatCacheRef: React.RefObject<Map<string, import("@/shared/contracts/chat-client").ChatSnapshot>>;
  chatCacheScope: string;
  clearUnread: (id: string, revision?: number | undefined) => void;
  openDraft: (opts?: { skipNav?: boolean | undefined; projectId?: string | null | undefined; } | undefined) => void;
  setDeleteTarget: React.Dispatch<React.SetStateAction<Pick<import("@/shared/contracts/chat-client").ChatIndexEntry, "id" | "title"> | null>>;
  setShareData: React.Dispatch<React.SetStateAction<import("@/shared/contracts/chat-client").ChatShareSettings | null>>;
  setShareDraft: React.Dispatch<React.SetStateAction<(import("@/server/chats/chat-share-defaults").ChatShareDraft & { chatId: string; }) | null>>;
  setExcludedDraftNotes: React.Dispatch<React.SetStateAction<string[]>>;
  setShareError: React.Dispatch<React.SetStateAction<string>>;
  setSharePanelTab: React.Dispatch<React.SetStateAction<"link" | "content">>;
  setShareOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setShareBusy: React.Dispatch<React.SetStateAction<boolean>>;
  activeChatIdRef: React.RefObject<string | null>;
  shareBusy: boolean;
  shareData: import("@/shared/contracts/chat-client").ChatShareSettings | null;
  setChatLogsChatId: React.Dispatch<React.SetStateAction<string | null>>;
  setChatLogsOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setChatLogsLoading: React.Dispatch<React.SetStateAction<boolean>>;
  setChatLogsCategory: React.Dispatch<React.SetStateAction<"all" | import("@/server/chats/chat-logs").ChatLogCategory>>;
  setChatLogs: React.Dispatch<React.SetStateAction<import("@/server/chats/chat-logs").ChatLogEntry[]>>;
};
export function createChatManagementActions({
  stateRef, setRenameChatId, setRenameValue, setRenameAgentTitleLocked, setRenameOpen, renameChatId,
  renameValue, renameAgentTitleLocked, activeChatId, setChatTitle, loadChats, setDeletingChat,
  chatCacheRef, chatCacheScope, clearUnread, openDraft, setDeleteTarget, setShareData, setShareDraft,
  setExcludedDraftNotes, setShareError, setSharePanelTab, setShareOpen, setShareBusy, activeChatIdRef,
  shareBusy, shareData, setChatLogsChatId, setChatLogsOpen, setChatLogsLoading, setChatLogsCategory,
  setChatLogs,
}: createChatManagementActionsBindings) {

  function exportCurrentChat() {
    const snapshot = stateRef.current;
    const lines = [`# ${snapshot.chatTitle}`, ""];
    for (const message of snapshot.messages) {
      lines.push(`## ${message.role}`, "", message.content || "(no text)", "");
    }
    const blob = new Blob([lines.join("\n")], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${snapshot.chatTitle.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").slice(0, 64) || "chat"}.md`;
    link.click();
    URL.revokeObjectURL(url);
  }

  function openRename(id: string, currentTitle: string, agentTitleLocked = false) {
    setRenameChatId(id);
    setRenameValue(currentTitle);
    setRenameAgentTitleLocked(agentTitleLocked);
    setRenameOpen(true);
  }

  async function submitRename() {
    if (!renameChatId) return;
    const title = renameValue.trim();
    if (!title) return;
    const res = await fetch(`/api/chats/${renameChatId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        title,
        titleSource: "user",
        agentTitleLocked: renameAgentTitleLocked,
      }),
    });
    if (!res.ok) {
      toast.error("Rename failed");
      return;
    }
    if (activeChatId === renameChatId) setChatTitle(title);
    setRenameOpen(false);
    setRenameChatId(null);
    await loadChats();
  }

  async function removeChat(id: string) {
    setDeletingChat(true);
    try {
      const res = await fetch(`/api/chats/${id}`, { method: "DELETE" });
      if (!res.ok) {
        toast.error("Delete failed");
        return;
      }
      const body = await res.json().catch(() => null);
      const removed: string[] = Array.isArray(body?.deletedIds) ? body.deletedIds : [id];
      for (const key of removed) {
        chatCacheRef.current.delete(key);
        void deleteClientChatSnapshot(chatCacheScope, key);
        clearUnread(key);
      }
      if (activeChatIdRef.current && removed.includes(activeChatIdRef.current)) openDraft();
      setDeleteTarget(null);
      await loadChats();
    } finally {
      setDeletingChat(false);
    }
  }

  async function openShareDialog() {
    if (!activeChatId) return;
    const chatId = activeChatId;
    setShareData(null);
    setShareDraft(null);
    setExcludedDraftNotes([]);
    setShareError("");
    setSharePanelTab("link");
    setShareOpen(true);
    setShareBusy(true);
    try {
      const res = await fetch(`/api/chats/${chatId}/share`, { cache: "no-store" });
      const data = (await res.json().catch(() => ({}))) as { share?: ChatShareSettings | null; draft?: ChatShareDraft; error?: string };
      if (!res.ok || (!data.share && !data.draft)) throw new Error(data.error || "Unable to load sharing settings");
      if (activeChatIdRef.current !== chatId) return;
      setShareData(data.share || null);
      if (!data.share && data.draft) setShareDraft({ ...data.draft, chatId });
    } catch (error) {
      setShareError(error instanceof Error ? error.message : "Unable to load sharing settings");
    } finally {
      setShareBusy(false);
    }
  }

  async function updateShare(patch: {
    active?: boolean;
    password?: string | null;
    content?: ChatShareSettings["content"];
    noteArtifact?: ChatShareNoteChange;
    initialNotes?: ChatShareNoteSelection[];
  }) {
    const chatId = activeChatId;
    if (!chatId || shareBusy) return false;
    setShareBusy(true);
    setShareError("");
    try {
      const res = await fetch(`/api/chats/${encodeURIComponent(chatId)}/share`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const data = (await res.json().catch(() => ({}))) as { share?: ChatShareSettings; error?: string };
      if (!res.ok || !data.share) throw new Error(data.error || "Unable to update share");
      if (activeChatIdRef.current !== chatId) return false;
      setShareData(data.share);
      void loadChats();
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unable to update share";
      setShareError(message);
      toast.error(message);
      return false;
    } finally {
      setShareBusy(false);
    }
  }

  function toggleShareContent(key: "attachments" | "thinking" | "tools" | "suggestions" | "sources" | "workspaces") {
    if (!shareData) return;
    const content = {
      attachments: shareData.content?.attachments ?? true,
      thinking: shareData.content?.thinking ?? false,
      tools: shareData.content?.tools ?? false,
      suggestions: shareData.content?.suggestions ?? false,
      sources: shareData.content?.sources ?? false,
      workspaces: shareData.content?.workspaces ?? false,
    };
    void updateShare({ content: { ...content, [key]: !content[key] } });
  }

  async function updateChatFlags(
    id: string,
    patch: { pinned?: boolean; archived?: boolean },
  ) {
    const res = await fetch(`/api/chats/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    if (!res.ok) {
      toast.error("Chat update failed");
      return;
    }
    chatCacheRef.current.delete(id);
    if (patch.archived && activeChatIdRef.current === id) {
      openDraft();
    }
    await loadChats();
  }

  async function openChatLogs(id: string) {
    setChatLogsChatId(id);
    setChatLogsOpen(true);
    setChatLogsLoading(true);
    setChatLogsCategory("all");
    try {
      const res = await fetchReadWithRetry(`/api/chats/${encodeURIComponent(id)}/logs`, { cache: "no-store" });
      const data = (await res.json().catch(() => ({}))) as { logs?: ChatLogEntry[]; error?: string };
      if (!res.ok) throw new Error(data.error || "Failed to load chat logs");
      setChatLogs(data.logs || []);
    } catch (error) {
      setChatLogs([]);
      toast.error(error instanceof Error ? error.message : "Failed to load chat logs");
    } finally {
      setChatLogsLoading(false);
    }
  }

 async function moveChatToProject(chatId: string, projectId: string | null) {
 const res = await fetch(`/api/chats/${chatId}`, {
 method: "PATCH",
 headers: { "Content-Type": "application/json" },
 body: JSON.stringify({ projectId }),
 });
 if (!res.ok) {
 toast.error("Could not move chat");
 return;
 }
 await loadChats();
 }
  return { exportCurrentChat, openRename, submitRename, removeChat, openShareDialog, updateShare, toggleShareContent, updateChatFlags, openChatLogs, moveChatToProject };
}

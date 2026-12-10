"use client";
import { useCallback, useState } from "react";
import { toast } from "sonner";

export type ArchivedChat = {
  id: string;
  title: string;
  updatedAt: string;
  pinned?: boolean;
  archived?: boolean;
  share?: {
    id: string;
    active: boolean;
    passwordProtected: boolean;
  };
};

export function useArchivedChats({ onChatsChanged }: { onChatsChanged: () => void }) {
  const [archivedChats, setArchivedChats] = useState<ArchivedChat[]>([]);
  const [sharedChats, setSharedChats] = useState<ArchivedChat[]>([]);
  const [archivedChatsLoaded, setArchivedChatsLoaded] = useState(false);
  const [archivedChatsError, setArchivedChatsError] = useState("");

  const loadArchivedChats = useCallback(async () => {
    setArchivedChatsLoaded(false);
    setArchivedChatsError("");
    try {
      const chats: ArchivedChat[] = [];
      let cursor: string | null = null;
      do {
        const params = new URLSearchParams({ includeArchived: "true", limit: "100" });
        if (cursor) params.set("cursor", cursor);
        const res = await fetch("/api/chats?" + params, { cache: "no-store" });
        if (!res.ok) throw new Error("Failed to load archived chats");
        const data = (await res.json()) as { chats?: ArchivedChat[]; nextCursor: string | null };
        chats.push(...(data.chats || []));
        cursor = data.nextCursor;
      } while (cursor);
      setArchivedChats(chats.filter((chat) => chat.archived));
      setSharedChats(chats.filter((chat) => chat.share?.active));
    } catch (error) {
      setArchivedChatsError(error instanceof Error ? error.message : "Failed to load chats");
    } finally {
      setArchivedChatsLoaded(true);
    }
  }, []);

  async function updateArchivedChat(id: string, archived: boolean) {
    const res = await fetch(`/api/chats/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ archived }),
    });
    if (!res.ok) {
      toast.error("Failed to update chat");
      return;
    }
    await loadArchivedChats();
    onChatsChanged();
    toast.success(archived ? "Chat archived" : "Chat restored");
  }

  async function deleteArchivedChat(id: string) {
    const res = await fetch(`/api/chats/${id}`, { method: "DELETE" });
    if (!res.ok) {
      toast.error("Failed to delete chat");
      return;
    }
    await loadArchivedChats();
    onChatsChanged();
    toast.success("Chat deleted");
  }

  async function deactivateShare(chat: ArchivedChat) {
    const res = await fetch(`/api/chats/${chat.id}/share`, { method: "DELETE" });
    if (!res.ok) {
      toast.error("Failed to deactivate share");
      return;
    }
    await loadArchivedChats();
    onChatsChanged();
    toast.success("Share link deactivated");
  }

  return {
    archivedChats,
    sharedChats,
    archivedChatsLoaded,
    archivedChatsError,
    loadArchivedChats,
    updateArchivedChat,
    deleteArchivedChat,
    deactivateShare,
  };
}

"use client";
import type { ChatShareDraft } from "@/server/chats/chat-share-defaults";
import { useState } from "react";
import type { ChatLogEntry, ChatLogCategory } from "@/server/chats/chat-logs";
import type { ChatIndexEntry, ChatShareSettings } from "@/shared/contracts/chat-client";


export function useChatManagementState() {
  const [chatLogsOpen, setChatLogsOpen] = useState(false);
  const [chatLogs, setChatLogs] = useState<ChatLogEntry[]>([]);
  const [chatLogsChatId, setChatLogsChatId] = useState<string | null>(null);
  const [chatLogsLoading, setChatLogsLoading] = useState(false);
  const [chatLogsCategory, setChatLogsCategory] = useState<"all" | ChatLogCategory>("all");

  const [renameOpen, setRenameOpen] = useState(false);
  const [renameValue, setRenameValue] = useState("");
  const [renameChatId, setRenameChatId] = useState<string | null>(null);
  const [renameAgentTitleLocked, setRenameAgentTitleLocked] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Pick<ChatIndexEntry, "id" | "title"> | null>(null);
  const [deletingChat, setDeletingChat] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [shareData, setShareData] = useState<ChatShareSettings | null>(null);
  const [shareDraft, setShareDraft] = useState<(ChatShareDraft & { chatId: string }) | null>(null);
  const [excludedDraftNotes, setExcludedDraftNotes] = useState<string[]>([]);
  const [shareBusy, setShareBusy] = useState(false);
  const [shareError, setShareError] = useState("");
  const [sharePanelTab, setSharePanelTab] = useState<"link" | "content">("link");
  return {
    chatLogsOpen, setChatLogsOpen, chatLogs, setChatLogs, chatLogsChatId, setChatLogsChatId,
    chatLogsLoading, setChatLogsLoading, chatLogsCategory, setChatLogsCategory, renameOpen,
    setRenameOpen, renameValue, setRenameValue, renameChatId, setRenameChatId, renameAgentTitleLocked,
    setRenameAgentTitleLocked, deleteTarget, setDeleteTarget, deletingChat, setDeletingChat, shareOpen,
    setShareOpen, shareData, setShareData, shareDraft, setShareDraft, excludedDraftNotes,
    setExcludedDraftNotes, shareBusy, setShareBusy, shareError, setShareError, sharePanelTab,
    setSharePanelTab,
  };
}

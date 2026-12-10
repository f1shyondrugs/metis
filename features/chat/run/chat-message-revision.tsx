"use client";
import type { ChatSessionSnapshotState } from "@/features/chat/session/chat-session-snapshot-state";
import { toast } from "sonner";
import { hydrateQueuedFollowUp } from "@/features/chat/queue/queue-client";
import type { ToolPart, Msg, Chat } from "@/shared/contracts/chat-client";
import { mapApiMessages } from "@/features/chat/transcript/message-projection";
import { normalizeBrowserContext, workspacesFromChat } from "@/features/workspace/workspace-session";


type createMessageRevisionActionsBindings = {
  activeChatIdRef: React.RefObject<string | null>;
  reverting: boolean;
  setReverting: React.Dispatch<React.SetStateAction<boolean>>;
  queueDrainBlockedRef: React.RefObject<boolean>;
  modelId: string;
  setMessages: React.Dispatch<React.SetStateAction<import("@/shared/contracts/chat-client").Msg[]>>;
  setWorkspaces: React.Dispatch<React.SetStateAction<import("@/server/db/types").WorkspaceItem[]>>;
  setActiveWorkspaceId: React.Dispatch<React.SetStateAction<string | null>>;
  setAgentId: React.Dispatch<React.SetStateAction<string | undefined>>;
  setChatTitle: React.Dispatch<React.SetStateAction<string>>;
  setQueuedState: React.Dispatch<React.SetStateAction<import("@/features/chat/queue/queue-client").ChatQueueState<import("@/shared/contracts/chat-client").QueuedMessage>>>;
  setLiveStatus: React.Dispatch<React.SetStateAction<string>>;
  setBusySynced: (value: boolean) => void;
  sendInFlightKeysRef: React.RefObject<Set<string>>;
  lastSendFingerprintRef: React.RefObject<{ text: string; at: number; }>;
  setPendingFiles: (next: import("@/shared/contracts/chat-client").PendingFile[] | ((previous: import("@/shared/contracts/chat-client").PendingFile[]) => import("@/shared/contracts/chat-client").PendingFile[])) => void;
  chatCacheRef: React.RefObject<Map<string, import("@/shared/contracts/chat-client").ChatSnapshot>>;
  modelParams: import("@/shared/model-picker/model-types").ModelParamSelection[];
  stateRef: React.RefObject<ChatSessionSnapshotState>;
  loadChats: () => Promise<void>;
  setManualCleanupTools: React.Dispatch<React.SetStateAction<import("@/shared/contracts/chat-client").ToolPart[]>>;
  setSendLockTick: React.Dispatch<React.SetStateAction<number>>;
  revertTarget: import("@/shared/contracts/chat-client").Msg | null;
  busy: boolean;
  stopAgent: (options?: { forRevert?: boolean | undefined; }) => Promise<void>;
  setInput: React.Dispatch<React.SetStateAction<string>>;
  setComposerSyncNonce: React.Dispatch<React.SetStateAction<number>>;
  setReferences: (next: import("@/shared/contracts/chat-client").ReferenceItem[] | ((current: import("@/shared/contracts/chat-client").ReferenceItem[]) => import("@/shared/contracts/chat-client").ReferenceItem[])) => void;
  setReferenceText: React.Dispatch<React.SetStateAction<string>>;
  setRestoredAttachments: (next: import("@/features/chat/transcript/chat-attachment-previews").ChatAttachment[] | ((previous: import("@/features/chat/transcript/chat-attachment-previews").ChatAttachment[]) => import("@/features/chat/transcript/chat-attachment-previews").ChatAttachment[])) => void;
  setRevertTarget: React.Dispatch<React.SetStateAction<import("@/shared/contracts/chat-client").Msg | null>>;
  textareaRef: React.RefObject<HTMLTextAreaElement | null>;
  activeChatId: string | null;
  setEditingMessageId: React.Dispatch<React.SetStateAction<string | null>>;
  setEditValue: React.Dispatch<React.SetStateAction<string>>;
  editValue: string;
  send: (e?: React.FormEvent<Element> | React.KeyboardEvent<Element> | undefined, textOverride?: string | undefined, attachmentsOverride?: import("@/shared/contracts/chat-client").PendingFile[] | undefined, force?: boolean, referenceTextOverride?: string | undefined, referencesOverride?: import("@/shared/contracts/chat-client").ReferenceItem[] | undefined, messageIdOverride?: string | undefined, onAccepted?: (() => void) | undefined, storedAttachmentsOverride?: import("@/features/chat/transcript/chat-attachment-previews").ChatAttachment[] | undefined, sendQueuedNow?: boolean, queuedUploadIdsOverride?: string[] | undefined) => Promise<void>;
};
export function createMessageRevisionActions({
  activeChatIdRef, reverting, setReverting, queueDrainBlockedRef, modelId, setMessages, setWorkspaces,
  setActiveWorkspaceId, setAgentId, setChatTitle, setQueuedState, setLiveStatus, setBusySynced,
  sendInFlightKeysRef, lastSendFingerprintRef, setPendingFiles, chatCacheRef, modelParams, stateRef,
  loadChats, setManualCleanupTools, setSendLockTick, revertTarget, busy, stopAgent, setInput,
  setComposerSyncNonce, setReferences, setReferenceText, setRestoredAttachments, setRevertTarget,
  textareaRef, activeChatId, setEditingMessageId, setEditValue, editValue, send,
}: createMessageRevisionActionsBindings) {

  async function revertMessage(
    target: Msg,
    options: { keepMessage?: boolean; successMessage?: string | null; forEdit?: boolean } = {},
  ): Promise<boolean> {
    const chatId = activeChatIdRef.current;
    if (!chatId || reverting) return false;
    const keepMessage = options.keepMessage === true;
    setReverting(true);
    queueDrainBlockedRef.current = true;
    try {
      const res = await fetch(`/api/chats/${chatId}/revert`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messageId: target.id, keepMessage }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        chat?: Chat;
        conflicts?: Array<{ path?: string }>;
        nonReversible?: { count?: number; names?: string[]; tools?: ToolPart[] };
        warnings?: string[];
        error?: string;
      };
      if (!res.ok || !data.chat) {
        toast.error(
          options.forEdit && res.status === 404
            ? "Edit failed: this message is no longer in the chat"
            : data.error || "Revert failed",
        );
        return false;
      }
      if (activeChatIdRef.current !== chatId) return false;
      const nextMessages = mapApiMessages(data.chat.messages, data.chat.runStatus);
      const nextWorkspaces = workspacesFromChat(data.chat);
      const nextModelId = data.chat.modelId || modelId;
      setMessages(nextMessages);
      setWorkspaces(nextWorkspaces);
      setActiveWorkspaceId(nextWorkspaces[0]?.id ?? null);
      setAgentId(data.chat.agentId);
      setChatTitle(data.chat.title);
      setQueuedState({ chatId, messages: (data.chat.queuedMessages ?? []).map(hydrateQueuedFollowUp) });
      setLiveStatus("");
      setBusySynced(false);
      sendInFlightKeysRef.current.delete(chatId);
      sendInFlightKeysRef.current.delete("__draft__");
      lastSendFingerprintRef.current = { text: "", at: 0 };
      setPendingFiles((prev) => {
        for (const file of prev) {
          if (file.previewUrl) URL.revokeObjectURL(file.previewUrl);
        }
        return [];
      });
      chatCacheRef.current.set(chatId, {
        messages: nextMessages,
        chatTitle: data.chat.title,
      incognito: Boolean(data.chat.incognito),
        agentId: data.chat.agentId,
        modelId: nextModelId,
        modelParams,
        removedQueuedMessageIds: data.chat.removedQueuedMessageIds,
        queuedMessages: data.chat.queuedMessages ?? [],
        workspaces: nextWorkspaces,
        browserContext: normalizeBrowserContext(data.chat.browserContext, chatId),
        sessionState: data.chat.sessionState || {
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
      await loadChats();
      const conflicts = data.conflicts ?? [];
      const nonReversibleCount = data.nonReversible?.count ?? 0;
      const nonReversibleNames = data.nonReversible?.names ?? [];
      const nonReversibleTools = data.nonReversible?.tools
        ?? nonReversibleNames.map((name, index) => ({
          id: `${name}-${index}`,
          name,
          status: "unknown",
        }));
      const warningCount = data.warnings?.length ?? 0;
      if (conflicts.length || nonReversibleCount || warningCount) {
        const names = conflicts
          .map((entry) => entry.path)
          .filter(Boolean)
          .slice(0, 3)
          .join(", ");
        toast.warning(
          [
            conflicts.length ? `${conflicts.length} file conflict${conflicts.length === 1 ? "" : "s"}${names ? `: ${names}` : ""}` : "",
            nonReversibleCount ? `${nonReversibleCount} external action${nonReversibleCount === 1 ? "" : "s"} may need manual cleanup` : "",
            warningCount ? `${warningCount} warning${warningCount === 1 ? "" : "s"}` : "",
          ]
            .filter(Boolean)
            .join(" · "),
          nonReversibleNames.length
            ? {
                action: {
                  label: "Details",
                  onClick: () => setManualCleanupTools(nonReversibleTools),
                },
              }
            : undefined,
        );
        if (options.successMessage) toast.success(options.successMessage);
      } else if (options.successMessage !== null) {
        toast.success(
          options.successMessage ??
            "Message and following changes reverted",
        );
      }
      return true;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Revert failed");
      return false;
    } finally {
      setReverting(false);
      queueDrainBlockedRef.current = false;
      setSendLockTick((value) => value + 1);
    }
  }

  async function confirmRevert() {
    const target = revertTarget;
    const chatId = activeChatIdRef.current;
    if (!target || reverting || !chatId) return;
    if (busy) await stopAgent({ forRevert: true });
    const reverted = await revertMessage(target, {
      keepMessage: false,
      successMessage: "Message and following changes reverted",
    });
    if (reverted && activeChatIdRef.current === chatId) {
      setInput(target.content);
      setComposerSyncNonce((current) => current + 1);
      setReferences(target.references ?? []);
      setReferenceText(target.referenceText ?? "");
      setRestoredAttachments(target.attachments ?? []);
      setRevertTarget(null);
      window.setTimeout(() => textareaRef.current?.focus(), 0);
    }
  }

  function startEditing(message: Msg) {
    if (busy || reverting || !activeChatId || message.role !== "user") return;
    setEditingMessageId(message.id);
    setEditValue(message.content);
  }

  function cancelEditing() {
    if (reverting) return;
    setEditingMessageId(null);
    setEditValue("");
  }

  async function submitEdit(message: Msg) {
    const text = editValue.trim();
    if (!text || busy || reverting) return;
    const reverted = await revertMessage(message, {
      keepMessage: false,
      successMessage: null,
      forEdit: true,
    });
    if (!reverted) return;
    setEditingMessageId(null);
    setEditValue("");
    await send(
      undefined,
      text,
      [],
      false,
      message.referenceText,
      message.references,
      undefined,
      undefined,
      message.attachments,
    );
  }

  async function retryMessage(message: Msg) {
    if (reverting || !activeChatId || !message.content.trim()) return;
    if (busy) await stopAgent({ forRevert: true });
    const text = message.content.trim();
    const reverted = await revertMessage(message, {
      keepMessage: false,
      successMessage: null,
    });
    if (!reverted) return;
    queueDrainBlockedRef.current = false;
    await send(
      undefined,
      text,
      [],
      true,
      message.referenceText,
      message.references,
      undefined,
      undefined,
      message.attachments,
    );
  }
  return { revertMessage, confirmRevert, startEditing, cancelEditing, submitEdit, retryMessage };
}

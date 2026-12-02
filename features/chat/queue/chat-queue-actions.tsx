"use client";
import type { ChatSessionSnapshotState } from "@/features/chat/session/chat-session-snapshot-state";
import { toast } from "sonner";
import { mergeQueuedFollowUps, shouldStartQueuedFollowUp } from "@/features/chat/composer/composer-send";
import { hydrateQueuedFollowUp, removeQueuedFollowUp, saveQueuedFollowUps, serializeQueuedFollowUps } from "@/features/chat/queue/queue-client";
import { deleteClientChatSnapshot, writeClientChatSnapshot } from "@/features/chat/session/client-chat-cache";
import type { QueuedMessage, PendingFile, PersistedQueuedMessage } from "@/shared/contracts/chat-client";
import { completedPendingUpload } from "@/features/chat/composer/attachment-surfaces";


type createChatQueueActionsBindings = {
  removedQueueIdsRef: React.RefObject<Map<string, Set<string>>>;
  activeChatIdRef: React.RefObject<string | null>;
  stateRef: React.RefObject<ChatSessionSnapshotState>;
  queuedSendRef: React.RefObject<Set<string>>;
  setQueuedState: React.Dispatch<React.SetStateAction<import("@/features/chat/queue/queue-client").ChatQueueState<import("@/shared/contracts/chat-client").QueuedMessage>>>;
  activeChatId: string | null;
  loadingChatId: string | null;
  queuedState: import("@/features/chat/queue/queue-client").ChatQueueState<import("@/shared/contracts/chat-client").QueuedMessage>;
  restoredAttachments: import("@/features/chat/transcript/chat-attachment-previews").ChatAttachment[];
  queuedVoiceCorrectionsRef: React.RefObject<{ clear: () => void; forget: (chatId: string, ownerId: string, id: string) => void; remember(chatId: string, ownerId: string, id: string, word: string, now?: number): void; accept(chatId: string, ownerId: string, messages: Iterable<{ id: string; role: string; }>, removed?: Iterable<string>, now?: number): string[]; } | null>;
  referenceText: string;
  references: import("@/shared/contracts/chat-client").ReferenceItem[];
  setQueuedMessages: (update: import("@/features/chat/queue/queue-client").ChatQueueUpdate<import("@/shared/contracts/chat-client").QueuedMessage>) => void;
  setComposerFullscreen: React.Dispatch<React.SetStateAction<boolean>>;
  setInputGuarded: (value: string, reason?: "submitted" | "queued" | undefined) => void;
  setComposerSyncNonce: React.Dispatch<React.SetStateAction<number>>;
  setReferenceText: React.Dispatch<React.SetStateAction<string>>;
  setReferences: (next: import("@/shared/contracts/chat-client").ReferenceItem[] | ((current: import("@/shared/contracts/chat-client").ReferenceItem[]) => import("@/shared/contracts/chat-client").ReferenceItem[])) => void;
  clearPendingFiles: (key?: string, sentFiles?: import("@/shared/contracts/chat-client").PendingFile[] | undefined) => void;
  setRestoredAttachments: (next: import("@/features/chat/transcript/chat-attachment-previews").ChatAttachment[] | ((previous: import("@/features/chat/transcript/chat-attachment-previews").ChatAttachment[]) => import("@/features/chat/transcript/chat-attachment-previews").ChatAttachment[])) => void;
  fileInputRef: React.RefObject<HTMLInputElement | null>;
  queuedMessages: import("@/shared/contracts/chat-client").QueuedMessage[];
  pendingQuestion: import("@/features/chat/transcript/question-contract").PendingChatQuestion | null;
  pendingQuestionIdRef: React.RefObject<string | null>;
  answeringQuestion: boolean;
  runtimeRef: React.RefObject<Map<string, import("@/shared/contracts/chat-client").ChatRuntime>>;
  queueDrainRef: React.RefObject<boolean>;
  sendInFlightKeysRef: React.RefObject<Set<string>>;
  busy: boolean;
  busyRef: React.RefObject<boolean>;
  modelId: string;
  queueDrainBlockedRef: React.RefObject<boolean>;
  setSendLockTick: React.Dispatch<React.SetStateAction<number>>;
  send: (e?: React.FormEvent<Element> | React.KeyboardEvent<Element> | undefined, textOverride?: string | undefined, attachmentsOverride?: import("@/shared/contracts/chat-client").PendingFile[] | undefined, force?: boolean, referenceTextOverride?: string | undefined, referencesOverride?: import("@/shared/contracts/chat-client").ReferenceItem[] | undefined, messageIdOverride?: string | undefined, onAccepted?: (() => void) | undefined, storedAttachmentsOverride?: import("@/features/chat/transcript/chat-attachment-previews").ChatAttachment[] | undefined, sendQueuedNow?: boolean, queuedUploadIdsOverride?: string[] | undefined) => Promise<void>;
  chatCacheRef: React.RefObject<Map<string, import("@/shared/contracts/chat-client").ChatSnapshot>>;
  chatCacheScope: string;
  handleComposerInputChange: (value: string, cursorPosition: number) => void;
  inputCommitTimerRef: React.RefObject<number>;
  setInput: React.Dispatch<React.SetStateAction<string>>;
  setPendingFiles: (next: import("@/shared/contracts/chat-client").PendingFile[] | ((previous: import("@/shared/contracts/chat-client").PendingFile[]) => import("@/shared/contracts/chat-client").PendingFile[])) => void;
  setReferenceMenu: React.Dispatch<React.SetStateAction<{ query: string; kind: "canvas" | "plan" | "terminal" | "browser" | "memory" | "chat" | "file" | "note" | "issue" | "calendar-event" | "automation" | "skill" | null; search?: string | undefined; start: number; end: number; } | null>>;
  setSlashMenu: React.Dispatch<React.SetStateAction<{ trigger: import("@/features/chat/composer/slash-commands").SlashTrigger | null; path: string[]; query: string; } | null>>;
  textareaRef: React.RefObject<HTMLTextAreaElement | null>;
  draggedQueueId: string | null;
};
export function createChatQueueActions({
  removedQueueIdsRef, activeChatIdRef, stateRef, queuedSendRef, setQueuedState, activeChatId,
  loadingChatId, queuedState, restoredAttachments, queuedVoiceCorrectionsRef, referenceText, references,
  setQueuedMessages, setComposerFullscreen, setInputGuarded, setComposerSyncNonce, setReferenceText,
  setReferences, clearPendingFiles, setRestoredAttachments, fileInputRef, queuedMessages,
  pendingQuestion, pendingQuestionIdRef, answeringQuestion, runtimeRef, queueDrainRef,
  sendInFlightKeysRef, busy, busyRef, modelId, queueDrainBlockedRef, setSendLockTick, send,
  chatCacheRef, chatCacheScope, handleComposerInputChange, inputCommitTimerRef, setInput,
  setPendingFiles, setReferenceMenu, setSlashMenu, textareaRef, draggedQueueId,
}: createChatQueueActionsBindings) {
  function removedIdsFor(chatId: string) {
    let ids = removedQueueIdsRef.current.get(chatId);
    if (!ids) {
      ids = new Set();
      removedQueueIdsRef.current.set(chatId, ids);
    }
    return ids;
  }

  function applyServerQueuedMessages(chatId: string, server: PersistedQueuedMessage[], removedIds?: string[]) {
    if (activeChatIdRef.current !== chatId) return;
    for (const id of removedIds ?? []) removedIdsFor(chatId).add(id);
    const consumed = new Set<string>((stateRef.current.chatId === chatId ? stateRef.current.messages : [])
      .filter((message) => message.role === "user" && !queuedSendRef.current.has(message.id))
      .map((message) => message.id));
    setQueuedState((current) => {
      // A null owner marks a cached/loading view whose queue is not yet hydrated.
      if (current.chatId !== null && current.chatId !== chatId) return current;
      const items = current.chatId === chatId ? current.messages : [];
      const messages = mergeQueuedFollowUps(
        items,
        server.map(hydrateQueuedFollowUp),
        { consumedIds: consumed, removedIds: removedIdsFor(chatId) },
      );
      return current.chatId === chatId && messages === current.messages ? current : { chatId, messages };
    });
  }

  function persistQueuedFollowUps(chatId: string | null, items: QueuedMessage[], keepalive = false) {
    if (!chatId || activeChatIdRef.current !== chatId ||
      stateRef.current.chatId !== chatId || stateRef.current.queueChatId !== chatId || stateRef.current.loadingChatId) return;
    const consumed = new Set<string>(stateRef.current.messages
      .filter((message) => message.role === "user" && !queuedSendRef.current.has(message.id))
      .map((message) => message.id));
    const removed = removedIdsFor(chatId);
    const payload = items.filter((item) => !consumed.has(item.id) && !removed.has(item.id));
    // Queue removals use DELETE or dispatch; an empty autosave has no work.
    if (!payload.length) return;
    void saveQueuedFollowUps(chatId, serializeQueuedFollowUps(payload, "autosave"), { request: fetch, keepalive }).catch((error) => {
      toast.error(error instanceof Error ? error.message : "Could not save queued messages.");
    });
  }

  function queueCurrentMessage(text: string, files: PendingFile[], correction?: { ownerId: string; word: string }) {
    if (activeChatIdRef.current !== activeChatId || loadingChatId || queuedState.chatId !== activeChatId ||
      stateRef.current.chatId !== activeChatId || stateRef.current.queueChatId !== activeChatId || stateRef.current.loadingChatId) return;
    const uploadIds: string[] = [];
    const queuedFiles: PendingFile[] = [];
    for (const pending of files) {
      const uploaded = completedPendingUpload(pending);
      if (!uploaded) {
        toast.error("Wait for attachments to finish uploading before queuing.");
        return;
      }
      uploadIds.push(uploaded.id);
      // The composer releases its blob URL when cleared. A completed upload's
      // authenticated URL stays usable in the queue and on moving it back to edit.
      queuedFiles.push({ ...pending, previewUrl: `/api/file-uploads/${encodeURIComponent(uploaded.id)}/file`, fromQueue: true });
    }
    const current = stateRef.current.queuedMessages.filter((item) => !activeChatId || !removedIdsFor(activeChatId).has(item.id));
    if (!files.length && !restoredAttachments.length && text && current.some((item) => item.text === text && !item.files.length && !item.storedAttachments?.length && !item.uploadIds?.length)) return;
    const id = `q-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    if (activeChatId && correction) queuedVoiceCorrectionsRef.current!.remember(activeChatId, correction.ownerId, id, correction.word);
    const next = [
      ...current,
      {
        id,
        text,
        files: queuedFiles,
        ...(uploadIds.length ? { uploadIds } : {}),
        ...(referenceText.trim() ? { referenceText: referenceText.trim() } : {}),
        ...(references.length ? { references: [...references] } : {}),
        ...(restoredAttachments.length ? { storedAttachments: [...restoredAttachments] } : {}),
      },
    ];
    // Network handoff and the lifecycle snapshot must happen in this event,
    // before React schedules a render or the browser freezes a hidden tab.
    stateRef.current.queuedMessages = next;
    setQueuedMessages(next);
    persistQueuedFollowUps(activeChatId, next);
    setComposerFullscreen(false);
    setInputGuarded("", "queued");
    setComposerSyncNonce((current) => current + 1);
    setReferenceText("");
    setReferences([]);
    clearPendingFiles();
    setRestoredAttachments([]);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  async function sendQueuedMessage(message: QueuedMessage) {
    if (activeChatIdRef.current !== activeChatId || loadingChatId || queuedState.chatId !== activeChatId ||
      !queuedMessages.some((item) => item.id === message.id)) return;
    if (pendingQuestion || pendingQuestionIdRef.current || answeringQuestion) {
      toast.info("Answer the agent's question before sending queued messages.");
      return;
    }
    if (queuedSendRef.current.has(message.id)) return;
    const activeId = activeChatIdRef.current;
    const activeRuntime = activeId ? runtimeRef.current.get(activeId) : undefined;
    const sendLockKey = activeId || "__draft__";
    const canStart = shouldStartQueuedFollowUp({
      drainInFlight: queueDrainRef.current || queuedSendRef.current.size > 0,
      sendInFlight: sendInFlightKeysRef.current.has(sendLockKey),
      busy: busy || busyRef.current,
      waitingForQuestion: Boolean(pendingQuestion || pendingQuestionIdRef.current),
      hasActiveRuntime: Boolean(activeRuntime),
      interruptActiveRun: true,
    });
    if (!canStart) {
      toast.info("Wait for the previous message to be accepted, then try Send now again.");
      return;
    }
    if (!modelId.trim()) {
      toast.error("Select a model first");
      return;
    }
    activeRuntime?.abortController.abort();
    queuedSendRef.current.add(message.id);
    queueDrainRef.current = true;
    queueDrainBlockedRef.current = true;
    let released = false;
    const releaseQueueSubmission = () => {
      if (released) return;
      released = true;
      queuedSendRef.current.delete(message.id);
      queueDrainRef.current = queuedSendRef.current.size > 0;
      queueDrainBlockedRef.current = false;
      setSendLockTick((value) => value + 1);
    };
    try {
      await send(
        undefined,
        message.text,
        message.files,
        true,
        message.referenceText,
        message.references,
        message.id,
        () => {
          releaseQueueSubmission();
          setQueuedMessages((current) => current.filter((item) => item.id !== message.id));
        },
        message.storedAttachments,
        true,
        message.uploadIds,
      );
    } finally {
      releaseQueueSubmission();
    }
  }

  async function removeMessageFromQueue(message: QueuedMessage, onRemoved?: () => void) {
    if (activeChatIdRef.current !== activeChatId || loadingChatId || queuedState.chatId !== activeChatId) return false;
    const chatId = activeChatId;
    const index = queuedMessages.findIndex((item) => item.id === message.id);
    if (index < 0 || queuedSendRef.current.has(message.id)) return false;
    try {
      return await removeQueuedFollowUp({
        chatId,
        messageId: message.id,
        retainDraftPreviews: Boolean(onRemoved),
        removedIds: removedIdsFor(chatId ?? ""),
        removeLocally: () => {
          setQueuedMessages((current) => current.filter((item) => item.id !== message.id));
          onRemoved?.();
          if (!chatId) return;
          const cached = chatCacheRef.current.get(chatId);
          if (!cached) return;
          const next = {
            ...cached,
            queuedMessages: (cached.queuedMessages ?? []).filter((item) => item.id !== message.id),
            removedQueuedMessageIds: [...removedIdsFor(chatId)],
          };
          chatCacheRef.current.set(chatId, next);
          if (!next.incognito) void writeClientChatSnapshot(chatCacheScope, chatId, next);
        },
        restoreLocally: () => {
          if (chatId) {
            chatCacheRef.current.delete(chatId);
            void deleteClientChatSnapshot(chatCacheScope, chatId);
          }
          if (activeChatIdRef.current !== chatId) return;
          setQueuedMessages((current) => {
            if (current.some((item) => item.id === message.id)) return current;
            const next = [...current];
            next.splice(Math.max(0, index), 0, message);
            return next;
          });
        },
      });
    } catch (error) {
      toast.error(onRemoved
        ? "Could not remove the original queued message. It is still queued; your draft has been kept."
        : error instanceof Error ? error.message : "Could not remove queued message");
      return false;
    }
  }

  async function editQueuedMessage(message: QueuedMessage) {
    const sendLockKey = activeChatIdRef.current || "__draft__";
    if (sendInFlightKeysRef.current.has(sendLockKey)) return;
    const editLockKey = "queue-edit:" + sendLockKey;
    let locked = false;
    try {
      // Transfer the draft in the same event as the optimistic removal. The DELETE
      // acknowledgement must never gate editing or overwrite a newer draft/chat.
      await removeMessageFromQueue(message, () => {
        // Keep submission blocked until the original can no longer be sent too.
        sendInFlightKeysRef.current.add(sendLockKey);
        sendInFlightKeysRef.current.add(editLockKey);
        locked = true;
        setSendLockTick((value) => value + 1);
        handleComposerInputChange(message.text, message.text.length);
        if (inputCommitTimerRef.current) window.clearTimeout(inputCommitTimerRef.current);
        inputCommitTimerRef.current = 0;
        setInput(message.text);
        setComposerSyncNonce((current) => current + 1);
        setReferenceText(message.referenceText ?? "");
        setReferences(message.references ?? []);
        setPendingFiles(message.files);
        setRestoredAttachments(message.storedAttachments ?? []);
        setReferenceMenu(null);
        setSlashMenu(null);
        if (fileInputRef.current) fileInputRef.current.value = "";
        const chatId = activeChatIdRef.current;
        window.setTimeout(() => {
          if (activeChatIdRef.current === chatId) textareaRef.current?.focus();
        }, 0);
      });
    } finally {
      if (locked) {
        sendInFlightKeysRef.current.delete(sendLockKey);
        sendInFlightKeysRef.current.delete(editLockKey);
        setSendLockTick((value) => value + 1);
      }
    }
  }

  function moveQueuedMessage(messageId: string, direction: -1 | 1) {
    setQueuedMessages((current) => {
      const index = current.findIndex((item) => item.id === messageId);
      const target = index + direction;
      if (index < 0 || target < 0 || target >= current.length) return current;
      const next = [...current];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  }

  function dropQueuedMessage(targetId: string) {
    if (!draggedQueueId || draggedQueueId === targetId) return;
    setQueuedMessages((current) => {
      const from = current.findIndex((item) => item.id === draggedQueueId);
      const to = current.findIndex((item) => item.id === targetId);
      if (from < 0 || to < 0) return current;
      const next = [...current];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      return next;
    });
  }
  return { removedIdsFor, applyServerQueuedMessages, persistQueuedFollowUps, queueCurrentMessage, sendQueuedMessage, removeMessageFromQueue, editQueuedMessage, moveQueuedMessage, dropQueuedMessage };
}

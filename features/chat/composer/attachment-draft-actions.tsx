"use client";
import { ClipboardEvent } from "react";
import { startUpload, waitForUpload, cancelUpload } from "@/shared/attachments/background-uploads";
import { composerAttachmentKey, saveDraftAttachments } from "@/features/chat/composer/chat-draft-attachments";
import type { StoredAttachment } from "@/server/chats/uploads";
import { toast } from "sonner";
import type { PendingFile, MsgAttachment } from "@/shared/contracts/chat-client";
import { completedPendingUpload } from "@/features/chat/composer/attachment-surfaces";
import { MAX_PENDING_FILES } from "@/features/chat/composer/composer-attachment-limit";

type createAttachmentDraftActionsBindings = {
  openDraft: (opts?: { skipNav?: boolean | undefined; projectId?: string | null | undefined; } | undefined) => void;
  activeChatIdRef: React.RefObject<string | null>;
  incognito: boolean;
  attachmentDraftOwnerRef: React.RefObject<string | undefined>;
  privateAttachmentDraftKeys: React.RefObject<Set<string>>;
  pendingByChatRef: React.RefObject<Map<string, import("@/shared/contracts/chat-client").PendingFile[]>>;
  restoredAttachmentsRef: React.RefObject<Map<string | null, import("@/features/chat/transcript/chat-attachment-previews").ChatAttachment[]>>;
  setRestoredAttachmentsByChat: React.Dispatch<React.SetStateAction<Map<string | null, import("@/features/chat/transcript/chat-attachment-previews").ChatAttachment[]>>>;
  activeChatIncognito: boolean;
  pendingFilesRef: React.RefObject<import("@/shared/contracts/chat-client").PendingFile[]>;
  setVisiblePendingFiles: React.Dispatch<React.SetStateAction<import("@/shared/contracts/chat-client").PendingFile[]>>;
  loadingChatId: string | null;
  activeChatId: string | null;
  chatTitle: string;
  fileInputRef: React.RefObject<HTMLInputElement | null>;
};
export function createAttachmentDraftActions({
  openDraft, activeChatIdRef, incognito, attachmentDraftOwnerRef, privateAttachmentDraftKeys,
  pendingByChatRef, restoredAttachmentsRef, setRestoredAttachmentsByChat, activeChatIncognito,
  pendingFilesRef, setVisiblePendingFiles, loadingChatId, activeChatId, chatTitle, fileInputRef,
}: createAttachmentDraftActionsBindings) {

  async function attachProjectFileToNextChat(
    projectId: string,
    file: { id: string; name: string; mimeType: string },
  ) {
    try {
      openDraft({ projectId });
      const response = await fetch(
        `/api/projects/${encodeURIComponent(projectId)}/files/${encodeURIComponent(file.id)}`,
        { credentials: "same-origin" },
      );
      if (!response.ok) throw new Error(`Could not load ${file.name}.`);
      const blob = await response.blob();
      addPendingFiles([new File([blob], file.name, { type: file.mimeType })]);
      toast.success(`${file.name} attached to the next chat`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : `Could not attach ${file.name}.`);
    }
  }

  function activeAttachmentDraftKey() {
    return composerAttachmentKey(activeChatIdRef.current, incognito);
  }

  function persistDraftAttachments(key: string) {
    const ownerId = attachmentDraftOwnerRef.current;
    if (!ownerId || key === "__private_draft__" || privateAttachmentDraftKeys.current.has(key)) return;
    const chatId = key === "__draft__" ? null : key;
    const uploads = (pendingByChatRef.current.get(key) ?? []).flatMap((pending) => {
      const upload = completedPendingUpload(pending);
      return upload ? [upload] : [];
    });
    const stored = (restoredAttachmentsRef.current.get(chatId) ?? []).filter((entry): entry is StoredAttachment =>
      typeof entry.storedName === "string" && typeof entry.size === "number");
    try { saveDraftAttachments(window.localStorage, ownerId, chatId, { uploads, stored }); }
    catch { /* Storage may be unavailable; keep the in-memory draft. */ }
  }

  function setRestoredAttachments(next: MsgAttachment[] | ((previous: MsgAttachment[]) => MsgAttachment[])) {
    const chatId = activeChatIdRef.current;
    const attachments = typeof next === "function" ? next(restoredAttachmentsRef.current.get(chatId) ?? []) : next;
    restoredAttachmentsRef.current.set(chatId, attachments);
    setRestoredAttachmentsByChat(new Map(restoredAttachmentsRef.current));
    if (!incognito && !activeChatIncognito) persistDraftAttachments(activeAttachmentDraftKey());
  }

  function setPendingFiles(next: PendingFile[] | ((previous: PendingFile[]) => PendingFile[])) {
    const key = activeAttachmentDraftKey();
    if (incognito || activeChatIncognito) privateAttachmentDraftKeys.current.add(key);
    const previous = pendingByChatRef.current.get(key) || [];
    const files = typeof next === "function" ? next(previous) : next;
    pendingByChatRef.current.set(key, files);
    pendingFilesRef.current = files;
    setVisiblePendingFiles(files);
    persistDraftAttachments(key);
  }

  function addPendingFiles(files: FileList | File[]) {
    if (loadingChatId || activeChatIdRef.current !== activeChatId) return;
    const list = Array.from(files).filter((f) => f.size > 0);
    if (!list.length) return;

    setPendingFiles((prev) => {
      const room = MAX_PENDING_FILES - prev.length;
      if (room <= 0) {
        toast.error(`Max ${MAX_PENDING_FILES} files`);
        return prev;
      }
      if (list.length > room) {
        toast.error(`Max ${MAX_PENDING_FILES} files`);
      }
      // The upload API validates the account limit before accepting file bytes.
      const nextFiles = list.slice(0, room);
      const owner = attachmentDraftOwnerRef.current;
      const privateDraft = incognito || activeChatIncognito;
      const next = nextFiles.map((file) => {
        const id = `pf-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
        const uploadTaskId = startUpload(file, { label: chatTitle || "New chat" });
        if (!privateDraft && owner) {
          void waitForUpload(uploadTaskId).then(() => {
            if (attachmentDraftOwnerRef.current !== owner) return;
            // The selected chat may have changed while bytes were uploading.
            for (const [key, pending] of pendingByChatRef.current) {
              if (pending.some((entry) => entry.id === id)) persistDraftAttachments(key);
            }
          }).catch(() => undefined);
        }
        return { id, uploadTaskId, file, previewUrl: URL.createObjectURL(file) };
      });
      return [...prev, ...next];
    });
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  function removePendingFile(id: string) {
    setPendingFiles((prev) => {
      const target = prev.find((p) => p.id === id);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      if (target?.uploadTaskId) cancelUpload(target.uploadTaskId);
      return prev.filter((p) => p.id !== id);
    });
  }

  function clearPendingFiles(key = activeAttachmentDraftKey(), sentFiles?: PendingFile[]) {
    const previous = pendingByChatRef.current.get(key) || [];
    const sentIds = sentFiles ? new Set(sentFiles.map((file) => file.id)) : undefined;
    for (const pending of previous) {
      if ((!sentIds || sentIds.has(pending.id)) && pending.previewUrl) URL.revokeObjectURL(pending.previewUrl);
    }
    const remaining = sentIds ? previous.filter((file) => !sentIds.has(file.id)) : [];
    pendingByChatRef.current.set(key, remaining);
    if (activeAttachmentDraftKey() === key) {
      pendingFilesRef.current = remaining;
      setVisiblePendingFiles(remaining);
    }
    persistDraftAttachments(key);
  }

  function onComposerPaste(e: ClipboardEvent<HTMLTextAreaElement>) {
    const items = e.clipboardData?.items;
    if (!items) return;
    const imageFiles: File[] = [];
    for (const item of Array.from(items)) {
      if (item.kind === "file" && item.type.startsWith("image/")) {
        const file = item.getAsFile();
        if (file && file.size > 0) imageFiles.push(file);
      }
    }
    if (!imageFiles.length) return;
    e.preventDefault();
    addPendingFiles(imageFiles);
  }
  return { attachProjectFileToNextChat, activeAttachmentDraftKey, persistDraftAttachments, setRestoredAttachments, setPendingFiles, addPendingFiles, removePendingFile, clearPendingFiles, onComposerPaste };
}

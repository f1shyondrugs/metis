"use client";
import { useEffect, useLayoutEffect } from "react";
import { composerAttachmentKey, readDraftAttachments } from "@/features/chat/composer/chat-draft-attachments";


type UseSyncPendingFilesRefBindings = {
  pendingFilesRef: React.RefObject<import("@/shared/contracts/chat-client").PendingFile[]>;
  pendingFiles: import("@/shared/contracts/chat-client").PendingFile[];
};
export function useSyncPendingFilesRef(read: () => UseSyncPendingFilesRefBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      pendingFilesRef, pendingFiles,
    } = read();
    pendingFilesRef.current = pendingFiles;
  }, dependencies);
}

type UseReleaseDraftFileUrlsBindings = {
  pendingByChatRef: React.RefObject<Map<string, import("@/shared/contracts/chat-client").PendingFile[]>>;
};
export function useReleaseDraftFileUrls(read: () => UseReleaseDraftFileUrlsBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      pendingByChatRef,
    } = read();
    return () => {
      for (const p of [...pendingByChatRef.current.values()].flat()) {
        if (p.previewUrl) URL.revokeObjectURL(p.previewUrl);
      }
    };
  }, dependencies);
}

type UseSwitchAttachmentDraftOwnerBindings = {
  boundAttachmentOwnerRef: React.RefObject<string | undefined>;
  draftOwnerId: string | undefined;
  pendingByChatRef: React.RefObject<Map<string, import("@/shared/contracts/chat-client").PendingFile[]>>;
  privateAttachmentDraftKeys: React.RefObject<Set<string>>;
  restoredAttachmentsRef: React.RefObject<Map<string | null, import("@/features/chat/transcript/chat-attachment-previews").ChatAttachment[]>>;
  setRestoredAttachmentsByChat: React.Dispatch<React.SetStateAction<Map<string | null, import("@/features/chat/transcript/chat-attachment-previews").ChatAttachment[]>>>;
  pendingFilesRef: React.RefObject<import("@/shared/contracts/chat-client").PendingFile[]>;
  setVisiblePendingFiles: React.Dispatch<React.SetStateAction<import("@/shared/contracts/chat-client").PendingFile[]>>;
};
export function useSwitchAttachmentDraftOwner(read: () => UseSwitchAttachmentDraftOwnerBindings, dependencies: React.DependencyList) {
  useLayoutEffect(() => {
    const {
      boundAttachmentOwnerRef, draftOwnerId, pendingByChatRef, privateAttachmentDraftKeys,
      restoredAttachmentsRef, setRestoredAttachmentsByChat, pendingFilesRef, setVisiblePendingFiles,
    } = read();
    const previous = boundAttachmentOwnerRef.current;
    if (previous && previous !== draftOwnerId) {
      for (const files of pendingByChatRef.current.values()) {
        for (const pending of files) {
          if (pending.previewUrl?.startsWith("blob:")) URL.revokeObjectURL(pending.previewUrl);
        }
      }
      pendingByChatRef.current.clear();
      privateAttachmentDraftKeys.current.clear();
      restoredAttachmentsRef.current.clear();
      setRestoredAttachmentsByChat(new Map());
      pendingFilesRef.current = [];
      setVisiblePendingFiles([]);
    }
    boundAttachmentOwnerRef.current = draftOwnerId;
  }, dependencies);
}

type UseRestoreAttachmentDraftBindings = {
  loadingChatId: string | null;
  activeChatId: string | null;
  incognito: boolean;
  activeChatIncognito: boolean;
  privateAttachmentDraftKeys: React.RefObject<Set<string>>;
  pendingByChatRef: React.RefObject<Map<string, import("@/shared/contracts/chat-client").PendingFile[]>>;
  draftOwnerId: string | undefined;
  restoredAttachmentsRef: React.RefObject<Map<string | null, import("@/features/chat/transcript/chat-attachment-previews").ChatAttachment[]>>;
  setRestoredAttachmentsByChat: React.Dispatch<React.SetStateAction<Map<string | null, import("@/features/chat/transcript/chat-attachment-previews").ChatAttachment[]>>>;
  pendingFilesRef: React.RefObject<import("@/shared/contracts/chat-client").PendingFile[]>;
  setVisiblePendingFiles: React.Dispatch<React.SetStateAction<import("@/shared/contracts/chat-client").PendingFile[]>>;
};
export function useRestoreAttachmentDraft(read: () => UseRestoreAttachmentDraftBindings, dependencies: React.DependencyList) {
  useEffect(() => {
    const {
      loadingChatId, activeChatId, incognito, activeChatIncognito, privateAttachmentDraftKeys,
      pendingByChatRef, draftOwnerId, restoredAttachmentsRef, setRestoredAttachmentsByChat,
      pendingFilesRef, setVisiblePendingFiles,
    } = read();
    // Resolve chat privacy before reading any draft from browser storage.
    if (loadingChatId) return;
    const key = composerAttachmentKey(activeChatId, incognito);
    const privateDraft = activeChatId ? activeChatIncognito : incognito;
    if (privateDraft) privateAttachmentDraftKeys.current.add(key);
    let pending = pendingByChatRef.current.get(key);
    if (draftOwnerId && !privateDraft && (!pending || !restoredAttachmentsRef.current.has(activeChatId))) {
      try {
        const saved = readDraftAttachments(window.localStorage, draftOwnerId, activeChatId);
        if (!pending) {
          pending = saved.uploads.map((upload) => ({
            id: upload.id, uploaded: upload,
            file: { name: upload.name, size: upload.size, type: upload.mimeType },
            previewUrl: `/api/file-uploads/${encodeURIComponent(upload.id)}/file`,
          }));
          pendingByChatRef.current.set(key, pending);
        }
        if (!restoredAttachmentsRef.current.has(activeChatId)) {
          restoredAttachmentsRef.current.set(activeChatId, saved.stored);
          setRestoredAttachmentsByChat(new Map(restoredAttachmentsRef.current));
        }
      } catch { /* Storage unavailable; do not block the composer. */ }
    }
    const files = pending ?? [];
    pendingFilesRef.current = files;
    setVisiblePendingFiles(files);
  }, dependencies);
}

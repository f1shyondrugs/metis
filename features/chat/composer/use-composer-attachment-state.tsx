"use client";
import { useRef, useState, useSyncExternalStore } from "react";
import { subscribeUploads, getUploadStatus } from "@/shared/attachments/background-uploads";
import { hasUnfinishedComposerUploads } from "@/features/chat/composer/composer-send";
import type { PendingFile, MsgAttachment } from "@/shared/contracts/chat-client";

export function useComposerAttachmentState({ authed, status, activeChatId }: {
  authed: boolean | null;
  status: import("@/features/account/account-shell-contract").StatusPayload | null;
  activeChatId: string | null;
}) {
  const [pendingFiles, setVisiblePendingFiles] = useState<PendingFile[]>([]);
  const pendingByChatRef = useRef(new Map<string, PendingFile[]>());
  const privateAttachmentDraftKeys = useRef(new Set<string>());
  const draftOwnerId = authed ? status?.draftOwnerId : undefined;
  const attachmentDraftOwnerRef = useRef(draftOwnerId);
  attachmentDraftOwnerRef.current = draftOwnerId;
  const boundAttachmentOwnerRef = useRef<string | undefined>(undefined);
  // Boolean snapshot avoids rerendering the whole chat for every upload byte.
  const attachmentSendBlocked = useSyncExternalStore(
    subscribeUploads,
    () => hasUnfinishedComposerUploads(pendingFiles, getUploadStatus),
    () => false,
  );
  const restoredAttachmentsRef = useRef(new Map<string | null, MsgAttachment[]>());
  const [restoredAttachmentsByChat, setRestoredAttachmentsByChat] = useState<Map<string | null, MsgAttachment[]>>(() => new Map());
  const restoredAttachments = restoredAttachmentsByChat.get(activeChatId) ?? [];
  const [activeAttachment, setActiveAttachment] = useState<{
    attachment: MsgAttachment;
    chatId?: string;
  } | null>(null);
  const pendingFilesRef = useRef<PendingFile[]>([]);
  return {
    pendingFiles, setVisiblePendingFiles, pendingByChatRef, privateAttachmentDraftKeys, draftOwnerId,
    attachmentDraftOwnerRef, boundAttachmentOwnerRef, attachmentSendBlocked, restoredAttachmentsRef,
    setRestoredAttachmentsByChat, restoredAttachments, activeAttachment, setActiveAttachment,
    pendingFilesRef,
  };
}

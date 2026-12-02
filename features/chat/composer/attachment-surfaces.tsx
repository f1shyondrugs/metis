"use client";

import type { PendingFile, MsgAttachment } from "@/shared/contracts/chat-client";
import { getCompletedUploadResult } from "@/shared/attachments/background-uploads";
import { Image as ImageIcon, Video, AudioLines, FileText, File as FileIcon } from "lucide-react";
import { isTextAttachment, fileViewKind, mimeTypeFromFileName } from "@/shared/attachments/file-types";
import { chatAttachmentUrl } from "@/features/chat/transcript/chat-attachment-previews";
import { ImageViewer } from "@/shared/attachments/image-viewer";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { FileEmbed } from "@/shared/attachments/file-embed";

export function completedPendingUpload(pending: PendingFile) {
  return pending.uploaded ?? (pending.uploadTaskId ? getCompletedUploadResult(pending.uploadTaskId) : undefined);
}

export function pendingFileAttachment(pending: PendingFile, previewUrl = pending.previewUrl): MsgAttachment {
  return {
    id: pending.id,
    name: pending.file.name,
    mimeType: pending.file.type || "application/octet-stream",
    kind: pending.file.type.startsWith("image/") ? "image" : "file",
    size: pending.file.size,
    previewUrl,
  };
}

export function detectedFileLinks(content: string) {
  const links = new Set<string>();
  const pattern = /(?:https?:\/\/[^\s<>()]+)?\/api\/(?:uploads\/[^)\s<>()]+|share\/attachment\?[^)\s<>()]+)/gi;
  for (const match of content.matchAll(pattern)) {
    const value = match[0].replace(/[.,;:!?]+$/, "");
    if (value) links.add(value);
  }
  return [...links];
}

export function AttachmentIcon({ mimeType, className }: { mimeType: string; className?: string }) {
  if (mimeType.startsWith("image/")) return <ImageIcon className={className} />;
  if (mimeType.startsWith("video/")) return <Video className={className} />;
  if (mimeType.startsWith("audio/")) return <AudioLines className={className} />;
  if (isTextAttachment(mimeType, "")) return <FileText className={className} />;
  return <FileIcon className={className} />;
}

export function truncateFileName(name: string, max = 22): string {
  if (name.length <= max) return name;
  const extIdx = name.lastIndexOf("../../components.json");
  if (extIdx > 0 && name.length - extIdx <= 6) {
    const ext = name.slice(extIdx);
    const keep = Math.max(4, max - ext.length - 1);
    return `${name.slice(0, keep)}…${ext}`;
  }
  return `${name.slice(0, max - 1)}…`;
}

export function AttachmentViewer({
  active,
  onOpenChange,
}: {
  active: { attachment: MsgAttachment; chatId?: string } | null;
  onOpenChange: (open: boolean) => void;
}) {
  const attachment = active?.attachment;
  const url = attachment && chatAttachmentUrl(attachment, active?.chatId);
  if (attachment && url && fileViewKind(attachment.mimeType,attachment.name) === "image")
    return <ImageViewer image={{src:url,alt:attachment.name,name:attachment.name}} onOpenChange={onOpenChange}/>;
  return <Dialog open={Boolean(active)} onOpenChange={onOpenChange}>
    <DialogContent className="max-h-[90dvh] max-w-5xl overflow-auto p-4">
      <DialogHeader><DialogTitle className="truncate pr-8">{attachment?.name || "Attachment"}</DialogTitle></DialogHeader>
      {attachment && url ? <FileEmbed file={{...attachment,url}} className="max-h-[75dvh] min-h-64"/> : <p>Preview unavailable.</p>}
    </DialogContent>
  </Dialog>;
}

export function FileShareEmbed({href}: {href:string;onOpen:(attachment:MsgAttachment)=>void}) {
  let name = href.includes("?") ? new URL(href,"http://localhost").searchParams.get("name") || "Shared file" : href.split("/").pop() || "Shared file";
  try {name=decodeURIComponent(name);} catch {}
  return <FileEmbed file={{url:href,name,mimeType:mimeTypeFromFileName(name)}} className="mt-3 w-full max-w-full max-h-96 rounded-lg border border-border/40"/>;
}

export function paintVoiceWaveform(root: HTMLDivElement | null, level: number) {
  if (!root) return;
  const bars = root.children;
  for (let index = 0; index < bars.length; index += 1) {
    const detail = 0.35 + Math.abs(Math.sin(index * 1.73)) * 0.65;
    (bars[index] as HTMLElement).style.height = `${Math.max(2, 2 + level * (8 + detail * 14))}px`;
  }
}

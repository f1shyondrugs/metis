"use client";
import { UploadProgress } from "@/features/workspace/files/upload-progress";
import { X } from "lucide-react";
import { cn } from "@/shared/ui/utils";
import { pendingFileAttachment, AttachmentIcon } from "@/features/chat/composer/attachment-surfaces";


type ComposerPendingAttachmentsProps = {
  pendingFiles: import("@/shared/contracts/chat-client").PendingFile[];
  setActiveAttachment: React.Dispatch<React.SetStateAction<{ attachment: import("@/features/chat/transcript/chat-attachment-previews").ChatAttachment; chatId?: string | undefined; } | null>>;
  activeChatId: string | null;
  removePendingFile: (id: string) => void;
  composerFullscreen: boolean;
};

export function ComposerPendingAttachments({ pendingFiles, setActiveAttachment, activeChatId, removePendingFile, composerFullscreen }: ComposerPendingAttachmentsProps) {
  return (
    <>
        {pendingFiles.some((pending) => !pending.fromQueue) ? (
          <div className={cn("flex max-w-full gap-2 px-1 pt-1 pb-1", composerFullscreen ? "flex-col" : "overflow-x-auto overscroll-x-contain")}>
            {pendingFiles.filter((pending) => !pending.fromQueue).map((p) => (
              <div
                key={p.id}
                role="button"
                tabIndex={0}
                title={`Open ${p.file.name}`}
                onClick={() => setActiveAttachment({
                  attachment: pendingFileAttachment(p),
                  chatId: activeChatId ?? undefined,
                })}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    event.currentTarget.click();
                  }
                }}
                className={cn("group relative flex shrink-0 items-center gap-2 rounded-xl border border-border/40 bg-background/50 p-1 hover:bg-background/80", composerFullscreen ? "w-full" : "w-44")}
              >
                {p.file.type.startsWith("image/") && p.previewUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={p.previewUrl}
                    alt={p.file.name}
                    className="size-9 shrink-0 rounded-lg object-cover"
                  />
                ) : (
                  <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-secondary/80">
                    <AttachmentIcon mimeType={p.file.type} className="size-4 text-muted-foreground" />
                  </div>
                )}
                <div className="min-w-0 flex-1"><span className="block truncate text-xs text-foreground/90">{p.file.name}</span><UploadProgress taskId={p.uploadTaskId} /></div>
                <button
                  type="button"
                  aria-label={`Remove ${p.file.name}`}
                  className="flex size-6 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-secondary hover:text-foreground"
                  onClick={(event) => {
                    event.stopPropagation();
                    removePendingFile(p.id);
                  }}
                >
                  <X className="size-3.5" />
                </button>
              </div>
            ))}
          </div>
        ) : null}
    </>
  );
}

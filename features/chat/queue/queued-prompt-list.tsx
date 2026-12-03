"use client";

import { pendingFileAttachment } from "@/features/chat/composer/attachment-surfaces";
import { QueuedAttachmentPreview } from "@/features/chat/transcript/chat-attachment-previews";
import { cn } from "@/shared/ui/utils";
import { GripVertical, Pencil, X } from "lucide-react";
import { QueuedPromptPreview } from "@/features/chat/queue/queued-prompt-preview";
import { Button } from "@/shared/ui/button";
import type { MsgAttachment, QueuedMessage } from "@/shared/contracts/chat-client";
export function QueuedPromptList({ queuedMessages, activeChatId, draggedQueueId, setDragOverQueueId, dropQueuedMessage, setDraggedQueueId, dragOverQueueId, moveQueuedMessage, setActiveAttachment, pendingQuestion, answeringQuestion, sendQueuedMessage, editQueuedMessage, removeMessageFromQueue }: {
  queuedMessages: readonly QueuedMessage[];
  activeChatId: string | null;
  draggedQueueId: string | null;
  setDragOverQueueId: (id: string | null) => void;
  dropQueuedMessage: (id: string) => void;
  setDraggedQueueId: (id: string | null) => void;
  dragOverQueueId: string | null;
  moveQueuedMessage: (id: string, direction: -1 | 1) => void;
  setActiveAttachment: (value: { attachment: MsgAttachment; chatId?: string }) => void;
  pendingQuestion: boolean;
  answeringQuestion: boolean;
  sendQueuedMessage: (message: QueuedMessage) => void;
  editQueuedMessage: (message: QueuedMessage) => void;
  removeMessageFromQueue: (message: QueuedMessage) => void;
}) {



  const queuedList = queuedMessages.length > 0 ? (
    <div className="space-y-1.5 px-1">
      {queuedMessages.map((message, index) => {
        const attachments = [
          ...message.files.map((pending) => pendingFileAttachment(pending)),
          ...(message.storedAttachments ?? []),
        ];
        return (
          <QueuedAttachmentPreview key={message.id} attachments={attachments} chatId={activeChatId} suspended={Boolean(draggedQueueId)}>
            {({ expanded, trigger }) => <div
              tabIndex={0}
              aria-label={`Queued message ${index + 1}`}
              onDragOver={(event) => {
                event.preventDefault();
                if (draggedQueueId !== message.id) setDragOverQueueId(message.id);
              }}
              onDrop={(event) => {
                event.preventDefault();
                dropQueuedMessage(message.id);
                setDraggedQueueId(null);
                setDragOverQueueId(null);
              }}
              className={cn(
                "group/queue flex items-start gap-2 rounded-lg border bg-muted/20 px-2.5 py-2 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                dragOverQueueId === message.id ? "border-primary/70 bg-primary/10" : "border-border/40",
                draggedQueueId === message.id && "opacity-50",
              )}
            >
              <span
                draggable
                role="button"
                tabIndex={0}
                aria-label={`Reorder queued message ${index + 1}`}
                title="Drag to reorder"
                onDragStart={(event) => {
                  event.dataTransfer.effectAllowed = "move";
                  event.dataTransfer.setData("text/plain", message.id);
                  setDraggedQueueId(message.id);
                }}
                onDragEnd={() => {
                  setDraggedQueueId(null);
                  setDragOverQueueId(null);
                }}
                onKeyDown={(event) => {
                  if (event.key === "ArrowUp" || event.key === "ArrowDown") {
                    event.preventDefault();
                    moveQueuedMessage(message.id, event.key === "ArrowUp" ? -1 : 1);
                  }
                }}
                className="flex size-6 shrink-0 cursor-grab items-center justify-center rounded text-muted-foreground/70 hover:bg-muted hover:text-foreground active:cursor-grabbing"
              >
                <GripVertical className="size-3.5" aria-hidden="true" />
              </span>
              <div className="min-w-0 flex-1 pt-1.5">
                {trigger(<QueuedPromptPreview
                  expanded={expanded}
                  text={`${index + 1}. ${message.text || `Attached ${Math.max(message.files.length, message.uploadIds?.length ?? 0) + (message.storedAttachments?.length ?? 0)} file(s)`}`}
                />)}
                {message.referenceText || message.references?.length || attachments.length ? (
                  <div className="mt-1 flex min-w-0 flex-wrap items-center gap-1 text-[10px] text-muted-foreground/80">
                    {message.referenceText ? (
                      <span className="max-w-full truncate rounded border border-primary/20 bg-primary/[0.06] px-1.5 py-0.5">
                        Referenced: {message.referenceText}
                      </span>
                    ) : null}
                    {message.references?.map((reference) => (
                      <span
                        key={`${reference.kind}-${reference.id}`}
                        className="max-w-full truncate rounded border border-border/50 bg-muted/30 px-1.5 py-0.5"
                      >
                        @{reference.label}
                      </span>
                    ))}
                    {attachments.map((attachment) => (
                      <button
                        key={attachment.id}
                        type="button"
                        aria-label={`Preview ${attachment.name}`}
                        title={attachment.name}
                        className="max-w-full truncate rounded border border-border/50 bg-muted/30 px-1.5 py-0.5 text-left hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                        onClick={() => setActiveAttachment({ attachment, chatId: activeChatId ?? undefined })}
                      >
                        {attachment.name}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
              <Button type="button" size="xs" variant="ghost" className="h-7 shrink-0 px-2 text-xs" disabled={Boolean(pendingQuestion) || answeringQuestion} title={pendingQuestion ? "Answer the agent's question first" : undefined} onClick={() => sendQueuedMessage(message)}>
                Send now
              </Button>
              <Button type="button" size="icon-xs" variant="ghost" className="size-7 shrink-0 max-md:min-h-11 max-md:min-w-11" aria-label="Edit queued message" title="Edit queued message" onClick={() => editQueuedMessage(message)}>
                <Pencil className="size-3.5" />
              </Button>
              <Button type="button" size="icon-xs" variant="ghost" className="size-7 shrink-0 max-md:min-h-11 max-md:min-w-11" aria-label="Remove queued message" onClick={() => { void removeMessageFromQueue(message); }}>
                <X className="size-3.5" />
              </Button>
            </div>}
          </QueuedAttachmentPreview>
        );
      })}
    </div>
  ) : null;
  return queuedList;
}

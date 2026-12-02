"use client";

import { Reply } from "lucide-react";
import type { RefObject } from "react";
import type { Msg } from "@/shared/contracts/chat-client";
import { cn } from "@/shared/ui/utils";
import { Button } from "@/shared/ui/button";
import { Textarea } from "@/shared/ui/textarea";
import { ReferenceLink } from "@/shared/references/reference-link-view";
import { ProjectMessageAuthor, type useProjectMessageMembers } from "@/features/projects/project-message-author";
import { ChatAttachmentPreviews } from "./chat-attachment-previews";
import { QuestionAnswerText } from "./question-answer-text";

type MessageEditor = {
  ref: RefObject<HTMLTextAreaElement | null>;
  value: string;
  disabled: boolean;
  saving: boolean;
  onChange: (value: string) => void;
  onCancel: () => void;
  onSubmit: () => void;
};

type Props = {
  message: Msg;
  activeChatId: string | null;
  messageProjectMembers: ReturnType<typeof useProjectMessageMembers>;
  editor?: MessageEditor;
  expanded: boolean;
  fullyExpanded: boolean;
  onExpand: () => void;
  jumpToChatQuote: (anchor: HTMLButtonElement, quote: string) => void;
};

export function UserMessageBody({
  message: m, activeChatId, messageProjectMembers, editor,
  expanded, fullyExpanded, onExpand, jumpToChatQuote,
}: Props) {
  return (
    <div className="flex flex-col items-end gap-1">
      {m.references?.length ? (
        <div className="flex max-w-[85%] flex-wrap justify-end gap-1">
          {m.references.map((reference) => {
            return (
              <ReferenceLink reference={reference}
                key={`${reference.kind}-${reference.id}`}
                className="inline-flex max-w-48 items-center gap-1 rounded-full border border-primary/20 bg-primary/[0.06] px-2 py-0.5 text-[11px] text-primary/80"
              >
                <span className="truncate">
                  {reference.source === "pinned" ? "Pinned · " : ""}@{reference.label}
                </span>
              </ReferenceLink>
            );
          })}
        </div>
      ) : null}
      {m.referenceText ? (
        <button type="button" title="Jump to quoted text"
          className="group flex max-w-[85%] items-start gap-2 rounded-xl border border-primary/20 bg-primary/[0.06] px-3 py-2 text-xs text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
          onClick={(event) => jumpToChatQuote(event.currentTarget, m.referenceText!)}>
          <Reply className="mt-0.5 size-3.5 shrink-0 text-primary" aria-hidden="true" />
          <span className="line-clamp-3 whitespace-pre-wrap break-words text-left underline decoration-transparent underline-offset-2 transition-[text-decoration-color] group-hover:decoration-current group-focus-visible:decoration-current">{m.referenceText}</span>
        </button>
      ) : null}
      {editor ? (
        <div className="w-full min-w-0 max-w-[92%] space-y-2 rounded-xl border border-border/60 bg-secondary/45 p-3 sm:max-w-[85%]">
          <ChatAttachmentPreviews attachments={m.attachments} chatId={activeChatId} />
          <Textarea
            value={editor.value}
            onChange={(event) => editor.onChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                void editor.onSubmit();
              }
            }}
            aria-label="Edit message"
            ref={editor.ref}
            disabled={editor.disabled}
            className="min-h-20 resize-y border-0 bg-transparent p-1 text-[15px] shadow-none focus-visible:ring-0"
          />
          <p className="px-1 text-xs text-muted-foreground">
            Enter to save and resend · Shift+Enter for a new line
          </p>
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={editor.disabled}
              onClick={editor.onCancel}
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={editor.disabled || !editor.value.trim()}
              onClick={() => void editor.onSubmit()}
            >
              {editor.saving ? "Saving…" : "Save & resend"}
            </Button>
          </div>
        </div>
      ) : (
      <div className="min-w-0 max-w-[92%] space-y-2 rounded-lg bg-secondary/70 px-3.5 py-2.5 text-[15px] leading-[1.55] [overflow-wrap:anywhere] sm:max-w-[85%] sm:px-4">
        <ProjectMessageAuthor members={messageProjectMembers} authorId={m.authorId} authorName={m.authorName} />
        <ChatAttachmentPreviews attachments={m.attachments} chatId={activeChatId} />
        {m.content ? (
          (() => {
            const userMessageLineCount = m.content.split(/\r?\n/).length;
            const longUserMessage = userMessageLineCount > 12 || m.content.length > 1_500;
            return (
              <div className={cn("relative", longUserMessage && !fullyExpanded && "group")}>
                <div
                  className={cn(
                    "overflow-hidden transition-[max-height] duration-300 ease-out",
                    longUserMessage && !fullyExpanded && (expanded ? "max-h-[28rem]" : "max-h-56"),
                    longUserMessage && !fullyExpanded && "user-message-collapse-mask",
                  )}
                >
                  <div className="whitespace-pre-wrap">
                    <QuestionAnswerText content={m.content} references={m.references} reference={m.questionAnswer || (m.id.startsWith("question-answer-") ? { questionId: m.id.slice("question-answer-".length) } : undefined)} />
                  </div>
                </div>
                {longUserMessage && !fullyExpanded ? (
                  <div className="pointer-events-none absolute inset-x-0 bottom-1 flex justify-center">
                    <Button
                      type="button"
                      size="xs"
                      variant="secondary"
                      className="pointer-events-auto border border-border/50 bg-background/90 px-2.5 text-[11px] opacity-0 shadow-sm transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
                      onClick={onExpand}
                    >
                      {expanded ? "Show full message" : "Expand"}
                    </Button>
                  </div>
                ) : null}
              </div>
            );
          })()
        ) : null}
      </div>
      )}
    </div>
  );
}

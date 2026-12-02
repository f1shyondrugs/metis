"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import type { Msg } from "@/shared/contracts/chat-client";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/shared/ui/dialog";

export function useChatForkDialog({ activeChatId, activeChatIdRef, canForkCurrentChat, loadChats, loadChat }: {
  activeChatId: string | null;
  activeChatIdRef: React.RefObject<string | null>;
  canForkCurrentChat: boolean;
  loadChats: () => Promise<void>;
  loadChat: (id: string) => Promise<boolean>;
}) {
  const forkInFlight = useRef(false);
  const forkTriggerRef = useRef<HTMLButtonElement | null>(null);
  const [forkTarget, setForkTarget] = useState<{ chatId: string; messageId: string } | null>(null);
  const [forking, setForking] = useState(false);
  const [forkError, setForkError] = useState("");
  const [forkAttachmentLimit, setForkAttachmentLimit] = useState(false);

  useEffect(() => {
    setForkTarget(current => current?.chatId === activeChatId ? current : null);
  }, [activeChatId]);

  function requestFork(message: Msg, trigger: HTMLButtonElement) {
    if (!activeChatId || !canForkCurrentChat || forkInFlight.current) return;
    forkTriggerRef.current = trigger;
    setForkError("");
    setForkAttachmentLimit(false);
    setForkTarget({ chatId: activeChatId, messageId: message.transcriptSourceId || message.id });
  }

  async function confirmFork(includeAttachments: boolean) {
    const target = forkTarget;
    if (!target || target.chatId !== activeChatIdRef.current || !canForkCurrentChat || forkInFlight.current) return;
    forkInFlight.current = true;
    setForking(true);
    setForkError("");
    let forkId: string;
    try {
      const response = await fetch(`/api/chats/${encodeURIComponent(target.chatId)}/fork`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messageId: target.messageId, includeAttachments }),
      });
      const result = await response.json().catch(() => null) as { chatId?: unknown; error?: unknown; code?: unknown } | null;
      if (!response.ok) {
        if (response.status === 413 && result?.code === "FORK_ATTACHMENT_LIMIT") setForkAttachmentLimit(true);
        setForkError(response.status < 500 && typeof result?.error === "string" && result.error
          ? result.error : `Could not fork the conversation (HTTP ${response.status}).`);
        return;
      }
      if (typeof result?.chatId !== "string" || !result.chatId) {
        setForkError("Could not confirm the fork. Check the chat list before trying again.");
        return;
      }
      forkId = result.chatId;
    } catch {
      setForkError("Could not confirm the fork. Check the chat list before trying again.");
      return;
    } finally {
      forkInFlight.current = false;
      setForking(false);
    }
    setForkTarget(null);
    toast.success("Chat fork created");
    try {
      await loadChats();
      if (activeChatIdRef.current === target.chatId) await loadChat(forkId);
    } catch {
      // The server already created the fork. Do not retry the POST from this dialog.
      toast.info("The fork was saved. You can reopen it from the chat list.");
    }
  }
  return {
    requestFork, activeChatId, canForkCurrentChat, forkTarget, forkInFlight, forkTriggerRef,
    forking, forkError, forkAttachmentLimit, setForkTarget, confirmFork,
  };
}

export function ChatForkDialog({ fork }: { fork: ReturnType<typeof useChatForkDialog> }) {
  const {
    activeChatId, canForkCurrentChat, forkTarget, forkInFlight, forkTriggerRef,
    forking, forkError, forkAttachmentLimit, setForkTarget, confirmFork,
  } = fork;
  return (
      <Dialog
        open={Boolean(forkTarget && forkTarget.chatId === activeChatId)}
        onOpenChange={(open) => {
          if (!open && !forkInFlight.current) setForkTarget(null);
        }}
      >
        <DialogContent className="sm:max-w-sm" closeButtonDisabled={forking}
          onCloseAutoFocus={(event) => {
            const trigger = forkTriggerRef.current;
            forkTriggerRef.current = null;
            if (trigger?.isConnected) {
              event.preventDefault();
              trigger.focus();
            }
          }}>
          <DialogHeader>
            <DialogTitle>Fork this conversation?</DialogTitle>
            <DialogDescription>
              {forkAttachmentLimit
                ? "You can copy the messages without attachments, or cancel and choose an earlier message. The original conversation stays unchanged."
                : "A new chat will include this message and everything before it. The original conversation stays unchanged."}
            </DialogDescription>
          </DialogHeader>
          {forkError ? <p role="alert" className="text-sm text-destructive">{forkError}</p> : null}
          <DialogFooter>
            <Button type="button" variant="ghost" disabled={forking} onClick={() => setForkTarget(null)}>Cancel</Button>
            <Button type="button" disabled={forking || !canForkCurrentChat} onClick={() => void confirmFork(!forkAttachmentLimit)}>
              {forking ? "Forking…" : forkAttachmentLimit ? "Fork without attachments" : "Fork chat"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
  );
}

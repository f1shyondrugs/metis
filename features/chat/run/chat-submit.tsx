"use client";
import { notifyClientError } from "@/features/app-shell/client-error-notifications";
import { FormEvent, KeyboardEvent } from "react";
import { completedPendingUpload } from "@/features/chat/composer/attachment-surfaces";
import { getUploadStatus } from "@/shared/attachments/background-uploads";
import { toast } from "sonner";
import { composerPlainText } from "@/features/chat/composer/rich-composer-input";
import { btwCommandArgument, goalCommandAction, matchSlashCommand, slashTrigger, type BtwSubmission } from "@/features/chat/composer/slash-commands";
import { transcriptEndCursor } from "@/features/chat/transcript/question-transcript";
import { orderInlineBtw } from "@/features/chat/transcript/inline-btw-order";
import type { Msg } from "@/shared/contracts/chat-client";
import { createClientId } from "@/shared/contracts/client-id";
import { composerLiveText, decideComposerSend, hasUnfinishedComposerUploads, isDuplicateComposerSend, shouldIgnoreComposerEnter } from "@/features/chat/composer/composer-send";
import { voiceDictionaryCorrection } from "@/features/chat/composer/voice-dictionary-correction";
import { reportClientError, reportUxEvent } from "@/features/app-shell/client-telemetry";
import type { ReferenceItem, PendingFile, MsgAttachment } from "@/shared/contracts/chat-client";


type createChatSubmitBindings = {
  messages: Msg[];
  setPendingFiles: (update: (files: PendingFile[]) => PendingFile[]) => void;
  chainSelectionBusyRef: React.RefObject<boolean>;
  reverting: boolean;
  loadingChatId: string | null;
  activeChatIdRef: React.RefObject<string | null>;
  activeChatId: string | null;
  sendInFlightKeysRef: React.RefObject<Set<string>>;
  pendingFilesRef: React.RefObject<import("@/shared/contracts/chat-client").PendingFile[]>;
  textareaRef: React.RefObject<HTMLTextAreaElement | null>;
  input: string;
  setSlashMenu: React.Dispatch<React.SetStateAction<{ trigger: import("@/features/chat/composer/slash-commands").SlashTrigger | null; path: string[]; query: string; } | null>>;
  incognito: boolean;
  restoredAttachments: import("@/features/chat/transcript/chat-attachment-previews").ChatAttachment[];
  references: import("@/shared/contracts/chat-client").ReferenceItem[];
  referenceText: string;
  sideQuestionRequest: React.RefObject<BtwSubmission | null>;
  setInputGuarded: (value: string, reason?: "submitted" | "queued" | undefined) => void;
  setComposerSyncNonce: React.Dispatch<React.SetStateAction<number>>;
  setMessages: React.Dispatch<React.SetStateAction<Msg[]>>;
  slashMenu: { trigger: import("@/features/chat/composer/slash-commands").SlashTrigger | null; path: string[]; query: string; } | null;
  selectSlashCommand: (item: import("@/features/chat/composer/composer-command-picker").ComposerCommand | undefined) => void;
  slashRows: import("@/features/chat/composer/composer-command-picker").ComposerCommand[];
  selectedSlashIndex: number;
  openSlashMenu: (trigger: import("@/features/chat/composer/slash-commands").SlashTrigger | null, path?: ("workspace" | "chat" | "mode" | "model" | "model-options" | "access")[]) => void;
  saveComposerGoal: (value: string, expectedChatId: string | null, candidates: readonly import("@/shared/contracts/chat-client").ReferenceItem[]) => Promise<string | null>;
  chatGoalReferences: import("@/shared/contracts/chat-client").ReferenceItem[];
  setReferenceMenu: (value: null) => void;
  setComposerFullscreen: React.Dispatch<React.SetStateAction<boolean>>;
  setReferences: (next: import("@/shared/contracts/chat-client").ReferenceItem[] | ((current: import("@/shared/contracts/chat-client").ReferenceItem[]) => import("@/shared/contracts/chat-client").ReferenceItem[])) => void;
  lastSendFingerprintRef: React.RefObject<{ text: string; at: number; }>;
  runtimeRef: React.RefObject<Map<string, import("@/shared/contracts/chat-client").ChatRuntime>>;
  busy: boolean;
  busyRef: React.RefObject<boolean>;
  pendingQuestion: import("@/features/chat/transcript/question-contract").PendingChatQuestion | null;
  pendingQuestionIdRef: React.RefObject<string | null>;
  authenticatedOwner: string | undefined;
  voiceInsertionRef: React.RefObject<import("@/features/chat/composer/voice-dictionary-correction").ComposerVoiceInsertion | null>;
  queueCurrentMessage: (text: string, files: import("@/shared/contracts/chat-client").PendingFile[], correction?: { ownerId: string; word: string; } | undefined) => void;
  setBusySynced: (value: boolean) => void;
  setSendLockTick: React.Dispatch<React.SetStateAction<number>>;
  sendInner: (e?: React.FormEvent<Element> | React.KeyboardEvent<Element> | undefined, textOverride?: string | undefined, attachmentsOverride?: import("@/shared/contracts/chat-client").PendingFile[] | undefined, force?: boolean, referenceTextOverride?: string | undefined, referencesOverride?: import("@/shared/contracts/chat-client").ReferenceItem[] | undefined, messageIdOverride?: string | undefined, onAccepted?: (() => void) | undefined, storedAttachmentsOverride?: import("@/features/chat/transcript/chat-attachment-previews").ChatAttachment[] | undefined, asComposerSubmission?: boolean, sendQueuedNow?: boolean, queuedUploadIdsOverride?: string[] | undefined) => Promise<void>;
  offerVoiceDictionaryCorrection: (word: string, ownerId: string, chatId?: string | undefined) => void;
};
export function createChatSubmit({
  messages, setPendingFiles,
  chainSelectionBusyRef, reverting, loadingChatId, activeChatIdRef, activeChatId, sendInFlightKeysRef,
  pendingFilesRef, textareaRef, input, setSlashMenu, incognito, restoredAttachments, references,
  referenceText, sideQuestionRequest, setInputGuarded, setComposerSyncNonce, setMessages,
  slashMenu, selectSlashCommand, slashRows, selectedSlashIndex, openSlashMenu, saveComposerGoal,
  chatGoalReferences, setReferenceMenu, setComposerFullscreen, setReferences, lastSendFingerprintRef,
  runtimeRef, busy, busyRef, pendingQuestion, pendingQuestionIdRef, authenticatedOwner,
  voiceInsertionRef, queueCurrentMessage, setBusySynced, setSendLockTick, sendInner,
  offerVoiceDictionaryCorrection,
}: createChatSubmitBindings) {

  async function send(
    e?: FormEvent | KeyboardEvent,
    textOverride?: string,
    attachmentsOverride?: PendingFile[],
    force = false,
    referenceTextOverride?: string,
    referencesOverride?: ReferenceItem[],
    messageIdOverride?: string,
    onAccepted?: () => void,
    storedAttachmentsOverride?: MsgAttachment[],
    sendQueuedNow = false,
    queuedUploadIdsOverride?: string[],
  ) {
    if (chainSelectionBusyRef.current) { e?.preventDefault(); return; }
    if (reverting || loadingChatId || activeChatIdRef.current !== activeChatId) return;
    if (
      e &&
      "key" in e &&
      shouldIgnoreComposerEnter({
        key: e.key,
        shiftKey: e.shiftKey,
        repeat: e.repeat,
        isComposing: e.nativeEvent.isComposing,
        keyCode: e.nativeEvent.keyCode,
      })
    ) {
      return;
    }
    e?.preventDefault();
    const isOverride = textOverride !== undefined;
    if (!isOverride && sendInFlightKeysRef.current.has("queue-edit:" + (activeChatIdRef.current || "__draft__"))) {
      toast.info("Wait for the queued message to finish moving before sending.");
      return;
    }
    // Read the live task map: Enter/form submission can beat the next React render.
    if (hasUnfinishedComposerUploads(attachmentsOverride ?? pendingFilesRef.current, getUploadStatus)) return;
    const live = textOverride ?? composerLiveText(textareaRef.current ? composerPlainText(textareaRef.current, "Message Metis…") : "", input);
    let text = live.trim();
    const slashCommand = !isOverride ? matchSlashCommand(text) : null;
    if (slashCommand?.id === "btw") {
      setSlashMenu(null);
      const input = btwCommandArgument(slashCommand.argument);
      if (!input.text && !pendingFilesRef.current.length) {
        toast.info("Use /btw followed by a question or update.");
        return;
      }
      if (!activeChatId || incognito || restoredAttachments.length ||
          references.length || referenceText.trim()) {
        toast.error("Use /btw in an active private chat with newly uploaded files and no references.");
        return;
      }
      const previous = sideQuestionRequest.current;
      if (previous?.pending) return;
      const selected = pendingFilesRef.current;
      const uploadIds: string[] = [];
      for (const file of selected) {
        const upload = completedPendingUpload(file);
        if (!upload) { toast.error("Wait for the attachment to finish uploading."); return; }
        uploadIds.push(upload.id);
      }
      const argument = JSON.stringify([slashCommand.argument, uploadIds]);
      const sameSubmission = previous?.chatId === activeChatId && previous.argument === argument;
      const runningReply = runtimeRef.current.get(activeChatId)?.assistantMessageId;
      const source = runningReply ? messages.find(m => m.role === "assistant" && m.id === runningReply)
        : [...messages].reverse().find(m => m.role === "assistant" && m.streaming);
      const submission: BtwSubmission = {
        chatId: activeChatId, argument,
        requestId: sameSubmission ? previous.requestId : createClientId(),
        jobId: sameSubmission ? previous.jobId : undefined,
        anchor: sameSubmission ? previous.anchor : source ? {assistantMessageId:source.id, cursor:transcriptEndCursor(source)} : undefined,
        pending: true,
      };
      sideQuestionRequest.current = submission;
      try {
        if (!submission.jobId) {
          const active = await fetch(`/api/runs?chatId=${encodeURIComponent(activeChatId)}&status=1`, { cache: "no-store" });
          const { job } = await active.json().catch(() => ({})) as { job?: { id?: string } };
          if (!active.ok || !job?.id || activeChatIdRef.current !== activeChatId) {
            throw new Error("No active run was found for this message.");
          }
          submission.jobId = job.id;
        }
        const response = await fetch(`/api/chats/${encodeURIComponent(activeChatId)}/side-question`, {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ requestId: submission.requestId, jobId: submission.jobId, question: input.text, uploadIds, anchor: submission.anchor }),
        });
        const result = await response.json().catch(() => ({})) as { chatId?: string; jobId?: string; message?: Msg; status?: string; error?: string };
        if (!response.ok || result.status !== "accepted" || result.chatId !== activeChatId ||
            result.jobId !== submission.jobId || result.message?.role !== "user" || !result.message.id) {
          throw new Error(result.error || "Could not send /btw to this run.");
        }
        const message = result.message;
        sideQuestionRequest.current = null;
        setMessages(current => {
          if (activeChatIdRef.current !== activeChatId || current.some(m => m.id === message.id)) return current;
          return orderInlineBtw([...current, message]);
        });
        if (activeChatIdRef.current === activeChatId && selected.length) {
          const sent = new Set(selected.map(file => file.id));
          for (const file of selected) if (file.previewUrl) URL.revokeObjectURL(file.previewUrl);
          setPendingFiles(current => current.filter(file => !sent.has(file.id)));
        }
        if (activeChatIdRef.current === activeChatId &&
            textareaRef.current && composerPlainText(textareaRef.current, "Message Metis…").trim() === text) {
          setInputGuarded("", "submitted");
          setComposerSyncNonce(value => value + 1);
        }
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Could not send /btw to this run.");
      } finally {
        submission.pending = false;
      }
      return;
    }
    if (slashCommand?.id === "compact") {
      setSlashMenu(null);
      if (!activeChatId || incognito) {
        toast.info("Use /compact in an existing chat.");
        return;
      }
      const chatId = activeChatId;
      try {
        const response = await fetch(`/api/chats/${encodeURIComponent(chatId)}/compact`, {
          method: "POST", headers: { "Content-Type": "application/json" }, body: "{}",
        });
        const result = await response.json().catch(() => ({})) as { status?: string; error?: string };
        if (!response.ok || (result.status !== "compacted" && result.status !== "after_run")) {
          throw new Error(result.error || "Could not compact this chat.");
        }
        toast.success(result.status === "after_run"
          ? "Context will be compacted before the next turn."
          : "Context compacted. The next message continues from a compact summary.");
        if (activeChatIdRef.current === chatId && textareaRef.current &&
            composerPlainText(textareaRef.current, "Message Metis…").trim() === text) {
          setInputGuarded("", "submitted");
          setComposerSyncNonce(value => value + 1);
        }
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Could not compact this chat.");
      }
      return;
    }
    // An explicitly typed standalone /goal with text keeps the existing
    // set-and-send shortcut. The menu action, including inline use, never sends.
    const explicitGoal = slashCommand?.id === "goal" && slashCommand.argument ? slashCommand : null;
    if (!isOverride && slashMenu?.trigger && !explicitGoal) {
      selectSlashCommand(slashRows[selectedSlashIndex]);
      return;
    }
    if (!isOverride && !explicitGoal) {
      const trigger = slashTrigger(live, live.length) ??
        (slashCommand?.id === "goal" ? slashTrigger(live, live.trimEnd().length) : null);
      if (trigger && !live.slice(0, trigger.start ?? 0).trim()) { openSlashMenu(trigger); return; }
      if (/^\/[a-z-]+(?:\s|$)/i.test(text)) { toast.error("Unknown slash command"); return; }
    }
    let goalMessage: string | null = null;
    if (explicitGoal) {
      const action = goalCommandAction(explicitGoal.argument);
      const goal = action.kind === "set" ? action.goal : "";
      try {
        const goalChatId = await saveComposerGoal(goal, activeChatIdRef.current, [...chatGoalReferences, ...references]);
        if (activeChatIdRef.current !== goalChatId) return;
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Could not save the chat goal.");
        return;
      }
      setReferenceMenu(null);
      setSlashMenu(null);
      if (!goal) {
        setComposerFullscreen(false);
        setInputGuarded("", "submitted");
        setReferences([]);
        setComposerSyncNonce((current) => current + 1);
        toast.success("Chat goal cleared");
        return;
      }
      goalMessage = goal;
      text = goal;
    }
    const filesToSend = attachmentsOverride ?? pendingFilesRef.current;
    const referencesToSend = incognito ? [] : (referencesOverride ?? references);
    const storedAttachmentsToSend = storedAttachmentsOverride ?? restoredAttachments;
    const hasComposerContent =
      Boolean(text) ||
      filesToSend.length > 0 ||
      Boolean(queuedUploadIdsOverride?.length) ||
      storedAttachmentsToSend.length > 0 ||
      referencesToSend.length > 0 ||
      !incognito && Boolean((referenceTextOverride ?? referenceText).trim());
    const duplicate = isDuplicateComposerSend(text, lastSendFingerprintRef.current);
    const sendLockKey = activeChatIdRef.current || "__draft__";
    const sendInFlightForChat = sendInFlightKeysRef.current.has(sendLockKey);
    const activeRuntime = activeChatIdRef.current
      ? runtimeRef.current.get(activeChatIdRef.current)
      : undefined;
    const action = decideComposerSend({
      force,
      isOverride,
      hasContent: hasComposerContent,
      sendInFlight: sendInFlightForChat,
      busy: busy || busyRef.current,
      waitingForQuestion: Boolean(pendingQuestion || pendingQuestionIdRef.current),
      duplicate,
      hasActiveRuntime: Boolean(activeRuntime),
    });
    if (action === "ignore") return;
    if (action === "queue") {
      reportUxEvent("send_rejected", {
        reason: duplicate ? "duplicate_fingerprint" : decideReasonForAction(action, { sendInFlight: sendInFlightForChat, busy, pendingQuestion, hasComposerContent }),
      });
    }
    if (text) lastSendFingerprintRef.current = { text, at: Date.now() };
    const correctionOwner = authenticatedOwner;
    const correction = !isOverride && !explicitGoal ? voiceDictionaryCorrection({
      insertion: voiceInsertionRef.current, text, ownerId: correctionOwner, chatId: activeChatIdRef.current, incognito,
    }) : null;
    if (action === "queue") {
      queueCurrentMessage(text, filesToSend, correction && correctionOwner ? { ownerId: correctionOwner, word: correction } : undefined);
      return;
    }
    setBusySynced(true);
    sendInFlightKeysRef.current.add(sendLockKey);
    const sendStartedAt = Date.now();
    let submitLockReleased = false;
    const releaseSubmitLock = () => {
      if (submitLockReleased) return;
      submitLockReleased = true;
      sendInFlightKeysRef.current.delete(sendLockKey);
      setSendLockTick((value) => value + 1);
    };
    let sendSucceeded = false;
    try {
      await sendInner(
        e,
        goalMessage ?? textOverride,
        attachmentsOverride,
        force,
        referenceTextOverride,
        referencesOverride,
        messageIdOverride,
        () => {
          // The POST has been accepted. Keep the run itself scoped through
          // runtimeRef/busy, but do not hold a global composer lock for the
          // entire SSE stream: that incorrectly queues messages in other chats.
          releaseSubmitLock();
          if (correction && correctionOwner) offerVoiceDictionaryCorrection(correction, correctionOwner);
          onAccepted?.();
        },
        storedAttachmentsOverride,
        Boolean(goalMessage),
        sendQueuedNow,
        queuedUploadIdsOverride,
      );
      sendSucceeded = true;
    } catch (error) {
      if (!(error instanceof Error && error.name === "AbortError")) {
        notifyClientError(error, { title: "Message could not be sent" });
        reportClientError(error instanceof Error ? error.message : "Message could not be sent", {
          stack: error instanceof Error ? error.stack : undefined,
        });
      }
    } finally {
      releaseSubmitLock();
      if (!sendSucceeded && !runtimeRef.current.has(activeChatIdRef.current || "")) setBusySynced(false);
      reportUxEvent("send_stream_completed", {
        durationMs: Date.now() - sendStartedAt,
        ok: sendSucceeded,
      });
    }
  }

  function decideReasonForAction(
    action: string,
    ctx: {
      sendInFlight: boolean;
      busy: boolean;
      pendingQuestion: unknown;
      hasComposerContent: boolean;
    },
  ): string {
    if (ctx.sendInFlight) return "lock_held";
    if (ctx.pendingQuestion) return "pending_question";
    if (ctx.busy) return "busy";
    if (!ctx.hasComposerContent) return "empty";
    return action;
  }
  return { send, decideReasonForAction };
}

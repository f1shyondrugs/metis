"use client";
import {
  appendRunBoundary, appendRunText, applyRunCompaction, applyRunThinking, applyRunTool,
  applyRunWorkspace, bindRunAssistantMessageId, clearRunText, finishRunMessage, readRunToolUpdate, updateAssistantMessage,
} from "@/features/chat/run/run-transcript";
import { createClientId } from "@/shared/contracts/client-id";
import { notifyClientError } from "@/features/app-shell/client-error-notifications";
import { normalizeStoredQuestions, initialQuestionAnswers, type PendingChatQuestion as PendingQuestion } from "@/features/chat/transcript/question-contract";
import { FormEvent, KeyboardEvent, startTransition } from "react";
import { startUpload, waitForUpload } from "@/shared/attachments/background-uploads";
import { toast } from "sonner";
import { composerPlainText } from "@/features/chat/composer/rich-composer-input";
import { parseRunControlEvent } from "@/features/chat/run/run-control-event";
import type { ProviderRetryPart } from "@/server/providers/provider-retry";
import { composerLiveText } from "@/features/chat/composer/composer-send";
import { getMetisDeviceId } from "@/features/devices/metis-device";
import { readRunStream } from "@/features/chat/run/run-stream-client";
import { createStreamTextBatcher } from "@/features/chat/run/stream-ui-batch";
import { reportClientError, reportUxEvent } from "@/features/app-shell/client-telemetry";
import type { Msg, ReferenceItem, WorkspaceItem, PendingFile, MsgAttachment } from "@/shared/contracts/chat-client";
import { completedPendingUpload, pendingFileAttachment } from "@/features/chat/composer/attachment-surfaces";
import { normalizeSuggestions } from "@/features/chat/transcript/message-projection";
import { isMobileChatViewport, mergeWorkspaceItems } from "@/features/workspace/workspace-session";

type createChatRunLifecycleBindings = {
  textareaRef: React.RefObject<HTMLTextAreaElement | null>;
  input: string;
  pendingFilesRef: React.RefObject<import("@/shared/contracts/chat-client").PendingFile[]>;
  activeAttachmentDraftKey: () => string;
  incognito: boolean;
  references: import("@/shared/contracts/chat-client").ReferenceItem[];
  restoredAttachments: import("@/features/chat/transcript/chat-attachment-previews").ChatAttachment[];
  referenceText: string;
  pendingQuestion: import("@/features/chat/transcript/question-contract").PendingChatQuestion | null;
  queueCurrentMessage: (text: string, files: import("@/shared/contracts/chat-client").PendingFile[], correction?: { ownerId: string; word: string; } | undefined) => void;
  setBusySynced: (value: boolean) => void;
  modelId: string;
  ensureChatId: () => Promise<string | null>;
  clearPendingFiles: (key?: string, sentFiles?: import("@/shared/contracts/chat-client").PendingFile[] | undefined) => void;
  pendingByChatRef: React.RefObject<Map<string, import("@/shared/contracts/chat-client").PendingFile[]>>;
  activeChatIdRef: React.RefObject<string | null>;
  setComposerFullscreen: React.Dispatch<React.SetStateAction<boolean>>;
  setInputGuarded: (value: string, reason?: "submitted" | "queued" | undefined) => void;
  draftInputRef: React.RefObject<string>;
  setComposerSyncNonce: React.Dispatch<React.SetStateAction<number>>;
  setReferenceText: React.Dispatch<React.SetStateAction<string>>;
  setReferences: (next: import("@/shared/contracts/chat-client").ReferenceItem[] | ((current: import("@/shared/contracts/chat-client").ReferenceItem[]) => import("@/shared/contracts/chat-client").ReferenceItem[])) => void;
  setRestoredAttachments: (next: import("@/features/chat/transcript/chat-attachment-previews").ChatAttachment[] | ((previous: import("@/features/chat/transcript/chat-attachment-previews").ChatAttachment[]) => import("@/features/chat/transcript/chat-attachment-previews").ChatAttachment[])) => void;
  fileInputRef: React.RefObject<HTMLInputElement | null>;
  queueDrainBlockedRef: React.RefObject<boolean>;
  setRecoveryStatus: React.Dispatch<React.SetStateAction<"restored" | "needs_attention" | "not_available" | null>>;
  setLiveStatus: React.Dispatch<React.SetStateAction<string>>;
  modeProjectId: string | null;
  username: string;
  setMessages: React.Dispatch<React.SetStateAction<import("@/shared/contracts/chat-client").Msg[]>>;
  chatTitle: string;
  setChatTitle: React.Dispatch<React.SetStateAction<string>>;
  markChatRunning: (id: string, runtime: import("@/shared/contracts/chat-client").ChatRuntime) => void;
  refreshActiveChatFromServer: (chatId: string) => Promise<void>;
  agentId: string | undefined;
  modelParams: import("@/shared/model-picker/model-types").ModelParamSelection[];
  runtimeRef: React.RefObject<Map<string, import("@/shared/contracts/chat-client").ChatRuntime>>;
  markUnread: (id: string) => void;
  sleepModeRef: React.RefObject<boolean | undefined>;
  loadChat: (id: string, opts?: { skipNav?: boolean | undefined; forceReload?: boolean | undefined; } | undefined) => Promise<boolean>;
  setActiveSubagent: React.Dispatch<React.SetStateAction<import("@/features/chat/transcript/active-tool-state").ActiveSubagent | null>>;
  pendingQuestionIdRef: React.RefObject<string | null>;
  setAttentionChatIds: React.Dispatch<React.SetStateAction<string[]>>;
  setChats: (value: import("@/server/db/types").ChatIndexEntry[] | ((current: import("@/server/db/types").ChatIndexEntry[]) => import("@/server/db/types").ChatIndexEntry[])) => void;
  notifiedQuestionRef: React.RefObject<string | null>;
  setPendingQuestion: React.Dispatch<React.SetStateAction<import("@/features/chat/transcript/question-contract").PendingChatQuestion | null>>;
  setQuestionAnswers: React.Dispatch<React.SetStateAction<string[]>>;
  setQuestionError: React.Dispatch<React.SetStateAction<string | null>>;
  setQuestionFieldErrors: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  setQuestionCustom: React.Dispatch<React.SetStateAction<string[]>>;
  setQuestionCustomActive: React.Dispatch<React.SetStateAction<boolean[]>>;
  notifyAttention: (chatId: string, questionId: string, body: string) => void;
  setWorkspaces: React.Dispatch<React.SetStateAction<import("@/server/db/types").WorkspaceItem[]>>;
  workspaceDraftSaver: { edit(chatId: string, workspace: import("@/server/db/types").WorkspaceItem, patch: import("@/features/workspace/workspace-drafts").WorkspaceDraftPatch): void; merge(chatId: string, server: import("@/server/db/types").WorkspaceItem, local?: import("@/server/db/types").WorkspaceItem | undefined): import("@/server/db/types").WorkspaceItem; discard(chatId: string, workspaceId: string): void; clear(): void; };
  workspaceOpen: boolean;
  workspaceTab: NonNullable<"canvas" | "plan" | "terminal" | "files" | "browser" | "desktops" | "monitor" | "team" | "memory" | "notes" | undefined>;
  setActiveWorkspaceId: React.Dispatch<React.SetStateAction<string | null>>;
  setWorkspaceTab: React.Dispatch<React.SetStateAction<NonNullable<"canvas" | "plan" | "terminal" | "files" | "browser" | "desktops" | "monitor" | "team" | "memory" | "notes" | undefined>>>;
  setWorkspaceOpen: React.Dispatch<React.SetStateAction<boolean>>;
  notifiedPlanRef: React.RefObject<Set<string>>;
  setAgentId: React.Dispatch<React.SetStateAction<string | undefined>>;
  setProviderWaitRevision: React.Dispatch<React.SetStateAction<number>>;
  playFinishSound: () => void;
  refreshPlanUsage: (force?: boolean) => Promise<void>;
  clearUnread: (id: string, revision?: number | undefined) => void;
  loadChats: () => Promise<void>;
  loadMemories: () => Promise<void>;
  clearChatRunning: (id: string) => void;
};
export function createChatRunLifecycle({
  textareaRef, input, pendingFilesRef, activeAttachmentDraftKey, incognito, references,
  restoredAttachments, referenceText, pendingQuestion, queueCurrentMessage, setBusySynced, modelId,
  ensureChatId, clearPendingFiles, pendingByChatRef, activeChatIdRef, setComposerFullscreen,
  setInputGuarded, draftInputRef, setComposerSyncNonce, setReferenceText, setReferences,
  setRestoredAttachments, fileInputRef, queueDrainBlockedRef, setRecoveryStatus, setLiveStatus,
  modeProjectId, username, setMessages, chatTitle, setChatTitle, markChatRunning,
  refreshActiveChatFromServer, agentId, modelParams, runtimeRef, markUnread, sleepModeRef, loadChat,
  setActiveSubagent, pendingQuestionIdRef, setAttentionChatIds, setChats, notifiedQuestionRef,
  setPendingQuestion, setQuestionAnswers, setQuestionError, setQuestionFieldErrors, setQuestionCustom,
  setQuestionCustomActive, notifyAttention, setWorkspaces, workspaceDraftSaver, workspaceOpen,
  workspaceTab, setActiveWorkspaceId, setWorkspaceTab, setWorkspaceOpen, notifiedPlanRef, setAgentId,
  setProviderWaitRevision, playFinishSound, refreshPlanUsage, clearUnread, loadChats, loadMemories,
  clearChatRunning,
}: createChatRunLifecycleBindings) {

  async function sendInner(
    e?: FormEvent | KeyboardEvent,
    textOverride?: string,
    attachmentsOverride?: PendingFile[],
    force = false,
    referenceTextOverride?: string,
    referencesOverride?: ReferenceItem[],
    messageIdOverride?: string,
    onAccepted?: () => void,
    storedAttachmentsOverride?: MsgAttachment[],
    asComposerSubmission = false,
    sendQueuedNow = false,
    queuedUploadIdsOverride?: string[],
  ) {
    const text = (textOverride ?? composerLiveText(textareaRef.current ? composerPlainText(textareaRef.current, "Message Metis…") : "", input)).trim();
    const filesToSend = attachmentsOverride ?? pendingFilesRef.current;
    const uploadOriginKey = activeAttachmentDraftKey();
    const referencesToSend = incognito ? [] : (referencesOverride ?? references);
    const storedAttachmentsToSend = storedAttachmentsOverride ?? restoredAttachments;
    const isOverride = textOverride !== undefined && !asComposerSubmission;
    const hasComposerContent =
      Boolean(text) ||
      filesToSend.length > 0 ||
      Boolean(queuedUploadIdsOverride?.length) ||
      storedAttachmentsToSend.length > 0 ||
      referencesToSend.length > 0 ||
      !incognito && Boolean((referenceTextOverride ?? referenceText).trim());
    if (
      (pendingQuestion && !isOverride) ||
      (!hasComposerContent)
    ) {
      if (!isOverride && hasComposerContent && pendingQuestion) {
        reportUxEvent("send_queued", {
          reason: "pending_question",
        });
        queueCurrentMessage(text, filesToSend);
        setBusySynced(false);
      } else if (!hasComposerContent) {
        reportUxEvent("send_rejected", { reason: "empty" });
      }
      if (!hasComposerContent) setBusySynced(false);
      return;
    }
    if (!modelId.trim()) {
      reportUxEvent("send_rejected", { reason: "no_model" });
      toast.error("Select a model first");
      setBusySynced(false);
      return;
    }

    setBusySynced(true);
    const chatId = await ensureChatId();
    if (!chatId) {
      reportUxEvent("send_rejected", { reason: "chat_create_failed" });
      toast.error("Could not create chat");
      setBusySynced(false);
      return;
    }

    if (!isOverride) clearPendingFiles(pendingByChatRef.current.has(chatId) ? chatId : uploadOriginKey, filesToSend);
    if (!isOverride && activeChatIdRef.current === chatId) {
      setComposerFullscreen(false);
      setInputGuarded("", "submitted");
      draftInputRef.current = "";
      setComposerSyncNonce((current) => current + 1);
      window.setTimeout(() => textareaRef.current?.focus(), 0);
      setReferenceText("");
      setReferences([]);
      setRestoredAttachments([]);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
    if (!force) queueDrainBlockedRef.current = false;
    setRecoveryStatus(null);
    setLiveStatus("");

    const localAttachments: MsgAttachment[] = [
      ...storedAttachmentsToSend,
      ...filesToSend.map((pending) => {
        const uploaded = completedPendingUpload(pending);
        return pendingFileAttachment(pending, uploaded ? `/api/file-uploads/${encodeURIComponent(uploaded.id)}/file` : pending.previewUrl);
      }),
    ];

    const localCreatedAt = new Date().toISOString();
    const userMsg: Msg = {
      id: messageIdOverride || `u-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      role: "user",
      createdAt: localCreatedAt,
      ...(modeProjectId ? { authorName: username } : {}),
      content:
        text ||
        (localAttachments.length
          ? `Attached ${localAttachments.length} file${localAttachments.length === 1 ? "" : "s"}`
          : ""),
      ...(!incognito && (referenceTextOverride ?? referenceText).trim()
        ? { referenceText: (referenceTextOverride ?? referenceText).trim() }
        : {}),
      ...(localAttachments.length ? { attachments: localAttachments } : {}),
      ...(referencesToSend.length ? { references: [...referencesToSend] } : {}),
    };
    const optimisticAssistantId = `a-${createClientId()}`;
    let asstId = optimisticAssistantId;
    setMessages((m) => [
      ...m,
      userMsg,
      { id: optimisticAssistantId, role: "assistant", content: "", createdAt: localCreatedAt, parts: [], streaming: true },
    ]);

    if (!chatTitle || chatTitle === "New chat") {
      const autoSource =
        text ||
        (localAttachments.length
          ? `Attached ${localAttachments.length} file${localAttachments.length === 1 ? "" : "s"}`
          : "New chat");
      const auto =
        autoSource.length > 48 ? `${autoSource.slice(0, 48)}…` : autoSource;
      setChatTitle(auto);
    }

    const ac = new AbortController();
    const generation = createClientId();
    markChatRunning(chatId, {
      abortController: ac,
      assistantMessageId: asstId,
      generation,
    });
    void refreshActiveChatFromServer(chatId);
    let submissionAccepted = false;
    let flushStreamText: (() => void) | undefined;

    try {
      const uploadIds = filesToSend.length ? await Promise.all(filesToSend.map(async (pending) => {
        if (pending.uploaded) return pending.uploaded.id;
        const taskId = pending.uploadTaskId || startUpload(pending.file, { label: chatTitle || "Chat" });
        return (await waitForUpload(taskId)).id;
      })) : (queuedUploadIdsOverride ?? []);

      let res = await fetch("/api/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Metis-Device-Id": getMetisDeviceId(),
        },
        body: JSON.stringify({
          chatId,
          messageId: userMsg.id,
          // The server stores its answer under this id, so the placeholder and
          // the persisted message stay one transcript entry in any event order.
          assistantMessageId: optimisticAssistantId,
          ...(sendQueuedNow ? { sendQueuedNow: true } : {}),
          message: text,
          streamDeviceId: getMetisDeviceId() || undefined,
          referenceText: !incognito ? ((referenceTextOverride ?? referenceText) || undefined) : undefined,
          references: referencesToSend.length ? referencesToSend : undefined,
          agentId: agentId || undefined,
          modelId,
          modelParams,
          ...(uploadIds.length
            ? { uploadIds }
            : {}),
          ...(storedAttachmentsToSend.length
            ? { storedAttachments: storedAttachmentsToSend }
            : {}),
          incognito,
        }),
        signal: ac.signal,
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: res.statusText }));
        const msg =
          (err as { error?: string }).error || `HTTP ${res.status}`;
        notifyClientError(msg, { title: "Message could not be sent", key: `send-error:${userMsg.id}` });
        if (sendQueuedNow) {
          if (activeChatIdRef.current === chatId) {
            setMessages((m) => m.filter((x) => x.id !== userMsg.id && x.id !== asstId));
            setBusySynced(false);
          }
          return;
        }
        if (activeChatIdRef.current === chatId) {
          setMessages((m) =>
            m.map((x) =>
              x.id === asstId
                ? { ...x, content: "", errorMessage: msg, streaming: false }
                : x,
            ),
          );
          setBusySynced(false);
        }
        return;
      }

      let runJobId: string | undefined;
      const streamType = res.headers.get("content-type") || "";
      const jsonAccepted = !streamType.includes("text/event-stream") && (res.status === 202 || streamType.includes("application/json"));
      submissionAccepted = true;
      if (!jsonAccepted) onAccepted?.();
      if (jsonAccepted) {
        const queued = (await res.json().catch(() => ({}))) as { jobId?: string; queueMessage?: string };
        onAccepted?.();
        if (queued.queueMessage && activeChatIdRef.current === chatId) {
          setLiveStatus(queued.queueMessage);
        }
        if (!queued.jobId) throw new Error("The server did not return a job id");
        runJobId = queued.jobId;
        res = await fetch(
          `/api/runs?chatId=${encodeURIComponent(chatId)}&jobId=${encodeURIComponent(queued.jobId)}&events=1&stream=1&deviceId=${encodeURIComponent(getMetisDeviceId())}`,
          { cache: "no-store", signal: ac.signal, headers: { "X-Metis-Device-Id": getMetisDeviceId() } },
        );
        if (!res.ok) throw new Error(`Stream connection failed (HTTP ${res.status})`);
      }

      let retryAssistantPending = false;
      const connectedJobId = runJobId;
      const runStream = readRunStream({
        response: res,
        signal: ac.signal,
        reconnect: connectedJobId ? (after, signal) =>
          fetch(
            `/api/runs?chatId=${encodeURIComponent(chatId)}&jobId=${encodeURIComponent(connectedJobId)}&events=1&stream=1&after=${after}&deviceId=${encodeURIComponent(getMetisDeviceId())}`,
            { cache: "no-store", signal, headers: { "X-Metis-Device-Id": getMetisDeviceId() } },
          ) : undefined,
        onReconnect: () => {
          if (activeChatIdRef.current === chatId) setLiveStatus("Reconnecting to agent…");
        },
      });

      let lastStreamSequence = 0;
      const applyStreamText = (chunk: string) => {
        if (activeChatIdRef.current !== chatId || runtimeRef.current.get(chatId)?.generation !== generation) return;
        const id = asstId;
        const sequence = lastStreamSequence;
        startTransition(() => {
          setMessages((m) =>
            activeChatIdRef.current !== chatId ? m
              : updateAssistantMessage(m, id, message => appendRunText(message, chunk, sequence)),
          );
        });
      };
      const textBatcher = createStreamTextBatcher(applyStreamText);
      flushStreamText = textBatcher.flush;

      for await (const events of runStream) {
        for (const { event, payload, sequence } of events) {
          const isActiveChat = activeChatIdRef.current === chatId;
          if (sequence > 0) lastStreamSequence = sequence;
          if (runtimeRef.current.get(chatId)?.generation !== generation) continue;

          if ((!isActiveChat || document.hidden) &&
              ["text", "textDelta", "tool", "toolCall", "toolResult", "thinking", "message", "done"].includes(event)) {
            markUnread(chatId);
          }
          // The server remains the source of truth for background chats, but
          // their stream must never mutate the message list currently shown.
          // Questions still pass through so the user gets an attention badge.
          if (!sleepModeRef.current && event === "error" && typeof payload.message === "string") {
            notifyClientError(payload.message, {
              title: "Run failed",
              key: `run-error:${chatId}`,
              action: { label: "Open chat", onClick: () => { void loadChat(chatId); } },
            });
          }
          if (!isActiveChat && event !== "question") continue;

          if (event === "assistantId" && typeof payload.messageId === "string") {
            textBatcher.flush();
            const serverMessageId = payload.messageId;
            const previousId = asstId;
            if (retryAssistantPending && serverMessageId !== previousId) {
              setMessages(messages => {
                const finalized = messages.map(message => message.id === previousId
                  ? { ...message, streaming: false, thinkingDone: true } : message);
                if (finalized.some(message => message.id === serverMessageId)) return finalized;
                return [...finalized, {
                  id: serverMessageId, role: "assistant", content: "", parts: [],
                  createdAt: new Date().toISOString(), streaming: true,
                }];
              });
            } else {
              setMessages(messages => bindRunAssistantMessageId(messages, previousId, serverMessageId));
            }
            retryAssistantPending = false;
            asstId = serverMessageId;
            const runtime = runtimeRef.current.get(chatId);
            if (runtime?.generation === generation) runtime.assistantMessageId = serverMessageId;
          } else if (event === "text" && typeof payload.text === "string") {
            textBatcher.push(payload.text);
          } else if (
            event === "suggestions" &&
            Array.isArray(payload.suggestions)
          ) {
            textBatcher.flush();
            const nextSuggestions = normalizeSuggestions(payload.suggestions);
            setMessages((m) =>
              m.map((x) =>
                x.id === asstId
                  ? { ...x, suggestions: nextSuggestions }
                  : x,
              ),
            );
          } else if (event === "text-reset") {
            textBatcher.clear();
            setMessages(m => updateAssistantMessage(m, asstId, clearRunText));
          } else if (event === "thinking") {
            textBatcher.flush();
            startTransition(() => {
              setMessages(m => updateAssistantMessage(m, asstId, message => applyRunThinking(message, payload)));
            });
          } else if (event === "compaction") {
            textBatcher.flush();
            setMessages(m => updateAssistantMessage(m, asstId, message => applyRunCompaction(message, payload)));
          } else if (
            event === "tool" &&
            (typeof payload.callId === "string" || typeof payload.call_id === "string")
          ) {
            textBatcher.flush();
            const toolMessageId = asstId;
            const update = readRunToolUpdate(payload);
            const { callId, name, status, detail, path, diff, input, result, subagent, resolvedKind } = update;
            if (
              typeof window !== "undefined" &&
              /(^|_)(create|update|edit|list|search)_?note(s)?$/i.test(name)
            ) {
              window.dispatchEvent(new CustomEvent("ai-chat:notes-updated", {
                detail: { chatId },
              }));
            }
            if (activeChatIdRef.current === chatId) {
              setLiveStatus(
                status === "running"
                  ? `Agent running · ${name.replaceAll("_", " ")}${detail ? ` · ${detail}` : ""}`
                  : "",
              );
            }
            setMessages(m => updateAssistantMessage(m, toolMessageId, message => applyRunTool(message, update)));
            setActiveSubagent((current) =>
              current?.id === callId
                ? {
                    ...current,
                    name,
                    status,
                    detail: detail ?? current.detail,
                    kind: resolvedKind ?? current.kind,
                    path: path ?? current.path,
                    diff: diff ?? current.diff,
                    input: input ?? current.input,
                    result: result ?? current.result,
                    subagent: subagent ?? current.subagent,
                  }
                : current,
            );
          } else if (
            event === "question" &&
            typeof payload.questionId === "string" &&
            Array.isArray(payload.questions)
          ) {
            const questions = normalizeStoredQuestions(payload.questions);
            if (questions.length > 0) {
              const isSameQuestion = pendingQuestionIdRef.current === payload.questionId;
              if (activeChatIdRef.current === chatId) {
                pendingQuestionIdRef.current = payload.questionId;
              }
              setAttentionChatIds((current) => current.includes(chatId) ? current : [...current, chatId]);
              setChats((current) => current.map((chat) => chat.id === chatId ? { ...chat, runStatus: "waiting_for_user" } : chat));
              notifiedQuestionRef.current = payload.questionId;
              if (activeChatIdRef.current === chatId) {
                setPendingQuestion({
                  title: typeof payload.title === "string" ? payload.title : undefined,
                  description: typeof payload.description === "string" ? payload.description : undefined,
                  language: typeof payload.language === "string" ? payload.language : undefined,
                  submitLabel: typeof payload.submitLabel === "string" ? payload.submitLabel : undefined,
                  responseTemplate: typeof payload.responseTemplate === "string" ? payload.responseTemplate : undefined,
                  columns: payload.columns === 2 ? 2 : 1,
                  questionId: payload.questionId,
                  ordinaryUploads: payload.ordinaryUploads === true ? true : undefined,
                  secureBrowserInput: payload.secureBrowserInput && typeof payload.secureBrowserInput === "object" ? payload.secureBrowserInput as PendingQuestion["secureBrowserInput"] : undefined,
                  runId: typeof payload.runId === "string" ? payload.runId : undefined,
                  jobId: typeof payload.jobId === "string" ? payload.jobId : undefined,
                  version: typeof payload.version === "number" ? payload.version : undefined,
                  expiresAt: typeof payload.expiresAt === "string" ? payload.expiresAt : undefined,
                  status: "waiting_for_user",
                  questions,
                });
                if (!isSameQuestion) {
                  setQuestionAnswers(initialQuestionAnswers(questions));
                  setQuestionError(null);
                  setQuestionFieldErrors({});
                  setQuestionCustom(questions.map(() => ""));
                  setQuestionCustomActive(questions.map(() => false));
                }
                setBusySynced(true);
              }
              notifyAttention(
                chatId,
                payload.questionId,
                questions.length === 1
                  ? questions[0].question
                  : `${questions.length} questions need your input.`,
              );
            }
          } else if (
            event === "workspace" &&
            payload.workspace &&
            typeof payload.workspace === "object"
          ) {
            if (activeChatIdRef.current !== chatId) continue;
            const workspace = payload.workspace as WorkspaceItem;
            setWorkspaces(current => activeChatIdRef.current !== chatId ? current :
              mergeWorkspaceItems(current, workspace).map(item => item.id === workspace.id ? workspaceDraftSaver.merge(chatId, item) : item),
            );
            const keepCanvasVisible =
              workspace.type === "plan" && workspaceOpen && workspaceTab === "canvas";
            if (!keepCanvasVisible) {
              setActiveWorkspaceId(workspace.id);
              setWorkspaceTab(workspace.type === "plan" ? "plan" : "canvas");
              if (!isMobileChatViewport()) setWorkspaceOpen(true);
            }
            setMessages(current => updateAssistantMessage(current, asstId, message => applyRunWorkspace(message, workspace, "kind")));
            if (workspace.type === "plan" && !notifiedPlanRef.current.has(workspace.id)) {
              notifiedPlanRef.current.add(workspace.id);
              const preview = workspace.content.replace(/\s+/g, " ").trim();
              toast.success("Plan ready", {
                description: `${workspace.name}: ${preview.slice(0, 140)}${preview.length > 140 ? "…" : ""}`,
              });
            }
          } else if (event === "canvas" && typeof payload.canvas === "string") {
            if (activeChatIdRef.current !== chatId) continue;
            const now = new Date().toISOString();
            const workspace: WorkspaceItem = {
              id: "canvas-default",
              type: "canvas",
              name: "Canvas",
              content: payload.canvas.slice(0, 100_000),
              createdAt: now,
              updatedAt: now,
            };
            setWorkspaces(current => activeChatIdRef.current !== chatId ? current :
              mergeWorkspaceItems(current, workspace).map(item => item.id === workspace.id ? workspaceDraftSaver.merge(chatId, item) : item),
            );
            setActiveWorkspaceId(workspace.id);
            setWorkspaceTab("canvas");
            if (!isMobileChatViewport()) setWorkspaceOpen(true);
            setMessages(current => updateAssistantMessage(current, asstId, message => applyRunWorkspace(message, workspace, "id")));
          } else if (
            event === "agentId" &&
            typeof payload.agentId === "string"
          ) {
            if (activeChatIdRef.current === chatId) setAgentId(payload.agentId);
          } else if (event === "run-event") {
            const control = parseRunControlEvent(payload);
            if (control) {
              // A resumed model/wait starts a new assistant message, just like a retry.
              retryAssistantPending = true;
              textBatcher.flush();
              setMessages(current => updateAssistantMessage(current, asstId, message => appendRunBoundary(message, control)));
            }
          } else if (event === "status") {
            if (payload.status === "retrying_provider" && typeof payload.id === "string"
              && typeof payload.attempt === "number" && typeof payload.maxRetries === "number"
              && typeof payload.message === "string" && typeof payload.detail === "string") {
              textBatcher.flush();
              retryAssistantPending = true;
              const retryMessageId = asstId;
              const retryEvent: ProviderRetryPart = {
                type: "provider-retry", id: payload.id, attempt: payload.attempt,
                maxRetries: payload.maxRetries, message: payload.message, detail: payload.detail,
              };
              setMessages(current => updateAssistantMessage(current, retryMessageId, message => appendRunBoundary(message, retryEvent)));
            }
            const rawStatus = typeof payload.status === "string" ? payload.status : "";
            if (rawStatus === "waiting_provider_limit" && activeChatIdRef.current === chatId) setProviderWaitRevision(value => value + 1);
            const statusLabel = ["retrying_provider", "waiting_memory", "queued", "installing_runtime", "updating_runtime"].includes(rawStatus) ? ""
              : rawStatus === "waiting_provider_limit" ? "Waiting for provider reset"
              : rawStatus.toLowerCase() === "running" ? "Agent running" : rawStatus;
            const label = [statusLabel, typeof payload.message === "string" ? payload.message : ""]
              .filter(Boolean)
              .join(" · ");
            if (activeChatIdRef.current === chatId) setLiveStatus(label);
          } else if (
            event === "error" &&
            typeof payload.message === "string"
          ) {
            textBatcher.flush();
            const errMsg = payload.message;
            setAttentionChatIds((current) => current.includes(chatId) ? current : [...current, chatId]);
            setChats((current) => current.map((chat) => chat.id === chatId ? { ...chat, badge: "red" } : chat));
            setMessages(m => updateAssistantMessage(m, asstId, message => finishRunMessage(message, errMsg)));
          } else if (event === "done") {
            textBatcher.flush();
            if (!sleepModeRef.current) playFinishSound();
            // A completed run may have consumed provider quota. Refresh once here
            // instead of waiting for the background poll so the footer reflects
            // the selected provider's new usage promptly.
            void refreshPlanUsage(true);
            if (typeof document !== "undefined" && document.hidden) {
              markUnread(chatId);
            } else if (activeChatIdRef.current === chatId) {
              clearUnread(chatId);
            }
            if (activeChatIdRef.current === chatId) {
              pendingQuestionIdRef.current = null;
              setPendingQuestion(null);
              setAttentionChatIds((current) => current.filter((id) => id !== chatId));
              setQuestionAnswers([]);
              setQuestionCustom([]);
              setQuestionCustomActive([]);
            }
            if (activeChatIdRef.current === chatId && typeof payload.title === "string") {
              setChatTitle(payload.title);
            }
            setMessages(m => updateAssistantMessage(m, asstId, finishRunMessage));
            if (activeChatIdRef.current === chatId) setLiveStatus("");
            void loadChats();
            void loadMemories();
          }
        }
      }
      textBatcher.flush();
    } catch (err) {
      if (sendQueuedNow && !submissionAccepted && activeChatIdRef.current === chatId) {
        setMessages((m) => m.filter((x) => x.id !== userMsg.id && x.id !== asstId));
      }
      if ((err as Error).name !== "AbortError") {
        const msg = err instanceof Error ? err.message : "Request failed";
        notifyClientError(msg, {
          title: submissionAccepted ? "Agent connection lost" : "Message could not be sent",
          key: `send-error:${userMsg.id}`,
        });
        reportClientError(`send stream failed: ${msg}`, {
          stack: err instanceof Error ? err.stack : undefined,
        });
        setMessages((m) =>
          m.map((x) =>
            x.id === asstId
              ? {
                  ...x,
                  errorMessage: msg,
                  thinkingDone: true,
                  streaming: false,
                }
              : x,
          ),
        );
      }
    } finally {
      flushStreamText?.();
      setMessages(m => updateAssistantMessage(m, asstId, finishRunMessage));
      const stillCurrentRun = runtimeRef.current.get(chatId)?.generation === generation;
      if (stillCurrentRun) clearChatRunning(chatId);
      if (stillCurrentRun && submissionAccepted && !ac.signal.aborted && activeChatIdRef.current === chatId) {
        // The stream no longer owns the response. Recover any missed text
        // from the durable checkpoint without reloading the chat view.
        void refreshActiveChatFromServer(chatId);
      }
      if (stillCurrentRun && activeChatIdRef.current === chatId && !pendingQuestionIdRef.current) {
        setBusySynced(false);
        setLiveStatus("");
      }
      void loadChats();
    }
  }
  return { sendInner };
}

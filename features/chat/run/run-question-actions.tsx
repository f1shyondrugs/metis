"use client";
import { type QuestionAnswers } from "@/features/chat/transcript/question-contract";
import { toast } from "sonner";
import type { Chat } from "@/shared/contracts/chat-client";
import { mapApiMessages } from "@/features/chat/transcript/message-projection";


type createRunQuestionActionsBindings = {
  pendingQuestion: import("@/features/chat/transcript/question-contract").PendingChatQuestion | null;
  answeringQuestion: boolean;
  activeChatIdRef: React.RefObject<string | null>;
  setAnsweringQuestion: React.Dispatch<React.SetStateAction<boolean>>;
  setQuestionError: React.Dispatch<React.SetStateAction<string | null>>;
  setQuestionFieldErrors: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  pendingQuestionIdRef: React.RefObject<string | null>;
  setMessages: React.Dispatch<React.SetStateAction<import("@/shared/contracts/chat-client").Msg[]>>;
  setPendingQuestion: React.Dispatch<React.SetStateAction<import("@/features/chat/transcript/question-contract").PendingChatQuestion | null>>;
  setAttentionChatIds: React.Dispatch<React.SetStateAction<string[]>>;
  setRecoveryStatus: React.Dispatch<React.SetStateAction<"restored" | "needs_attention" | "not_available" | null>>;
  setRecoveryJobId: React.Dispatch<React.SetStateAction<string | null>>;
  setRecoveryCanResume: React.Dispatch<React.SetStateAction<boolean>>;
  activeChatId: string | null;
  activeChatIncognito: boolean;
  recoveryJobId: string | null;
  setBusySynced: (value: boolean) => void;
};
export function createRunQuestionActions({
  pendingQuestion, answeringQuestion, activeChatIdRef, setAnsweringQuestion, setQuestionError,
  setQuestionFieldErrors, pendingQuestionIdRef, setMessages, setPendingQuestion, setAttentionChatIds,
  setRecoveryStatus, setRecoveryJobId, setRecoveryCanResume, activeChatId, activeChatIncognito,
  recoveryJobId, setBusySynced,
}: createRunQuestionActionsBindings) {

  async function submitQuestionAnswers(result: (QuestionAnswers & { uploadIds?: string[] }) | { cancelled: true }) {
    if (!pendingQuestion || answeringQuestion) return;
    const submittingQuestion = pendingQuestion;
    const submittingChatId = activeChatIdRef.current;
    setAnsweringQuestion(true);
    setQuestionError(null);
    setQuestionFieldErrors({});
    try {
      const res = await fetch("/api/chat/answer", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ questionId: submittingQuestion.questionId, ...("cancelled" in result ? { cancelled: true } : { values: result.values, uploadIds: result.uploadIds }), version: submittingQuestion.version }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; fieldErrors?: Record<string, string>; summary?: string; message?: Chat["messages"][number] };
      if (!res.ok) {
        if (pendingQuestionIdRef.current === submittingQuestion.questionId) setQuestionFieldErrors(data.fieldErrors || {});
        throw new Error(data.error || `HTTP ${res.status}`);
      }
      window.dispatchEvent(new Event("metis:notifications-changed"));
      if ((data.message || data.summary) && submittingChatId === activeChatIdRef.current) {
        const messageId = `question-answer-${submittingQuestion.questionId}`;
        const answerMessage = data.message ? mapApiMessages([data.message])[0] : { id: messageId, role: "user" as const, content: data.summary!, createdAt: new Date().toISOString() };
        setMessages(current => current.some(message => message.id === messageId) ? current : [...current, answerMessage]);
      }
      if (pendingQuestionIdRef.current === submittingQuestion.questionId) {
        pendingQuestionIdRef.current = null;
        setPendingQuestion(null);
      }
      if (submittingChatId) setAttentionChatIds(current => current.filter(id => id !== submittingChatId));
    } catch (error) {
      if (pendingQuestionIdRef.current === submittingQuestion.questionId) setQuestionError(error instanceof Error ? error.message : "Answer failed. Try again.");
    } finally { setAnsweringQuestion(false); }
  }

  async function cancelPendingQuestion() {
    await submitQuestionAnswers({ cancelled: true });
  }

  async function dismissInterruptedRun() {
    setRecoveryStatus(null);
    setRecoveryJobId(null);
    setRecoveryCanResume(false);
    if (!activeChatId || activeChatIncognito) return;
    try {
      await fetch("/api/recovery", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chatId: activeChatId,
          checkpoint: "recovery",
          runStatus: "idle",
          resumeMarker: { safe: true, reason: "Interrupted run dismissed." },
        }),
      });
    } catch {
      // Local dismiss still stands if the snapshot write fails.
    }
  }

  async function resumeInterruptedRun() {
    if (!activeChatId || !recoveryJobId) return;
    try {
      const response = await fetch("/api/chat/resume", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId: activeChatId, jobId: recoveryJobId }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || "Could not resume the interrupted run.");
      setRecoveryStatus("restored");
      setBusySynced(true);
      toast.success("Run queued for manual resume");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not resume the interrupted run.");
    }
  }
  return { submitQuestionAnswers, cancelPendingQuestion, dismissInterruptedRun, resumeInterruptedRun };
}

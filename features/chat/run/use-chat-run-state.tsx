"use client";
import type { BtwSubmission } from "@/features/chat/composer/slash-commands";
import { type PendingChatQuestion as PendingQuestion } from "@/features/chat/transcript/question-contract";
import { useCallback, useRef, useState } from "react";
import type { ToolPart, Msg, ChatRuntime } from "@/shared/contracts/chat-client";
import { ActiveSubagent } from "@/features/chat/transcript/active-tool-state";

export function useChatRunState() {

  const sendInFlightKeysRef = useRef<Set<string>>(new Set());
  const buildPlanInFlightRef = useRef(false);
  const [sendLockTick, setSendLockTick] = useState(0);
  const lastSendFingerprintRef = useRef<{ text: string; at: number }>({ text: "", at: 0 });
  const [activeSubagent, setActiveSubagent] = useState<ActiveSubagent | null>(null);
  const [cancellingSubagent, setCancellingSubagent] = useState(false);
  const [subagentsExpanded, setSubagentsExpanded] = useState(true);
  const [revertTarget, setRevertTarget] = useState<Msg | null>(null);
  const [manualCleanupTools, setManualCleanupTools] = useState<ToolPart[]>([]);
  const [reverting, setReverting] = useState(false);
  const [editingMessageId, setEditingMessageId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState("");
  const busyRef = useRef(false);
  const [busy, setBusy] = useState(false);
  const setBusySynced = useCallback((value: boolean) => {
    busyRef.current = value;
    setBusy(value);
  }, []);
  const [runningChatIds, setRunningChatIds] = useState<string[]>([]);

  const [attentionChatIds, setAttentionChatIds] = useState<string[]>([]);
  const attentionNotifiedRef = useRef<Set<string>>(new Set());
  const [liveStatus, setLiveStatus] = useState("");
  const [pendingQuestion, setPendingQuestion] = useState<PendingQuestion | null>(null);
  const [recoveryStatus, setRecoveryStatus] = useState<"restored" | "needs_attention" | "not_available" | null>(null);
  const [recoveryJobId, setRecoveryJobId] = useState<string | null>(null);
  const [recoveryCanResume, setRecoveryCanResume] = useState(false);
  const [providerWaitRevision, setProviderWaitRevision] = useState(0);
  const [providerWaitingChatId, setProviderWaitingChatId] = useState<string | null>(null);
  const handleProviderWaitingChange = useCallback((chatId: string, waiting: boolean) => {
    setProviderWaitingChatId(current => waiting ? chatId : current === chatId ? null : current);
  }, []);
  const [questionAnswers, setQuestionAnswers] = useState<string[]>([]);
  const [questionCustom, setQuestionCustom] = useState<string[]>([]);
  const [questionCustomActive, setQuestionCustomActive] = useState<boolean[]>([]);
  const [answeringQuestion, setAnsweringQuestion] = useState(false);
  const [questionError, setQuestionError] = useState<string | null>(null);
  const [questionFieldErrors, setQuestionFieldErrors] = useState<Record<string, string>>({});
  const sideQuestionRequest = useRef<BtwSubmission | null>(null);
  const runtimeRef = useRef<Map<string, ChatRuntime>>(new Map());
  const notifyAttentionRef = useRef<(chatId: string, questionId: string, body: string) => void>(() => {});
  const notifiedQuestionRef = useRef<string | null>(null);
  const pendingQuestionIdRef = useRef<string | null>(null);
  const notifiedPlanRef = useRef<Set<string>>(new Set());
  const recoveryFingerprintRef = useRef<Map<string, string>>(new Map());
  return {
    sendInFlightKeysRef, buildPlanInFlightRef, setSendLockTick, lastSendFingerprintRef, activeSubagent,
    setActiveSubagent, cancellingSubagent, setCancellingSubagent, subagentsExpanded,
    setSubagentsExpanded, revertTarget, setRevertTarget, manualCleanupTools, setManualCleanupTools,
    reverting, setReverting, editingMessageId, setEditingMessageId, editValue, setEditValue, busyRef,
    busy, setBusySynced, runningChatIds, setRunningChatIds, attentionChatIds, setAttentionChatIds,
    attentionNotifiedRef, liveStatus, setLiveStatus, pendingQuestion, setPendingQuestion,
    recoveryStatus, setRecoveryStatus, recoveryJobId, setRecoveryJobId, recoveryCanResume,
    setRecoveryCanResume, providerWaitRevision, setProviderWaitRevision, providerWaitingChatId,
    handleProviderWaitingChange, questionAnswers, setQuestionAnswers, questionCustom, setQuestionCustom,
    questionCustomActive, setQuestionCustomActive, answeringQuestion, setAnsweringQuestion,
    questionError, setQuestionError, questionFieldErrors, setQuestionFieldErrors,
    sideQuestionRequest, runtimeRef, notifyAttentionRef, notifiedQuestionRef, pendingQuestionIdRef,
    notifiedPlanRef, recoveryFingerprintRef,
  };
}

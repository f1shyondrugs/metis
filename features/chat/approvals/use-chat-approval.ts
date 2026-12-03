"use client";

import { useState, useRef } from "react";
import type { PendingApprovalView, ApprovalDecisionValue } from "@/features/chat/approvals/approval-panel";
import { toast } from "sonner";
import type { RefObject } from "react";
import type { ChatSnapshot } from "@/shared/contracts/chat-client";
export function useChatApproval({ activeChatId, activeChatIdRef, chatCacheRef, refreshActiveChatFromServer, loadChats }: {
  activeChatId: string | null;
  activeChatIdRef: RefObject<string | null>;
  chatCacheRef: RefObject<Map<string, ChatSnapshot>>;
  refreshActiveChatFromServer: (chatId: string) => Promise<void>;
  loadChats: () => unknown;
}) {
  const [pendingApproval, setPendingApproval] = useState<PendingApprovalView | null>(null);
  const resolvingApprovalsRef = useRef(new Set<string>());
  const [resolvingApprovals, setResolvingApprovals] = useState<ReadonlySet<string>>(() => new Set());

  async function submitApprovalDecision(decision: ApprovalDecisionValue) {
    const chatId = activeChatId;
    const approvalId = pendingApproval?.id;
    const requests = resolvingApprovalsRef.current;
    if (!chatId || chatId !== activeChatIdRef.current || !approvalId || requests.has(approvalId)) return;
    requests.add(approvalId);
    setResolvingApprovals(new Set(requests));
    try {
      const response = await fetch("/api/chat/approval", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ approvalId, decision }),
      });
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`);
      if (resolvingApprovalsRef.current !== requests) return;
      const cached = chatCacheRef.current.get(chatId);
      if (cached?.pendingApproval?.id === approvalId) {
        chatCacheRef.current.set(chatId, { ...cached, pendingApproval: undefined });
      }
      if (activeChatIdRef.current === chatId) {
        setPendingApproval(current => activeChatIdRef.current === chatId && current?.id === approvalId ? null : current);
        void refreshActiveChatFromServer(chatId);
      }
      void loadChats();
    } catch (error) {
      if (resolvingApprovalsRef.current === requests && activeChatIdRef.current === chatId) {
        toast.error(error instanceof Error ? error.message : "Approval failed");
      }
    } finally {
      if (resolvingApprovalsRef.current === requests) {
        requests.delete(approvalId);
        setResolvingApprovals(new Set(requests));
      }
    }
  }
  return {
    setPendingApproval,
    pendingApproval,
    resolvingApprovalsRef,
    setResolvingApprovals,
    resolvingApprovals,
    submitApprovalDecision,
  };
}

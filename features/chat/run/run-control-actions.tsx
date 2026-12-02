"use client";
import { toast } from "sonner";
import { partsFromFlat } from "@/features/chat/transcript/chat-message-parts";
import { withSyncedFlat } from "@/features/chat/transcript/message-projection";
import { ActiveSubagent } from "@/features/chat/transcript/active-tool-state";

type createRunControlActionsBindings = {
  activeChatIdRef: React.RefObject<string | null>;
  queueDrainBlockedRef: React.RefObject<boolean>;
  runtimeRef: React.RefObject<Map<string, import("@/shared/contracts/chat-client").ChatRuntime>>;
  clearChatRunning: (id: string) => void;
  setBusySynced: (value: boolean) => void;
  setLiveStatus: React.Dispatch<React.SetStateAction<string>>;
  busyRef: React.RefObject<boolean>;
  sendInFlightKeysRef: React.RefObject<Set<string>>;
  buildPlanInFlightRef: React.RefObject<boolean>;
  reverting: boolean;
  selectMode: (nextModeId: string) => Promise<void>;
  setWorkspaceTab: React.Dispatch<React.SetStateAction<NonNullable<"canvas" | "plan" | "terminal" | "files" | "browser" | "desktops" | "monitor" | "team" | "memory" | "notes" | undefined>>>;
  setWorkspaceOpen: React.Dispatch<React.SetStateAction<boolean>>;
  send: (e?: React.FormEvent<Element> | React.KeyboardEvent<Element> | undefined, textOverride?: string | undefined, attachmentsOverride?: import("@/shared/contracts/chat-client").PendingFile[] | undefined, force?: boolean, referenceTextOverride?: string | undefined, referencesOverride?: import("@/shared/contracts/chat-client").ReferenceItem[] | undefined, messageIdOverride?: string | undefined, onAccepted?: (() => void) | undefined, storedAttachmentsOverride?: import("@/features/chat/transcript/chat-attachment-previews").ChatAttachment[] | undefined, sendQueuedNow?: boolean, queuedUploadIdsOverride?: string[] | undefined) => Promise<void>;
  selectedSubagent: import("@/features/chat/transcript/tool-call-chip").ToolCallData | null;
  cancellingSubagent: boolean;
  setCancellingSubagent: React.Dispatch<React.SetStateAction<boolean>>;
  setActiveSubagent: React.Dispatch<React.SetStateAction<import("@/features/chat/transcript/active-tool-state").ActiveSubagent | null>>;
  setMessages: React.Dispatch<React.SetStateAction<import("@/shared/contracts/chat-client").Msg[]>>;
};
export function createRunControlActions({
  activeChatIdRef, queueDrainBlockedRef, runtimeRef, clearChatRunning, setBusySynced, setLiveStatus,
  busyRef, sendInFlightKeysRef, buildPlanInFlightRef, reverting, selectMode, setWorkspaceTab,
  setWorkspaceOpen, send, selectedSubagent, cancellingSubagent, setCancellingSubagent,
  setActiveSubagent, setMessages,
}: createRunControlActionsBindings) {

  async function stopAgent(options: { forRevert?: boolean } = {}) {
    const activeId = activeChatIdRef.current;
    if (options.forRevert) queueDrainBlockedRef.current = true;
    else queueDrainBlockedRef.current = false;
    if (activeId) runtimeRef.current.get(activeId)?.abortController.abort();
    if (activeId) clearChatRunning(activeId);
    if (activeId) {
      await fetch("/api/chat/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId: activeId }),
      }).catch(() => undefined);
    }
    setBusySynced(false);
    setLiveStatus("");
  }

  async function buildPlan(
    plan: { title: string; content: string; workspaceLink?: string },
    options: { multiAgent?: boolean } = {},
  ) {
    // React `busy` can lag by a render. Guard Build with refs as well so a
    // double-click or stale plan card cannot submit the same implementation
    // run twice before the disabled state paints.
    const sendLockKey = activeChatIdRef.current || "__draft__";
    if (busyRef.current || sendInFlightKeysRef.current.has(sendLockKey) || buildPlanInFlightRef.current || reverting) return;
    buildPlanInFlightRef.current = true;
    try {
      await selectMode("agent");
      setWorkspaceTab("plan");
      setWorkspaceOpen(true);
      const named = plan.workspaceLink
        ? `[${plan.title}](${plan.workspaceLink})`
        : `"${plan.title}"`;
      const prompt = options.multiAgent
        ? `Build ${named} using parallel subagents for independent streams. Keep this chat as coordinator: give each subagent a tight scoped prompt, do not overlap files, then synthesize. After spawning, mention each as [Name](subagent://Name) so they open on click. Follow the plan already open in the side panel — do not paste it again.`
        : `Build ${named}. Follow the plan already open in the side panel and implement it. If you spawn subagents, mention them as [Name](subagent://Name).`;
      await send(undefined, prompt, [], true);
    } finally {
      buildPlanInFlightRef.current = false;
    }
  }

  async function cancelSubagent(target: ActiveSubagent | null = selectedSubagent) {
    const childChatId = target?.subagent?.chatId;
    if (!target || !childChatId || cancellingSubagent) return;
    setCancellingSubagent(true);
    try {
      const response = await fetch("/api/chat/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chatId: childChatId }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
      setActiveSubagent((current) => current?.id === target.id ? { ...current, status: "cancelled" } : current);
      setMessages((current) => current.map((message) => ({
        ...message,
        parts: (message.parts ?? partsFromFlat(message)).map((part) =>
          part.type === "tool" && part.id === target.id
            ? { ...part, status: "cancelled" }
            : part,
        ),
      })).map((message) => ({ ...message, ...withSyncedFlat(message.parts ?? []) })));
      toast.info("Subagent cancelled");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not cancel subagent");
    } finally {
      setCancellingSubagent(false);
    }
  }
  return { stopAgent, buildPlan, cancelSubagent };
}

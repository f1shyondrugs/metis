"use client";
import { researchProgressFromTool } from "@/features/chat/transcript/research-progress";
import { toast } from "sonner";
import { locateChatQuote, markChatQuote } from "@/features/chat/transcript/chat-quote-navigation";
import { modelForSelection } from "@/shared/model-picker/model-selection";
import { type ToolCallData } from "@/features/chat/transcript/tool-call-chip";
import { canvasFromToolPayload, planFromToolPayload, workspaceIdFromLink } from "@/shared/contracts/tool-call-display";
import { parseModelKey } from "@/shared/model-picker/types";
import type { ToolPart } from "@/shared/contracts/chat-client";
import type { ActiveDiff } from "@/features/chat/transcript/transcript-surfaces";


type createTranscriptActionsBindings = {
  activeChatId: string | null;
  activeChatIdRef: React.RefObject<string | null>;
  messagesScrollRef: React.RefObject<HTMLDivElement | null>;
  quoteHighlightCleanup: React.RefObject<(() => void) | null>;
  stickToBottomRef: React.RefObject<boolean>;
  userDetachedFromBottomRef: React.RefObject<boolean>;
  userScrollInputRef: React.RefObject<boolean>;
  setShowScrollDown: React.Dispatch<React.SetStateAction<boolean>>;
  programmaticScrollRef: React.RefObject<boolean>;
  programmaticUntilRef: React.RefObject<number>;
  expandedUserMessages: Set<string>;
  setFullyExpandedUserMessages: React.Dispatch<React.SetStateAction<Set<string>>>;
  setExpandedUserMessages: React.Dispatch<React.SetStateAction<Set<string>>>;
  models: import("@/shared/model-picker/model-types").ModelInfo[];
  activeChatIsRunning: boolean;
  latestAssistantMessage: import("@/shared/contracts/chat-client").Msg | undefined;
  setActiveDiff: React.Dispatch<React.SetStateAction<import("@/features/chat/transcript/transcript-surfaces").ActiveDiff | null>>;
  browserEnabled: boolean;
  setWorkspaceTab: React.Dispatch<React.SetStateAction<NonNullable<"canvas" | "plan" | "terminal" | "files" | "browser" | "desktops" | "monitor" | "team" | "memory" | "notes" | undefined>>>;
  navigateBrowser: (url: string) => void;
  setWorkspaceOpen: React.Dispatch<React.SetStateAction<boolean>>;
};
export function createTranscriptActions({
  activeChatId, activeChatIdRef,
  messagesScrollRef, quoteHighlightCleanup, stickToBottomRef, userDetachedFromBottomRef,
  userScrollInputRef, setShowScrollDown, programmaticScrollRef, programmaticUntilRef,
  expandedUserMessages, setFullyExpandedUserMessages, setExpandedUserMessages, models,
  activeChatIsRunning, latestAssistantMessage, setActiveDiff, browserEnabled, setWorkspaceTab,
  navigateBrowser, setWorkspaceOpen,
}: createTranscriptActionsBindings) {

  function jumpToChatQuote(button: HTMLElement, text: string) {
    const scroller = messagesScrollRef.current;
    const quotingMessage = button.closest<HTMLElement>("[data-message-id]");
    quoteHighlightCleanup.current?.();
    quoteHighlightCleanup.current = null;
    const found = scroller && quotingMessage && locateChatQuote(scroller, quotingMessage, text);
    if (!scroller || !found) {
      toast.info("The quoted text is not loaded or has more than one matching reply.");
      return;
    }
    quoteHighlightCleanup.current = markChatQuote(scroller, found);
  }

  function scrollMessagesToBottom() {
    stickToBottomRef.current = true;
    userDetachedFromBottomRef.current = false;
    userScrollInputRef.current = false;
    setShowScrollDown(false);
    const el = messagesScrollRef.current;
    if (!el) return;
    programmaticScrollRef.current = true;
    programmaticUntilRef.current = performance.now() + 400;
    el.scrollTo({
      top: el.scrollHeight,
      behavior: "smooth",
    });
    window.setTimeout(() => {
      programmaticScrollRef.current = false;
    }, 400);
  }
  function expandUserMessage(messageId: string) {
    const setExpanded = expandedUserMessages.has(messageId) ? setFullyExpandedUserMessages : setExpandedUserMessages;
    setExpanded(current => new Set(current).add(messageId));
  }

  function transcriptModelLabel(id: string): string {
    return modelForSelection(models, id)?.displayName || parseModelKey(id).modelId || id;
  }

  function isResearchRunning(runId: string): boolean {
    return activeChatIsRunning && Boolean(latestAssistantMessage?.tools?.some(tool => researchProgressFromTool(tool)?.runId === runId));
  }

  function openTranscriptDiff(tool: ToolCallData, messageId: string) {
    const baseDiff: ActiveDiff = {
      name: tool.name,
      path: tool.path,
      detail: tool.detail,
      input: tool.input,
      diff: tool.diff,
    };
    setActiveDiff(baseDiff);
    if (
      !activeChatId ||
      tool.diff?.before !== undefined ||
      tool.diff?.after !== undefined
    ) return;
    void (async () => {
      try {
        const response = await fetch(
          `/api/chats/${encodeURIComponent(activeChatId)}/tool-diff?messageId=${encodeURIComponent(messageId)}&toolId=${encodeURIComponent(tool.id)}`,
          { cache: "no-store" },
        );
        if (!response.ok) return;
        const payload = await response.json() as {
          diff?: ToolPart["diff"] & { path?: string };
        };
        if (!payload.diff) return;
        setActiveDiff((current) =>
          current?.name === tool.name && current.path === tool.path
            ? {
                ...current,
                path: current.path || payload.diff?.path,
                diff: { ...(current.diff ?? {}), ...payload.diff },
              }
            : current,
        );
      } catch {
        // The compact transcript is still usable if a legacy diff has no snapshot.
      }
    })();
  }

  function openTranscriptWorkspace(tool: ToolCallData, savedWorkspaceId?: string) {
    if (activeChatId !== activeChatIdRef.current) return;
    if (tool.kind === "browser") {
      if (!browserEnabled) return;
      setWorkspaceTab("browser");
      navigateBrowser(tool.result?.match(/https?:\/\/[^\s"'`]+/)?.[0] || "");
      setWorkspaceOpen(true);
      return;
    }
    if (tool.kind !== "plan" && tool.kind !== "canvas") return;
    const previewId = savedWorkspaceId ?? workspaceIdFromLink(
      (tool.kind === "canvas"
        ? canvasFromToolPayload(tool.input, tool.result, tool.detail)
        : planFromToolPayload(tool.input, tool.result, tool.detail))?.workspaceLink,
      tool.kind,
    );
    if (!previewId) {
      toast.error("This workspace has no saved link.");
      return;
    }
    window.dispatchEvent(new CustomEvent("ai-chat:open-workspace", {
      detail: { type: tool.kind, id: previewId },
    }));
  }
  return { jumpToChatQuote, scrollMessagesToBottom, expandUserMessage, transcriptModelLabel, isResearchRunning, openTranscriptDiff, openTranscriptWorkspace };
}

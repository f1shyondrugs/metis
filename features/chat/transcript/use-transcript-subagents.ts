"use client";
import { useMemo } from "react";
import type { Msg, ToolPart, ToolMsgPart } from "@/shared/contracts/chat-client";
import { partsFromFlat } from "@/features/chat/transcript/chat-message-parts";
import { latestPreparingTool } from "@/shared/contracts/tool-preparation";
import { isToolRunning } from "@/shared/contracts/tool-call-display";
import { dedupeChatBarSubagents, isBarSubagentLive, isChatBarSubagent, isSidebarSubagentTrace, subagentWaitActivity } from "@/shared/contracts/subagent-bar";
import type { ActiveSubagent } from "@/features/chat/transcript/active-tool-state";

type TranscriptSubagentInputs = {
  messages: Msg[];
  activeSubagent: ActiveSubagent | null;
  childRunByChatId: Record<string, string>;
};

export function useTranscriptSubagents({ messages, activeSubagent, childRunByChatId }: TranscriptSubagentInputs) {
  const toolOutputs = useMemo(() => messages.flatMap((message) =>
    (message.parts ?? partsFromFlat(message))
      .filter((part): part is ToolMsgPart => part.type === "tool")
      .filter((part) => part.kind === "shell" || part.kind === "read" || part.kind === "edit"),
  ), [messages]);
  const latestAssistantMessage = useMemo(() => [...messages].reverse().find((message) => message.role === "assistant"), [messages]);
  const subagentOutputs = useMemo(() => dedupeChatBarSubagents(
    messages.flatMap((message) =>
      (message.parts ?? partsFromFlat(message))
        .filter((part): part is ToolMsgPart => part.type === "tool")
        .filter((part) => isChatBarSubagent(part))
        .map((part) => ({
          ...part,
          sourceMessageCreatedAt: message.createdAt,
          sourceMessageIsLatestAssistant: message.id === latestAssistantMessage?.id,
        })),
    ),
  ), [messages, latestAssistantMessage?.id]);
  const isStaleHistoricalSubagent = (tool: Pick<ToolPart, "sourceMessageCreatedAt" | "sourceMessageIsLatestAssistant">) => {
    const createdAt = Date.parse(tool.sourceMessageCreatedAt || "");
    return !tool.sourceMessageIsLatestAssistant && Number.isFinite(createdAt) && Date.now() - createdAt > 15 * 60_000;
  };
  const isLiveTool = (tool: Pick<ToolPart, "status" | "result" | "sourceMessageCreatedAt" | "sourceMessageIsLatestAssistant">) =>
    isToolRunning(tool.status) && tool.result === undefined && !isStaleHistoricalSubagent(tool);
  const runningSubagents = subagentOutputs.filter((tool) =>
    isBarSubagentLive(tool, childRunByChatId[tool.subagent?.chatId || ""], isToolRunning),
  );
  const latestAssistantPreparingTool = useMemo(() => latestPreparingTool(
    (latestAssistantMessage?.parts ?? (latestAssistantMessage ? partsFromFlat(latestAssistantMessage) : []))
      .filter((part): part is ToolMsgPart => part.type === "tool"),
  ), [latestAssistantMessage]);
  // The parent agent can sit in a blocking wait for its sub-chats; say so
  // instead of showing an anonymous running tool that looks stuck.
  const latestAssistantSubagentWait = useMemo(() => subagentWaitActivity(
    (latestAssistantMessage?.parts ?? (latestAssistantMessage ? partsFromFlat(latestAssistantMessage) : []))
      .filter((part): part is ToolMsgPart => part.type === "tool"),
    subagentOutputs,
    isToolRunning,
  ), [latestAssistantMessage, subagentOutputs]);
  const latestAssistantHasRunningTool = Boolean(
    latestAssistantMessage &&
      (latestAssistantMessage.parts ?? partsFromFlat(latestAssistantMessage))
        .some((part) => part.type === "tool" && isLiveTool(part)),
  );
  const chatBarSubagents = subagentOutputs.filter((tool) => {
    if (!isSidebarSubagentTrace(tool)) return false;
    if (isBarSubagentLive(tool, undefined, isToolRunning)) return true;
    const status = String(tool.status || "").toLowerCase();
    return status === "completed" || status === "complete" || status === "success" || status === "failed" || status === "error" || status === "cancelled";
  });
  const selectedSubagent = activeSubagent
    ? subagentOutputs.find((tool) => tool.id === activeSubagent.id ||
        (activeSubagent.subagent?.chatId && tool.subagent?.chatId === activeSubagent.subagent.chatId)) ?? activeSubagent
    : null;
  const childChatIds = [...new Set(subagentOutputs.map((tool) => tool.subagent?.chatId).filter((id): id is string => Boolean(id)))].join(",");

  return {
    latestAssistantMessage, subagentOutputs, runningSubagents, latestAssistantPreparingTool,
    latestAssistantSubagentWait, latestAssistantHasRunningTool, chatBarSubagents, selectedSubagent, childChatIds,
  };
}

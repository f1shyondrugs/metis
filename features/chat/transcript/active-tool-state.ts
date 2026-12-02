"use client";
import dynamic from "next/dynamic";
import { type ToolCallData } from "@/features/chat/transcript/tool-call-chip";
import type { ToolPart } from "@/shared/contracts/chat-client";


export const SubagentChatView = dynamic(() => import("@/features/chat/transcript/subagent-chat-view").then((mod) => mod.SubagentChatView));

export type ActiveSubagent = ToolPart | ToolCallData;

export type ActiveRawTool = ToolPart | ToolCallData;

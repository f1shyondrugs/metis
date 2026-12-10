"use client";
import { type ToolCallData } from "@/features/chat/transcript/tool-call-chip";
import type { ToolPart } from "@/shared/contracts/chat-client";



export type ActiveSubagent = ToolPart | ToolCallData;

export type ActiveRawTool = ToolPart | ToolCallData;

"use client";
import type { TranscriptReadingAnchor } from "@/features/chat/session/chat-scroll";
import { researchTracks } from "@/features/chat/transcript/research-progress";
import { useCallback, useMemo, useRef, useState } from "react";
import { projectChatTranscript } from "@/features/chat/run/chat-program-events";
import { projectQuestionTranscript } from "@/features/chat/transcript/question-transcript";
import { type ChatContextUsage } from "@/shared/model-picker/chat-context-usage";
import type { Msg, ChatPage } from "@/shared/contracts/chat-client";
import type { ActiveDiff } from "@/features/chat/transcript/transcript-surfaces";
import { ActiveRawTool } from "@/features/chat/transcript/active-tool-state";

export function useTranscriptState() {
  const [messages, setMessages] = useState<Msg[]>([]);
  // Keep durable telemetry separate from SSE messages and the disk snapshot cache.
  const [durableContext, setDurableContext] = useState<{ chatId: string; revision: number; usage: ChatContextUsage }>();
  const applyContextUsage = useCallback((chatId: string, page: ChatPage) => {
    if (page.pageRevision === undefined || !page.contextUsage) return;
    const snapshot = { chatId, revision: page.pageRevision, usage: page.contextUsage };
    setDurableContext((current) => current?.chatId === chatId && current.revision > snapshot.revision
      ? current : snapshot);
  }, []);
  const projectedTranscript = useMemo(() => projectChatTranscript(projectQuestionTranscript(messages)), [messages]);
  const researchTrackByTool = useMemo(() => researchTracks(messages), [messages]);
  const [expandedUserMessages, setExpandedUserMessages] = useState<Set<string>>(new Set());
  const [fullyExpandedUserMessages, setFullyExpandedUserMessages] = useState<Set<string>>(new Set());
  const [replyModifierHeld, setReplyModifierHeld] = useState(false);
  const [messageOffset, setMessageOffset] = useState(0);
  const [hasEarlierMessages, setHasEarlierMessages] = useState(false);
  const [loadingEarlierMessages, setLoadingEarlierMessages] = useState(false);
  const [earlierMessagesError, setEarlierMessagesError] = useState(false);
  const earlierMessagesRequestRef = useRef<AbortController | null>(null);
  const earlierMessagesSentinelRef = useRef<HTMLDivElement>(null);
  const earlierMessagesAnchorRef = useRef<TranscriptReadingAnchor | null>(null);
  const [activeDiff, setActiveDiff] = useState<ActiveDiff | null>(null);
  const [activeRawTool, setActiveRawTool] = useState<ActiveRawTool | null>(null);
  const [showScrollDown, setShowScrollDown] = useState(false);
  const [highlightedMessageId, setHighlightedMessageId] = useState<string | null>(null);
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [findMatchCount, setFindMatchCount] = useState(0);
  const [findMatchIndex, setFindMatchIndex] = useState(0);
  const findInputRef = useRef<HTMLInputElement>(null);

  const bottomRef = useRef<HTMLDivElement>(null);
  const messagesScrollRef = useRef<HTMLDivElement>(null);
  const quoteHighlightCleanup = useRef<(() => void) | null>(null);
  const stickToBottomRef = useRef(true);
  const programmaticScrollRef = useRef(false);
  const programmaticUntilRef = useRef(0);
  const userDetachedFromBottomRef = useRef(false);
  const expandFromBottomRef = useRef(0);
  const transcriptWasPinnedRef = useRef(true);
  const userScrollInputRef = useRef(false);
  const userScrollInputTimerRef = useRef<number | null>(null);
  const lastMessageScrollTopRef = useRef(0);
  const enteringChatRef = useRef(false);
  const editTextareaRef = useRef<HTMLTextAreaElement>(null);
  return {
    messages, setMessages, durableContext, setDurableContext, applyContextUsage, projectedTranscript,
    researchTrackByTool, expandedUserMessages, setExpandedUserMessages, fullyExpandedUserMessages,
    setFullyExpandedUserMessages, replyModifierHeld, setReplyModifierHeld, messageOffset,
    setMessageOffset, hasEarlierMessages, setHasEarlierMessages, loadingEarlierMessages,
    setLoadingEarlierMessages, earlierMessagesError, setEarlierMessagesError, earlierMessagesRequestRef,
    earlierMessagesSentinelRef, earlierMessagesAnchorRef, activeDiff, setActiveDiff, activeRawTool,
    setActiveRawTool, showScrollDown, setShowScrollDown, highlightedMessageId, setHighlightedMessageId,
    findOpen, setFindOpen, findQuery, setFindQuery, findMatchCount, setFindMatchCount, findMatchIndex,
    setFindMatchIndex, findInputRef, bottomRef, messagesScrollRef, quoteHighlightCleanup,
    stickToBottomRef, programmaticScrollRef, programmaticUntilRef, userDetachedFromBottomRef,
    expandFromBottomRef, transcriptWasPinnedRef, userScrollInputRef, userScrollInputTimerRef,
    lastMessageScrollTopRef, enteringChatRef, editTextareaRef,
  };
}

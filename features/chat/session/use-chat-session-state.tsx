"use client";
import { useRef, useState } from "react";
import { createChatRefreshQueue } from "@/features/chat/queue/chat-refresh-queue";
import { BoundedChatSnapshotCache } from "@/features/chat/session/client-chat-cache";
import type { ChatSnapshot } from "@/shared/contracts/chat-client";


export function useChatSessionState() {

  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [chatTitle, setChatTitle] = useState("New chat");

  const [incognito, setIncognito] = useState(false);
  const [activeChatIncognito, setActiveChatIncognito] = useState(false);
  const [loadingChatId, setLoadingChatId] = useState<string | null>(null);
  const [agentId, setAgentId] = useState<string | undefined>();
  const [paneKey, setPaneKey] = useState(0);
  const activeChatIdRef = useRef<string | null>(null);
  const chatCacheRef = useRef<Map<string, ChatSnapshot>>(
    new BoundedChatSnapshotCache(() => activeChatIdRef.current ? [activeChatIdRef.current] : []),
  );
  const loadedChatIdsRef = useRef<Set<string>>(new Set());
  const serverSnapshotVersionRef = useRef<Map<string, string>>(new Map());
  const chatRefreshQueueRef = useRef(createChatRefreshQueue());
  const chatRefreshEtagRef = useRef(new Map<string,string>());
  const liveModelSnapshotRef = useRef(0);
  const chatLoadRequestRef = useRef(0);
  const chatLoadAbortRef = useRef<AbortController | null>(null);
  const seenChatUpdatedAtRef = useRef<Map<string, string>>(new Map());
  return {
    activeChatId, setActiveChatId, chatTitle, setChatTitle, incognito, setIncognito,
    activeChatIncognito, setActiveChatIncognito, loadingChatId, setLoadingChatId, agentId, setAgentId,
    paneKey, setPaneKey, activeChatIdRef, chatCacheRef, loadedChatIdsRef, serverSnapshotVersionRef,
    chatRefreshQueueRef, chatRefreshEtagRef, liveModelSnapshotRef, chatLoadRequestRef, chatLoadAbortRef,
    seenChatUpdatedAtRef,
  };
}

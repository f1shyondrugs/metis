"use client";

import { useCallback, useRef, type RefObject } from "react";
import type { ChatPage, ChatSnapshot } from "@/shared/contracts/chat-client";
import type { createChatModelSettingsQueue } from "./chat-model-settings";
import { projectChatPage, readChatPage, storedChatPageModelId } from "./chat-page-reader";
import { readClientChatSnapshot, writeClientChatSnapshot } from "./client-chat-cache";

type PrefetchState = {
  scope: string;
  activeChat: RefObject<string | null>;
  cache: RefObject<Map<string, ChatSnapshot>>;
  modelSettings: RefObject<ReturnType<typeof createChatModelSettingsQueue> | null>;
};

/** Prefetch is opportunistic and never takes ownership of the visible chat. */
export function useChatPrefetch({ scope, activeChat, cache, modelSettings }: PrefetchState) {
  const inFlight = useRef(new Set<string>());
  return useCallback(async (id: string) => {
    if (!id || activeChat.current === id || cache.current.has(id) || inFlight.current.has(id)) return;
    inFlight.current.add(id);
    const modelReadRevision = modelSettings.current!.revision(id);
    try {
      const diskCached = await readClientChatSnapshot<ChatSnapshot>(scope, id);
      if (diskCached?.messages?.length) {
        const selection = modelSettings.current!.resolve(id, {
          modelId: diskCached.modelId,
          modelParams: diskCached.modelParams ?? [],
        }, modelReadRevision);
        cache.current.set(id, { ...diskCached, ...selection });
        return;
      }
      const res = await readChatPage(id);
      if (!res.ok || activeChat.current === id) return;
      const data = (await res.json()) as ChatPage;
      const snap = projectChatPage(data, modelSettings.current!.resolve(id, {
        modelId: storedChatPageModelId(data),
        modelParams: Array.isArray(data.chat.modelParams) ? data.chat.modelParams : [],
      }, modelReadRevision));
      if (snap.incognito) return;
      cache.current.set(id, snap);
      void writeClientChatSnapshot(scope, id, snap);
    } catch {
      // The foreground loader remains the fallback.
    } finally {
      inFlight.current.delete(id);
    }
  }, [scope, activeChat, cache, modelSettings]);
}

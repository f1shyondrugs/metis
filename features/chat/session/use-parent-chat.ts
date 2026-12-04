"use client";

import { useEffect, useState } from "react";
import type { ChatIndexEntry } from "@/server/db/store";

export type ParentChat = { id: string; title: string };

/** Use the live sidebar projection; deep links and out-of-scope parents use a small authorized read. */
export function useParentChat(chats: ChatIndexEntry[], activeId: string | null, ownerId?: string): ParentChat | null {
  const child = ownerId && activeId ? chats.find(chat => chat.id === activeId && chat.ownerId === ownerId) : undefined;
  const parent = child?.parentChatId ? chats.find(chat => chat.id === child.parentChatId && chat.ownerId === ownerId) : undefined;
  const missing = ownerId && activeId && !parent && (!child || child.parentChatId) ? activeId : null;
  const [lookup, setLookup] = useState<{ ownerId: string; childId: string; parent: ParentChat | null } | null>(null);
  useEffect(() => {
    if (!ownerId || !missing) return;
    const controller = new AbortController();
    void fetch(`/api/chats/${encodeURIComponent(missing)}?parent=true`, { cache: "no-store", signal: controller.signal })
      .then(async response => {
        if (!response.ok) return;
        const { parentChat } = await response.json() as { parentChat?: ParentChat | null };
        if (!controller.signal.aborted) setLookup({ ownerId, childId: missing, parent: parentChat ?? null });
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [ownerId, missing, child?.parentChatId]);
  if (parent) return { id: parent.id, title: parent.title };
  return missing && lookup?.childId === missing && lookup.ownerId === ownerId ? lookup.parent : null;
}

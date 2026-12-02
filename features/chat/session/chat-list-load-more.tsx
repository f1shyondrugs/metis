"use client";

import { useEffect, useRef } from "react";
import { LoaderCircle } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { isNearChatListEnd } from "@/features/chat/session/chat-list-pagination";

export function ChatListLoadMore({ hasMore, loading, busy, error, onLoadMore, onRetry }: {
  hasMore: boolean;
  loading: boolean;
  busy: boolean;
  error: string;
  onLoadMore: () => void;
  onRetry: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const scroll = ref.current?.closest(".metis-sidebar-scroll");
    if (!scroll || !hasMore || busy || error) return;
    const onScroll = () => { if (isNearChatListEnd(scroll)) onLoadMore(); };
    scroll.addEventListener("scroll", onScroll, { passive: true });
    return () => scroll.removeEventListener("scroll", onScroll);
  }, [hasMore, busy, error, onLoadMore]);
  if (!hasMore && !loading && !error) return null;
  return <div ref={ref} className="px-2 py-2 text-center">
    {error ? <div role="alert" className="text-xs text-destructive">
      <p>{error}</p>
      <Button variant="ghost" size="sm" onClick={onRetry}>Retry loading chats</Button>
    </div> : loading ? <div role="status" aria-label="Loading more chats" className="flex items-center justify-center gap-2 text-xs text-muted-foreground">
      <LoaderCircle className="size-3.5 animate-spin" />Loading chats…
    </div> : <Button variant="ghost" size="sm" disabled={busy} onClick={onLoadMore}>Load more chats</Button>}
  </div>;
}

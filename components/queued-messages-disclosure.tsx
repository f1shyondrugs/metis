"use client";

import { useId, useState, type ReactNode } from "react";
import { ActivityDisclosureTrigger } from "@/components/activity-disclosure-trigger";

export function QueuedMessagesDisclosure({ count, children }: { count: number; children: ReactNode }) {
  const [expanded, setExpanded] = useState(true);
  const controls = useId();
  return <section aria-label="Message queue" className="min-w-0 space-y-1">
    <ActivityDisclosureTrigger expanded={expanded} controls={controls} onClick={() => setExpanded(value => !value)}>
      <span className="min-w-0 truncate">Queue · {count} {count === 1 ? "message" : "messages"}</span>
    </ActivityDisclosureTrigger>
    <div id={controls} hidden={!expanded}>{expanded ? children : null}</div>
  </section>;
}

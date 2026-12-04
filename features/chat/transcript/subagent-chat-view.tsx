"use client";

import { ArrowLeft, LoaderCircle } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { RunStatus } from "@/features/chat/run/run-status";
import type { ToolPart } from "@/server/db/store";
import { loadToolPayload } from "@/shared/references/tool-result-client";
import { Button } from "@/shared/ui/button";
import { cn } from "@/shared/ui/utils";
import { Markdown } from "@/shared/editor/markdown";
import { ToolCallGroup } from "@/features/chat/transcript/tool-call-chip";
import { ThinkingBlock } from "@/shared/editor/thinking-block";
import { stripTranscriptDump, transcriptFromToolPart } from "@/shared/contracts/agent-transcript";

type Props = { tool: ToolPart; onBack: () => void; sidebarWidth?: number };

/** Provider-native subagents have an activity trace, not a Metis chat ID. */
export function SubagentChatView({ tool, onBack, sidebarWidth = 0 }: Props) {
  const payloadUrl = tool.inputUrl || tool.resultUrl;
  const [detail, setDetail] = useState<{ url: string; tool?: ToolPart }>();
  const [leaving, setLeaving] = useState(false);
  const [historyLimit, setHistoryLimit] = useState(24);
  const onBackRef = useRef(onBack);
  onBackRef.current = onBack;
  const toolRef = useRef(tool);
  toolRef.current = tool;

  useEffect(() => {
    if (!payloadUrl) return;
    const controller = new AbortController();
    void loadToolPayload(payloadUrl, controller.signal).then(result => {
      if (!controller.signal.aborted) setDetail({ url: payloadUrl, tool: { ...toolRef.current, ...result } });
    }).catch(() => {
      if (!controller.signal.aborted) setDetail({ url: payloadUrl });
    });
    return () => controller.abort();
  }, [payloadUrl]);

  useEffect(() => {
    if (!leaving) return;
    const timer = window.setTimeout(() => onBackRef.current(), 200);
    return () => window.clearTimeout(timer);
  }, [leaving]);

  const loading = Boolean(payloadUrl && detail?.url !== payloadUrl);
  const error = Boolean(payloadUrl && detail?.url === payloadUrl && !detail?.tool);
  const displayedTool = detail?.url === payloadUrl && detail?.tool ? detail.tool : tool;
  const title = displayedTool.subagent?.title || displayedTool.subagent?.prompt || "Subagent";
  const transcript = transcriptFromToolPart(displayedTool as Parameters<typeof transcriptFromToolPart>[0]);
  const prompt = stripTranscriptDump(displayedTool.subagent?.prompt || displayedTool.input || "");
  const status = displayedTool.status === "running" ? "Running" : displayedTool.status;

  return (
    <section aria-label="Subagent activity"
      className={cn(
        "fixed inset-y-0 right-0 z-50 flex min-h-0 w-full flex-col bg-background duration-200 md:w-[calc(100%-var(--subagent-sidebar-width))]",
        leaving
          ? "pointer-events-none animate-out fade-out slide-out-to-right-2 fill-mode-forwards"
          : "animate-in fade-in slide-in-from-right-2",
      )}
      style={{ "--subagent-sidebar-width": `${sidebarWidth}px` } as CSSProperties}>
      <header className="flex h-12 shrink-0 items-center gap-2 border-b border-border/55 bg-background px-3 md:px-4">
        <Button type="button" variant="ghost" size="icon" className="size-8 max-md:min-h-11 max-md:min-w-11"
          onClick={() => setLeaving(true)} aria-label="Back to chat" title="Back to chat">
          <ArrowLeft className="size-4" />
        </Button>
        <p className="min-w-0 flex-1 truncate text-sm font-medium text-foreground" title={title}>{title}</p>
        <RunStatus status={displayedTool.status} label={status} className="shrink-0 text-xs text-muted-foreground" />
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {loading ? (
          <div className="flex h-full items-center justify-center gap-3 text-sm text-muted-foreground" role="status">
            <LoaderCircle className="size-5 animate-spin" /> Loading activity…
          </div>
        ) : (
          <div className="mx-auto w-full max-w-2xl space-y-6 p-4 sm:px-6">
            {prompt && <p className="whitespace-pre-wrap break-words rounded-xl bg-secondary/70 p-3">{prompt}</p>}
            {error && <p role="alert" className="text-sm text-destructive">Could not load activity.</p>}
            {transcript.parts.length > historyLimit && (
              <button type="button" className="text-xs text-muted-foreground underline" onClick={() => setHistoryLimit(value => value + 24)}>
                Load earlier activity
              </button>
            )}
            {transcript.parts.slice(-historyLimit).map((part, index) => {
              if (part.type === "thinking") return <ThinkingBlock key={index} text={part.text} done={status !== "Running"} />;
              if (part.type === "tool") return <ToolCallGroup key={index} tools={[part.tool]} autoExpand={false} />;
              const message = stripTranscriptDump(part.text);
              return part.role.toLowerCase().includes("assistant")
                ? <Markdown key={index} content={message} />
                : <p key={index} className="whitespace-pre-wrap break-words">{message}</p>;
            })}
            {!error && transcript.parts.length === 0 && <p className="text-sm text-muted-foreground">{tool.detail || "No activity yet."}</p>}
          </div>
        )}
      </div>
    </section>
  );
}

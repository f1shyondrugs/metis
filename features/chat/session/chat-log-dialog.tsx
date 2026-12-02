"use client";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { formatCompletedAt } from "@/features/chat/transcript/transcript-surfaces";


type ChatLogDialogProps = {
  chatLogsOpen: boolean;
  setChatLogsOpen: React.Dispatch<React.SetStateAction<boolean>>;
  setChatLogsChatId: React.Dispatch<React.SetStateAction<string | null>>;
  chatLogsChatId: string | null;
  chatLogsCategory: "all" | import("@/server/chats/chat-logs").ChatLogCategory;
  setChatLogsCategory: React.Dispatch<React.SetStateAction<"all" | import("@/server/chats/chat-logs").ChatLogCategory>>;
  chatLogsLoading: boolean;
  chatLogs: import("@/server/chats/chat-logs").ChatLogEntry[];
};

export function ChatLogDialog({ chatLogsOpen, setChatLogsOpen, setChatLogsChatId, chatLogsChatId, chatLogsCategory, setChatLogsCategory, chatLogsLoading, chatLogs }: ChatLogDialogProps) {
  return (
      <Dialog
        open={chatLogsOpen}
        onOpenChange={(open) => {
          setChatLogsOpen(open);
          if (!open) setChatLogsChatId(null);
        }}
      >
        <DialogContent className="flex h-[min(52rem,calc(100dvh-1rem))] max-w-6xl flex-col gap-0 overflow-hidden p-0">
          <DialogHeader className="shrink-0 border-b border-border px-6 py-5 pr-14">
            <DialogTitle>Chat logs</DialogTitle>
            <p className="text-xs text-muted-foreground">
              Prompts, responses, tool calls, workspaces, statuses, and errors
              {chatLogsChatId ? ` · ${chatLogsChatId}` : ""}
            </p>
          </DialogHeader>
          <div className="flex shrink-0 gap-1 overflow-x-auto border-b border-border bg-muted/20 px-4 py-3">
            {(["all", "prompt", "response", "stream", "tool", "workspace", "status", "error", "system"] as const).map((category) => (
              <Button
                key={category}
                type="button"
                size="sm"
                variant={chatLogsCategory === category ? "default" : "ghost"}
                className="h-8 shrink-0 rounded-full px-3 text-xs capitalize"
                onClick={() => setChatLogsCategory(category)}
              >
                {category === "all" ? "All" : `${category}s`}
              </Button>
            ))}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-4">
            {chatLogsLoading ? (
              <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                Loading logs…
              </div>
            ) : chatLogs.length === 0 ? (
              <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                No logs recorded for this chat.
              </div>
            ) : (
              <div className="space-y-2">
                {[...chatLogs]
                  .reverse()
                  .filter((entry) => chatLogsCategory === "all" || entry.category === chatLogsCategory)
                  .map((entry) => (
                    <article key={entry.id} className="rounded-lg border border-border/60 bg-card/40 p-3">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] uppercase tracking-wide text-muted-foreground">
                        <span className="font-semibold text-foreground">{entry.category}</span>
                        <span>{entry.title}</span>
                        <span>{formatCompletedAt(entry.timestamp)}</span>
                        {entry.jobId ? <span className="font-mono">{entry.jobId}</span> : null}
                      </div>
                      <pre className="mt-2 whitespace-pre-wrap break-words font-mono text-xs leading-5 text-foreground/90">
                        {entry.content || "—"}
                      </pre>
                      {entry.metadata !== undefined ? (
                        <details className="mt-2">
                          <summary className="cursor-pointer text-[10px] text-muted-foreground">
                            Raw metadata
                          </summary>
                          <pre className="mt-2 max-h-64 overflow-auto rounded bg-muted/30 p-2 font-mono text-[10px] leading-4 text-muted-foreground">
                            {JSON.stringify(entry.metadata, null, 2)}
                          </pre>
                        </details>
                      ) : null}
                    </article>
                  ))}
              </div>
            )}
          </div>
        </DialogContent>
      </Dialog>
  );
}

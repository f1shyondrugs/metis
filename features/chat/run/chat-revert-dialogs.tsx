"use client";
import { Undo2 } from "lucide-react";
import { ToolCallGroup } from "@/features/chat/transcript/tool-call-chip";
import { Button } from "@/shared/ui/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog";
import { formatToolPayload } from "@/features/chat/transcript/transcript-surfaces";


type ChatRevertDialogsProps = {
  manualCleanupTools: import("@/shared/contracts/chat-client").ToolPart[];
  setManualCleanupTools: React.Dispatch<React.SetStateAction<import("@/shared/contracts/chat-client").ToolPart[]>>;
  remoteHostnames: Record<string, string>;
  revertTarget: import("@/shared/contracts/chat-client").Msg | null;
  reverting: boolean;
  setRevertTarget: React.Dispatch<React.SetStateAction<import("@/shared/contracts/chat-client").Msg | null>>;
  confirmRevert: () => Promise<void>;
};

export function ChatRevertDialogs({ manualCleanupTools, setManualCleanupTools, remoteHostnames, revertTarget, reverting, setRevertTarget, confirmRevert }: ChatRevertDialogsProps) {
  return (
    <>
      <Dialog
        open={manualCleanupTools.length > 0}
        onOpenChange={(open) => !open && setManualCleanupTools([])}
      >
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Tool calls needing manual cleanup</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            These external actions could not be reverted automatically. Review the
            request sent by the agent and the response returned by each tool.
          </p>
          <ul className="flex max-h-[65vh] flex-col gap-3 overflow-y-auto rounded-lg border border-border/60 bg-muted/20 p-3 text-sm">
            {manualCleanupTools.map((tool, index) => (
              <li key={`${tool.id}-${index}`} className="min-w-0 rounded-md border border-border/60 bg-background/50 p-3">
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                  <span className="break-words font-medium text-foreground">{tool.name}</span>
                  <span className="text-xs text-muted-foreground">({tool.status})</span>
                  {tool.kind ? <span className="text-xs text-muted-foreground">· {tool.kind}</span> : null}
                </div>
                <div className="-mx-1 mt-1">
                  <ToolCallGroup tools={[tool]} autoExpand={false} hostnames={remoteHostnames} />
                </div>
                <div className="mt-2 grid gap-2">
                  <div>
                    <p className="mb-1 text-xs font-medium text-muted-foreground">Agent request</p>
                    <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded bg-muted/30 p-2 font-mono text-[11px] leading-4 text-foreground/85">
                      {formatToolPayload(tool.input)}
                    </pre>
                  </div>
                  <div>
                    <p className="mb-1 text-xs font-medium text-muted-foreground">Tool response</p>
                    <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded bg-muted/30 p-2 font-mono text-[11px] leading-4 text-foreground/85">
                      {formatToolPayload(tool.result)}
                    </pre>
                  </div>
                </div>
                {tool.detail || tool.path || tool.subagent || tool.todos ? (
                  <details className="mt-2">
                    <summary className="cursor-pointer text-xs text-muted-foreground hover:text-foreground">
                      Additional details
                    </summary>
                    <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded bg-muted/30 p-2 font-mono text-[11px] leading-4 text-foreground/85">
                      {JSON.stringify({
                        id: tool.id,
                        detail: tool.detail,
                        path: tool.path,
                        todos: tool.todos,
                        subagent: tool.subagent,
                      }, null, 2)}
                    </pre>
                  </details>
                ) : null}
              </li>
            ))}
          </ul>
          <DialogFooter>
            <Button variant="outline" onClick={() => setManualCleanupTools([])}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(revertTarget)}
        onOpenChange={(open) => !open && !reverting && setRevertTarget(null)}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Revert this message and open it for editing?</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            File changes with captured snapshots are reverted, including writes and
            deletions. Shell commands and other external actions cannot always be
            undone and may require manual cleanup. Everything after the selected user
            message will be removed from this chat, then the message will open for
            editing. You can edit
            it and resend it as a new request.
          </p>
          <DialogFooter>
            <Button
              variant="ghost"
              disabled={reverting}
              onClick={() => setRevertTarget(null)}
            >
              Cancel
            </Button>
            <Button disabled={reverting} onClick={() => void confirmRevert()}>
              <Undo2 className="size-3.5" />
              {reverting ? "Reverting…" : "Revert"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

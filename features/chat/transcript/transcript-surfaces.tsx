"use client";

import { copyText } from "@/shared/ui/copy-text";
import { toast } from "sonner";
import { CircleAlert, FileClock, LoaderCircle } from "lucide-react";
import type { ToolPart } from "@/shared/contracts/chat-client";
import { cn } from "@/shared/ui/utils";
import { Button } from "@/shared/ui/button";

export function formatCompletedAt(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat("en", { dateStyle: "short", timeStyle: "short" }).format(date);
}

export function formatMetricNumber(value: number) {
  return Math.max(0, Math.round(value)).toLocaleString("en");
}

export async function copyRawMessage(raw: string) {
  try {
    await copyText(raw);
    toast.success("Copied");
  } catch {
    toast.error("Could not copy message");
  }
}

export function formatToolPayload(value?: string) {
  if (!value) return "(none)";
  try {
    return JSON.stringify(JSON.parse(value), null, 2);
  } catch {
    return value;
  }
}

export function ErrorMessageCard({ message, onViewLogs }: { message: string; onViewLogs?: () => void }) {
  return (
    <section
      role="alert"
      className="my-3 w-full rounded-xl border border-red-500/35 bg-red-500/[0.08] p-3 shadow-sm"
    >
      <div className="flex items-start gap-2">
        <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-red-500/15 text-red-500 dark:text-red-300">
          <CircleAlert className="size-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[11px] font-medium uppercase tracking-wide text-red-600/80 dark:text-red-300/80">
            Error
          </p>
          <p className="mt-1 whitespace-pre-wrap break-words text-sm text-red-950/90 dark:text-red-100/90">
            {message}
          </p>
          {onViewLogs ? (
            <Button type="button" variant="outline" size="sm" className="mt-2" onClick={onViewLogs}>
              <FileClock className="size-3.5" aria-hidden="true" />
              View logs
            </Button>
          ) : null}
        </div>
      </div>
    </section>
  );
}

export type ActiveDiff = { name: string; path?: string; detail?: string; input?: string; diff?: ToolPart["diff"] };

export type DiffLine = {
  text: string;
  kind: "add" | "remove" | "context";
};

export function buildDiffLines(before: string, after: string): DiffLine[] {
  if (before === after) return [];
  const oldLines = before.split("\n");
  const newLines = after.split("\n");
  let start = 0;
  while (start < oldLines.length && start < newLines.length && oldLines[start] === newLines[start]) {
    start += 1;
  }
  let oldEnd = oldLines.length;
  let newEnd = newLines.length;
  while (oldEnd > start && newEnd > start && oldLines[oldEnd - 1] === newLines[newEnd - 1]) {
    oldEnd -= 1;
    newEnd -= 1;
  }

  const context = 3;
  const from = Math.max(0, start - context);
  const toOld = Math.min(oldLines.length, oldEnd + context);
  const toNew = Math.min(newLines.length, newEnd + context);
  const lines: DiffLine[] = [];
  for (let index = from; index < start; index += 1) {
    lines.push({ text: `  ${oldLines[index]}`, kind: "context" });
  }

  const maxChangedLines = 300;
  const removed = oldLines.slice(start, oldEnd);
  const added = newLines.slice(start, newEnd);
  const appendBounded = (values: string[], kind: "add" | "remove", prefix: string) => {
    if (values.length <= maxChangedLines) {
      for (const value of values) lines.push({ text: `${prefix}${value}`, kind });
      return;
    }
    const head = Math.floor(maxChangedLines * 0.6);
    const tail = maxChangedLines - head;
    for (const value of values.slice(0, head)) lines.push({ text: `${prefix}${value}`, kind });
    lines.push({ text: `  … ${values.length - maxChangedLines} changed lines omitted …`, kind: "context" });
    for (const value of values.slice(-tail)) lines.push({ text: `${prefix}${value}`, kind });
  };
  appendBounded(removed, "remove", "- ");
  appendBounded(added, "add", "+ ");

  const sharedTail = Math.min(toOld - oldEnd, toNew - newEnd);
  for (let offset = 0; offset < sharedTail; offset += 1) {
    lines.push({ text: `  ${oldLines[oldEnd + offset]}`, kind: "context" });
  }
  return lines;
}

export function DiffViewer({ active }: { active: ActiveDiff }) {
  const before = active.diff?.before ?? "";
  const after = active.diff?.after ?? "";
  const lines = buildDiffLines(before, after);
  let additions = active.diff?.additions ?? lines.filter((line) => line.kind === "add").length;
  let deletions = active.diff?.deletions ?? lines.filter((line) => line.kind === "remove").length;
  if (!additions && !deletions && active.input) {
    try {
      const parsed = JSON.parse(active.input) as {
        edits?: Array<{ oldText?: unknown; newText?: unknown }>;
        content?: unknown;
      };
      if (Array.isArray(parsed.edits)) {
        additions = parsed.edits.reduce(
          (total, edit) => total + (typeof edit.newText === "string" && edit.newText ? edit.newText.split("\n").length : 0),
          0,
        );
        deletions = parsed.edits.reduce(
          (total, edit) => total + (typeof edit.oldText === "string" && edit.oldText ? edit.oldText.split("\n").length : 0),
          0,
        );
      } else if (typeof parsed.content === "string") {
        additions = parsed.content ? parsed.content.split("\n").length : 0;
      }
    } catch {
      // Keep the snapshot-based count when the request is not JSON.
    }
  }
  return (
    <div className="min-w-0 space-y-3">
      <div>
        <p className="min-w-0 break-all font-medium">{active.path || active.name}</p>
        <p className="text-xs text-muted-foreground">
          +{additions} -{deletions}
        </p>
      </div>
      {lines.length ? (
        <pre className="w-full min-w-0 max-w-full max-h-[60vh] overflow-x-hidden overflow-y-auto whitespace-normal rounded-lg bg-muted/30 p-3 font-mono text-xs leading-5">
          {lines.map((line, index) => (
            <span
              key={`${index}-${line.text}`}
              className={cn(
                "block min-w-0 whitespace-pre-wrap break-all",
                line.kind === "add"
                  ? "text-emerald-500"
                  : line.kind === "remove"
                    ? "text-red-400"
                    : "text-muted-foreground/80",
              )}
            >
              {line.text}
            </span>
          ))}
        </pre>
      ) : (
        <p className="text-sm text-muted-foreground">
          No diff payload was provided. {active.detail || "The file path is available, but its content was not returned by the tool."}
        </p>
      )}
    </div>
  );
}

export function ChatLoadingSkeleton() {
  return (
    <div className="flex h-full min-h-[420px] items-center justify-center" role="status" aria-label="Loading chat">
      <div className="flex items-center gap-3 text-sm text-muted-foreground">
        <LoaderCircle className="size-5 animate-spin" />
        <span>Loading chat…</span>
      </div>
    </div>
  );
}

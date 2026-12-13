import { LoaderCircle, Shrink } from "lucide-react";
import type { ContextCompactionBlock } from "@/shared/contracts/tool-call-display";
import { cn } from "@/shared/ui/utils";
import { formatMetricNumber } from "./transcript-surfaces";

export function ContextCompactionRow({ event }: { event: ContextCompactionBlock }) {
  const running = event.status === "started";
  const failed = event.status === "error";
  const Icon = running ? LoaderCircle : Shrink;
  const detail = [
    typeof event.beforeTokens === "number" ? `${formatMetricNumber(event.beforeTokens)} before` : null,
    typeof event.afterTokens === "number" ? `${formatMetricNumber(event.afterTokens)} after` : null,
    typeof event.targetTokens === "number" ? `${formatMetricNumber(event.targetTokens)} target` : null,
    typeof event.removedMessages === "number" ? `${formatMetricNumber(event.removedMessages)} messages` : null,
  ].filter(Boolean).join(" · ");
  return (
    <div data-context-compaction={event.status} role="status" className="my-0.5 flex min-w-0 items-start gap-1 text-[11px] leading-5 text-muted-foreground">
      <Icon aria-hidden="true" className={cn("mt-1 size-3 shrink-0", running && "motion-safe:animate-spin", failed && "text-destructive")} />
      <div className="min-w-0 break-words">
        <span className={cn(failed && "text-destructive")}>
          {running ? "Compacting context" : failed ? "Context compaction failed" : "Context compaction"}
        </span>
        {detail ? <span className="opacity-80"> · {detail}</span> : null}
        {event.message && !running ? <span className={cn("block", !failed && "opacity-80")}>{event.message}</span> : null}
      </div>
    </div>
  );
}

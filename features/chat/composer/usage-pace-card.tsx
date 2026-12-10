import { formatResetAt } from "@/shared/domain/account/usage-display";
import type { UsagePace, UsagePaceStatus } from "@/features/account/usage-pace";
import { cn } from "@/shared/ui/utils";

const STATUS: Record<UsagePaceStatus, { title: string; dot: string }> = {
  under: { title: "Plenty of room", dot: "bg-sky-400" },
  on_track: { title: "On track", dot: "bg-emerald-400" },
  over: { title: "Using faster than your plan", dot: "bg-amber-400" },
  exhausted: { title: "Limit reached", dot: "bg-red-400" },
};

function rate(value: number) {
  return value < 10 ? value.toFixed(1) : value.toFixed(0);
}

function windowName(label: string) {
  const name = label.trim();
  return name ? name.charAt(0).toUpperCase() + name.slice(1) : "Window";
}

function outlook(pace: UsagePace) {
  const reset = formatResetAt(pace.resetsAt);
  if (pace.status === "exhausted") return reset ? `Resets in ${reset}` : "Waiting for the reset";
  if (pace.status === "over" && pace.runsOutAt) {
    const at = new Date(pace.runsOutAt).toLocaleString(undefined, { weekday: "short", hour: "2-digit", minute: "2-digit" });
    return `At this pace you run out ${at}${reset ? ` · resets in ${reset}` : ""}`;
  }
  return `At this pace ~${pace.projectedPercent}% by the reset${reset ? ` in ${reset}` : ""}`;
}

/**
 * Small pace summary for a quota window: the average so far against an even
 * spread of the plan. Deliberately quiet: a tinted card, one colored dot.
 */
export function UsagePaceCard({ pace, className }: { pace: UsagePace; className?: string }) {
  const status = STATUS[pace.status];
  const per = pace.unit === "day" ? "day" : "h";
  return (
    <div
      className={cn("rounded-lg border border-border/60 bg-muted/35 px-2.5 py-2", className)}
      role="status"
      aria-label={`${windowName(pace.label)} pace: ${status.title}`}
      data-usage-pace={pace.status}
    >
      <div className="flex items-center gap-1.5 text-[11px] font-medium text-foreground">
        <span className={cn("size-1.5 shrink-0 rounded-full", status.dot)} aria-hidden="true" />
        <span className="min-w-0 truncate">{status.title}</span>
        <span className="ml-auto shrink-0 text-[10px] font-normal text-muted-foreground">{windowName(pace.label)} pace</span>
      </div>
      <p className="mt-1 text-[10px] leading-snug text-muted-foreground">
        Ø <span className="tabular-nums text-foreground">{rate(pace.averagePerUnit)}%</span>/{per} · plan allows{" "}
        <span className="tabular-nums">{rate(pace.budgetPerUnit)}%</span>/{per}
      </p>
      <p className="text-[10px] leading-snug text-muted-foreground">{outlook(pace)}</p>
    </div>
  );
}

import { cn } from "@/shared/ui/utils";

export function SharedBrandMark({ link = false, className }: { link?: boolean; className?: string }) {
  const mark = <span aria-hidden="true" className="block size-6 shrink-0 bg-current"
    style={{ mask: "url(/favicon.svg) center / contain no-repeat", WebkitMask: "url(/favicon.svg) center / contain no-repeat" }} />;
  if (link) return <a href="https://metis.f1shy312.com/" target="_blank" rel="noopener noreferrer"
    aria-label="Metis website" className={cn("inline-flex min-h-10 shrink-0 items-center justify-center rounded-md px-2 text-foreground hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring", className)}>{mark}</a>;
  return <span aria-label="Metis" role="img" className={cn("pointer-events-none inline-flex size-9 items-center justify-center rounded-lg border border-border bg-background text-foreground shadow-sm", className)}>{mark}</span>;
}

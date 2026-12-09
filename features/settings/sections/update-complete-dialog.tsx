"use client";

import { useEffect, useState } from "react";
import { ArrowRight, CircleCheck } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/shared/ui/dialog";

type Completion = { jobId: string; from: string; to: string; changes: string };
const seenKey = "metis-update-completion-seen";

export function UpdateCompleteDialog() {
  const [completion, setCompletion] = useState<Completion | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/admin/system/update?complete=1", { cache: "no-store", signal: controller.signal })
      .then(async response => response.ok ? await response.json() as Completion | null : null)
      .then(result => {
        if (controller.signal.aborted || !result?.jobId) return;
        try {
          if (sessionStorage.getItem(seenKey) === result.jobId) return;
          sessionStorage.setItem(seenKey, result.jobId);
        } catch { /* The dialog still works if browser storage is unavailable. */ }
        setCompletion(result);
      }).catch(() => undefined);
    return () => controller.abort();
  }, []);
  if (!completion) return null;
  return (
    <Dialog open onOpenChange={open => { if (!open) setCompletion(null); }}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <CircleCheck aria-hidden className="mb-1 size-6 text-primary" />
          <DialogTitle>Update Complete</DialogTitle>
          <DialogDescription>Metis is running on the new version.</DialogDescription>
        </DialogHeader>
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3 rounded-lg border p-3">
          <div className="min-w-0"><span className="block text-xs text-muted-foreground">Previous</span><strong className="break-all">{completion.from}</strong></div>
          <ArrowRight aria-hidden className="size-4 text-muted-foreground" />
          <div className="min-w-0"><span className="block text-xs text-muted-foreground">Installed</span><strong className="break-all">{completion.to}</strong></div>
        </div>
        <section className="min-w-0 space-y-2" aria-label="Release changes">
          <h3 className="text-sm font-medium">What’s new</h3>
          {completion.changes ? <pre tabIndex={0} className="max-h-[min(42dvh,20rem)] overflow-auto whitespace-pre-wrap break-words rounded-lg border p-3 font-sans text-sm leading-6">{completion.changes}</pre> :
            <p className="text-sm text-muted-foreground">No release notes are available for this build.</p>}
        </section>
        <DialogFooter><Button className="min-h-11" onClick={() => setCompletion(null)}>Done</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

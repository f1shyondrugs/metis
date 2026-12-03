"use client";

import { useRef, useState, type ReactNode } from "react";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/shared/ui/dialog";
import { localChatTranscriptMaxBytes, parseLocalChatTranscript, type PortableChatTranscript } from "@/features/chat/session/chat-transcript";

export function ChatTranscriptImport({ onImported, renderTrigger }: { onImported: (chatId: string) => void; renderTrigger: (open: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const [document, setDocument] = useState<PortableChatTranscript | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const reading = useRef(0);

  function toggle(next: boolean) {
    if (inFlight.current) return;
    reading.current++;
    setDocument(null);
    setError("");
    setOpen(next);
  }

  async function read(file: File | undefined) {
    const request = ++reading.current;
    setDocument(null);
    setError("");
    if (!file) return;
    const limit = localChatTranscriptMaxBytes(file.name);
    if (!limit) { setError("Choose Metis or Claude Code .json, or Codex or Cursor CLI .jsonl."); return; }
    if (file.size > limit) { setError("This file exceeds the " + limit / 1024 / 1024 + " MiB limit."); return; }
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
      const draft = parseLocalChatTranscript(file.name, text);
      if (request !== reading.current) return;
      if (!draft) { setError("This file is not a supported text transcript."); return; }
      setDocument(draft);
    } catch { if (request === reading.current) setError("Could not read this file as UTF-8 text."); }
  }

  async function save() {
    if (!document || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    let id: unknown;
    try {
      const response = await fetch("/api/chats/import", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(document),
      });
      if (!response.ok) throw new Error();
      id = (await response.json()).chatId;
      if (typeof id !== "string" || !id) throw new Error();
    } catch { setError("Could not import the transcript. No automatic retry was attempted."); }
    finally { inFlight.current = false; setBusy(false); }
    if (typeof id === "string" && id) { toggle(false); onImported(id); }
  }

  return <>
    {renderTrigger(() => toggle(true))}
    <Dialog open={open} onOpenChange={toggle}>
      <DialogContent className="max-h-[88dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Import transcript</DialogTitle>
          <DialogDescription>Choose a Metis transcript, a Codex rollout, a completed Cursor CLI stream, or Claude Code session messages exported with the Agent SDK. Review the extracted text locally before importing. Only the reviewed text is sent when you confirm. No agent run will start.</DialogDescription>
        </DialogHeader>
        <label className="grid gap-2 text-sm">
          Transcript file (.json or .jsonl)
          <input aria-label="Transcript file" type="file" accept=".json,.jsonl,application/json,application/x-ndjson" disabled={busy} onChange={event => void read(event.target.files?.[0])}
            className="block w-full min-w-0 rounded-lg border border-border px-3 py-2 file:mr-3 file:border-0 file:bg-transparent file:text-sm file:font-medium" />
        </label>
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        {document ? <section aria-label="Transcript preview" className="min-w-0 space-y-2">
          <h3 className="break-words text-sm font-medium">{document.title} · {document.messages.length} messages</h3>
          <div className="max-h-[40dvh] space-y-3 overflow-auto rounded-lg border border-border p-3">
            {document.messages.map((entry,index) => <article key={index} className="min-w-0 border-b border-border/40 pb-2 last:border-0">
              <p className="mb-1 text-xs font-medium text-muted-foreground">{entry.role === "user" ? "User" : "Assistant"}</p>
              <pre className="whitespace-pre-wrap break-words font-sans text-sm">{entry.text}</pre>
            </article>)}
          </div>
        </section> : null}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={() => toggle(false)}>Cancel</Button>
          <Button type="button" disabled={!document || busy} onClick={() => void save()}>{busy ? "Importing…" : "Import as chat"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </>;
}

"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Check, ChevronRight, CircleAlert, Copy, Info, RefreshCw } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { copyText } from "@/shared/ui/copy-text";
import { cn } from "@/shared/ui/utils";
import { hintParts, loadReadiness, readinessSummary, type ReadinessCheck, type ReadinessLoad } from "./claude-readiness-model";

const PANEL_ID = "claude-readiness-panel";

function CommandChip({ command }: { command: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  async function copy() {
    try {
      await copyText(command);
      setCopied(true);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1500);
    } catch { /* The command stays selectable; nothing else to do. */ }
  }
  return <span className="mt-1 flex max-w-full items-center gap-1 rounded-md border border-border/60 bg-muted/40 py-0.5 pl-2 pr-0.5">
    <code className="min-w-0 flex-1 break-all font-mono text-[11px] text-foreground">{command}</code>
    <Button type="button" size="icon" variant="ghost" className="size-6 shrink-0" onClick={() => void copy()} aria-label={`Copy command: ${command}`}>
      {copied ? <Check aria-hidden="true" className="size-3.5" /> : <Copy aria-hidden="true" className="size-3.5" />}
    </Button>
  </span>;
}

function Hint({ hint }: { hint: string }) {
  const parts = hintParts(hint);
  return <span className="mt-1 block text-muted-foreground">
    {parts.map((part, index) => part.kind === "text"
      ? <span key={index}>{part.value}</span>
      : <CommandChip key={index} command={part.value} />)}
  </span>;
}

function CheckRow({ check }: { check: ReadinessCheck }) {
  const failed = !check.ok && !check.advisory;
  const Icon = check.ok ? Check : check.advisory ? Info : CircleAlert;
  return <li className="flex gap-2 py-2 text-xs" data-check={check.id} data-state={check.ok ? "ok" : check.advisory ? "advisory" : "failed"}>
    <Icon aria-hidden="true" className={cn("mt-0.5 size-3.5 shrink-0", check.ok ? "text-emerald-500" : failed ? "text-destructive" : "text-amber-500")} />
    <span className="min-w-0 flex-1 break-words">
      <span className="sr-only">{check.ok ? "Passed: " : check.advisory ? "Advisory: " : "Failed: "}</span>
      <span className="font-mono text-[11px] text-muted-foreground">{check.id}</span>
      <span className={cn("block", failed ? "text-destructive" : "text-foreground")}>{check.detail}</span>
      {check.hint ? <Hint hint={check.hint} /> : null}
    </span>
  </li>;
}

/**
 * Collapsible "Diagnostics" panel for the Claude Code provider. It only loads on demand (the probes
 * include a short outbound registry request) and disappears for anyone who may not manage the host.
 */
export function ClaudeReadinessPanel() {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<ReadinessLoad>({ kind: "idle" });
  const request = useRef<AbortController | null>(null);

  const run = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setState({ kind: "loading" });
    const next = await loadReadiness(fetch, controller.signal);
    if (controller.signal.aborted) return;
    request.current = null;
    setState(next);
  }, []);

  useEffect(() => () => request.current?.abort(), []);

  function toggle() {
    const next = !open;
    setOpen(next);
    if (next && (state.kind === "idle" || state.kind === "error")) void run();
  }

  if (state.kind === "hidden") return null;
  const loading = state.kind === "loading";

  return <section className="mt-4 border-t border-border/60 pt-3 text-xs" aria-label="Claude Code diagnostics">
    <button type="button" onClick={toggle} aria-expanded={open} aria-controls={PANEL_ID}
      className="flex w-full items-center gap-1.5 rounded-md py-1 text-left font-medium text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <ChevronRight aria-hidden="true" className={cn("size-3.5 transition-transform motion-reduce:transition-none", open && "rotate-90")} />
      Diagnostics
      <span className="font-normal text-muted-foreground">Check this server for Claude Code sign-in and runtime problems</span>
    </button>
    {open ? <div id={PANEL_ID} className="mt-2 space-y-2" aria-live="polite" aria-busy={loading}>
      {loading ? <p className="text-muted-foreground" role="status">Running read-only checks…</p> : null}
      {state.kind === "error" ? <p role="alert" className="text-destructive">{state.message}</p> : null}
      {state.kind === "ready" ? <>
        <p className={cn("font-medium", state.report.ready ? "text-foreground" : "text-destructive")} role="status">{readinessSummary(state.report)}</p>
        <ul className="divide-y divide-border/50 rounded-md border border-border/60 px-3">
          {state.report.checks.map(check => <CheckRow key={check.id} check={check} />)}
        </ul>
        <p className="text-muted-foreground">Mode: {state.report.mode === "prepared" ? "prepared native runtime" : state.report.mode === "unsupported" ? "not supported here" : "explicit CLI configuration"}. These checks only read state; they never change the server.</p>
      </> : null}
      <Button type="button" size="sm" variant="outline" disabled={loading} onClick={() => void run()}>
        <RefreshCw aria-hidden="true" className={cn("size-3.5", loading && "animate-spin motion-reduce:animate-none")} /> {loading ? "Checking…" : "Run checks again"}
      </Button>
    </div> : null}
  </section>;
}

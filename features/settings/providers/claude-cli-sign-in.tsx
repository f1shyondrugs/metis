"use client";

import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ExternalLink } from "lucide-react";
import { Button } from "@/shared/ui/button";
import type { ProviderConnection } from "@/shared/contracts/provider-connections";
import { enrollmentReason, launchClaudeCli, type LaunchResult } from "./claude-cli-launch";

type Props = {
  connectionId: string;
  enrollment?: { available: boolean; reason?: string };
  disabled?: boolean;
  create: (signal: AbortSignal) => Promise<ProviderConnection>;
  onCreated: (connection: ProviderConnection, result: LaunchResult) => void;
  initial?: LaunchResult;
  clearInitial: () => void;
};

export function ClaudeCliSignIn({ connectionId, enrollment, disabled, create, onCreated, initial, clearInitial }: Props) {
  const request = useRef<AbortController | null>(null);
  const [opening, setOpening] = useState(false);
  const [result, setResult] = useState(initial);
  useEffect(() => { if (initial) clearInitial(); }, [initial, clearInitial]);
  useLayoutEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (result?.kind !== "manual") return;
    const timeout = setTimeout(() => setResult({ kind: "error", message: "Sign-in link expired. Open a new private sign-in." }), 30_000);
    return () => clearTimeout(timeout);
  }, [result]);

  const hostUnavailable = enrollment?.available === false;
  const blocked = hostUnavailable || (!connectionId && enrollment?.available !== true);
  useEffect(() => {
    if (hostUnavailable) setResult(current => current?.kind === "manual" ? undefined : current);
  }, [hostUnavailable]);
  async function connect() {
    if (disabled || blocked || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setOpening(true);
    setResult(undefined);
    let saved: ProviderConnection | undefined;
    const outcome = await launchClaudeCli(async () => {
      if (connectionId) return connectionId;
      saved = await create(controller.signal);
      return saved.id;
    }, controller.signal, () => window.open("about:blank", "_blank"), window.location.origin);
    if (controller.signal.aborted) return;
    request.current = null;
    setOpening(false);
    if (saved) onCreated(saved, outcome);
    else setResult(!connectionId ? { kind: "error", message: "Could not save this connection. Refresh providers before retrying." } : outcome);
  }

  return <div className="space-y-2 pt-4 text-xs text-muted-foreground" aria-live="polite">
    <p>{blocked ? enrollmentReason(enrollment?.reason) : "Sign in using the private tab, then return here and select Check sign-in. Each connection keeps its own login."}</p>
    {hostUnavailable && <p>Refresh providers to recheck sign-in availability.</p>}
    {!blocked && result?.kind === "manual" ? (<>
      <p role="status">Your browser blocked the new tab (pop-up blocker). Open the private sign-in tab below; it expires in 30 seconds.</p>
      <Button asChild size="sm" variant="default"><a href={result.url} target="_blank" rel="noopener noreferrer"
        onClick={() => setResult({ kind: "opened" })}>Open private sign-in tab</a></Button>
    </>) : <Button type="button" size="sm" variant="default" disabled={disabled || blocked || opening}
      onClick={() => void connect()}><ExternalLink aria-hidden="true" className="size-4" />
      {opening ? "Opening private sign-in…" : connectionId ? "Open Claude Code sign-in" : "Connect and sign in"}
    </Button>}
    {result?.kind === "opened" && <p role="status">Private sign-in tab opened. Finish signing in there, then select Check sign-in here to verify this connection.</p>}
    {result?.kind === "error" ? <p role="alert" className="text-destructive">{result.message}</p> : null}
  </div>;
}

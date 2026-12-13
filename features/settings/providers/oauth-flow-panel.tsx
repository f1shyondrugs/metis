"use client";

import React, { type FormEvent } from "react";
import { ExternalLink, LoaderCircle } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";

/** The part of a sign-in flow the panel needs; both the settings pane and the setup dialog provide it. */
export type OAuthFlowView = {
  id: string;
  status: string;
  authUrl?: string;
  instructions?: string;
  userCode?: string;
  error?: string;
  manualInputRequired?: boolean;
};

const ACTIVE = new Set(["starting", "awaiting_auth", "awaiting_code"]);

export const oauthFlowIsActive = (flow: Pick<OAuthFlowView, "status"> | null | undefined) => Boolean(flow && ACTIVE.has(flow.status));

const STATUS_TEXT: Record<string, string> = {
  starting: "Starting the sign-in…",
  awaiting_auth: "Waiting for you to sign in",
  awaiting_code: "Waiting for the address from your browser",
  completed: "Signed in",
  error: "Sign-in failed",
  cancelled: "Sign-in cancelled",
};

/**
 * Sign-in progress with the one thing people need when their browser is on another computer than the
 * Metis server: a field for the address (or code) the provider returns. Claude's sign-in redirects to a
 * localhost address that only exists on the server, so the browser shows an error page there; copying
 * that address into the field completes the sign-in.
 */
export function OAuthFlowPanel({ flow, providerKey, code, onCodeChange, onSubmit, onCancel, submitting = false }: {
  flow: OAuthFlowView;
  providerKey: string;
  code: string;
  onCodeChange: (value: string) => void;
  onSubmit: () => void;
  onCancel: () => void;
  submitting?: boolean;
}) {
  const active = oauthFlowIsActive(flow);
  const claude = providerKey === "claude-code";
  // Claude always needs the paste step from a remote browser, so offer it as soon as the link exists.
  const showInput = active && Boolean(flow.manualInputRequired || (claude && flow.status === "awaiting_auth"));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (code.trim() && !submitting) onSubmit();
  };
  return (
    <div className="space-y-3 rounded-lg border border-border/60 bg-muted/20 p-3 text-xs" data-oauth-status={flow.status}>
      <p role="status" className="flex items-center gap-2 text-sm font-medium">
        {active ? <LoaderCircle aria-hidden="true" className="size-3.5 animate-spin text-muted-foreground" /> : null}
        {STATUS_TEXT[flow.status] ?? flow.status}
      </p>
      {active && flow.authUrl ? (
        <Button asChild size="sm" variant="secondary" className="w-fit">
          <a href={flow.authUrl} target="_blank" rel="noopener noreferrer">
            <ExternalLink aria-hidden="true" className="size-3.5" /> Open sign-in page
          </a>
        </Button>
      ) : null}
      {active && claude ? (
        <ol className="list-decimal space-y-1 pl-4 text-muted-foreground">
          <li>Open the sign-in page and log in.</li>
          <li>
            Afterwards your browser may show a page that cannot be reached, for example “localhost refused to connect”.
            That is expected, not an error.
          </li>
          <li>
            Copy the <strong className="font-medium text-foreground">full address</strong> from the address bar
            (it starts with <code className="rounded bg-muted px-1">http://localhost</code>) and paste it below.
            You have 5 minutes.
          </li>
        </ol>
      ) : active && flow.instructions ? (
        <p className="text-muted-foreground">{flow.instructions}</p>
      ) : null}
      {flow.userCode ? (
        <div className="rounded-md border border-primary/30 bg-primary/10 px-3 py-2">
          <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">Device code</p>
          <p className="mt-1 select-all font-mono text-xl font-semibold tracking-[0.18em] text-foreground">{flow.userCode}</p>
        </div>
      ) : null}
      {showInput ? (
        <form className="flex gap-2" onSubmit={submit}>
          <Input
            value={code}
            onChange={(event) => onCodeChange(event.target.value)}
            placeholder="Paste the full address or the code"
            aria-label="Sign-in address or code"
            autoComplete="off"
            spellCheck={false}
            disabled={submitting}
          />
          <Button type="submit" disabled={!code.trim() || submitting}>
            {submitting ? <LoaderCircle aria-hidden="true" className="size-4 animate-spin" /> : null} Submit
          </Button>
        </form>
      ) : null}
      {active ? (
        <Button type="button" size="sm" variant="ghost" className="w-fit" onClick={onCancel}>Cancel sign-in</Button>
      ) : null}
      {flow.error ? <p role="alert" className="text-destructive">{flow.error}</p> : null}
    </div>
  );
}

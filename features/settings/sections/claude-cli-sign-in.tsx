"use client";

import { useEffect, useState } from "react";
import { ExternalLink } from "lucide-react";
import { Button } from "@/shared/ui/button";

type SignInState = { kind: "loading" } | { kind: "unavailable" } |
  { kind: "error" } | { kind: "ready"; url: string };

export function ClaudeCliSignIn({ connectionId }: { connectionId: string }) {
  const [state, setState] = useState<SignInState>({ kind: "loading" });

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/providers/${encodeURIComponent(connectionId)}/claude-cli-sign-in`, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw new Error("Claude Code sign-in is unavailable.");
        const { url } = await response.json() as { url?: string | null };
        if (controller.signal.aborted) return;
        setState(typeof url === "string" && url.startsWith("https://")
          ? { kind: "ready", url }
          : { kind: "unavailable" });
      })
      .catch(() => {
        if (!controller.signal.aborted) setState({ kind: "error" });
      });
    return () => controller.abort();
  }, [connectionId]);

  return (
    <div className="space-y-2 pt-4 text-xs text-muted-foreground" aria-live="polite">
      {state.kind === "loading" ? <p>Checking browser sign-in availability…</p> : null}
      {state.kind === "unavailable" ? <p>Browser sign-in is not configured on this server. Ask your server operator to enable it or prepare this Claude Code profile. Do not paste login codes or tokens into Metis.</p> : null}
      {state.kind === "error" ? <p>Could not load browser sign-in. Reopen this connection to retry.</p> : null}
      {state.kind === "ready" ? (
        <>
          <Button asChild size="sm" variant="outline">
            <a href={state.url} target="_blank" rel="noopener noreferrer">
              <ExternalLink aria-hidden="true" className="size-4" /> Open Claude Code sign-in
            </a>
          </Button>
          <p>Complete sign-in in the new tab, then return here and select Check sign-in. Do not paste login codes or tokens into Metis.</p>
        </>
      ) : null}
    </div>
  );
}

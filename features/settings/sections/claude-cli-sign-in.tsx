"use client";

import { useEffect, useRef, useState } from "react";
import { ExternalLink } from "lucide-react";
import { Button } from "@/shared/ui/button";

type SignInState = { kind: "loading" } | { kind: "unavailable" } |
  { kind: "error" } | { kind: "managed" } | { kind: "ready"; url: string };

export function ClaudeCliSignIn({ connectionId }: { connectionId: string }) {
  const endpoint = `/api/providers/${encodeURIComponent(connectionId)}/claude-cli-sign-in`;
  const [state, setState] = useState<SignInState>({ kind: "loading" });
  const [opening, setOpening] = useState(false);
  const [launch, setLaunch] = useState<{ url: string; manual: boolean } | null>(null);
  const [error, setError] = useState("");
  const openingRequest = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch(endpoint, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error();
        const { url, managed } = await response.json() as { url?: string | null; managed?: boolean };
        if (controller.signal.aborted) return;
        setState(managed === true ? { kind: "managed" }
          : typeof url === "string" && url.startsWith("https://") ? { kind: "ready", url }
          : { kind: "unavailable" });
      })
      .catch(() => {
        if (!controller.signal.aborted) setState({ kind: "error" });
      });
    return () => { controller.abort(); openingRequest.current?.abort(); };
  }, [endpoint]);

  async function openManaged() {
    if (openingRequest.current) return;
    const controller = new AbortController();
    openingRequest.current = controller;
    const tab = window.open("about:blank", "_blank");
    if (tab) tab.opener = null;
    setOpening(true);
    setError("");
    setLaunch(null);
    try {
      const response = await fetch(endpoint, { method: "POST", cache: "no-store", signal: controller.signal });
      const data = await response.json() as { url?: string; error?: string };
      if (!response.ok || !data.url?.startsWith("https://")) throw new Error(data.error || "Could not open private sign-in.");
      if (tab && !tab.closed) tab.location.replace(data.url);
      setLaunch({ url: data.url, manual: !tab || tab.closed });
    } catch (reason) {
      tab?.close();
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "Could not open private sign-in.");
    } finally {
      if (!controller.signal.aborted) setOpening(false);
      openingRequest.current = null;
    }
  }

  return (
    <div className="space-y-2 pt-4 text-xs text-muted-foreground" aria-live="polite">
      {state.kind === "loading" ? <p>Checking browser sign-in availability…</p> : null}
      {state.kind === "unavailable" ? <p>Browser sign-in is not configured on this server. Ask your server operator to enable the private enrollment service.</p> : null}
      {state.kind === "error" ? <p>Could not load browser sign-in. Reopen this connection to retry.</p> : null}
      {state.kind === "managed" ? (
        <Button type="button" size="sm" variant="outline" disabled={opening} onClick={() => void openManaged()}>
          <ExternalLink aria-hidden="true" className="size-4" /> {opening ? "Opening private sign-in…" : "Open Claude Code sign-in"}
        </Button>
      ) : null}
      {state.kind === "ready" || launch?.manual ? (
        <Button asChild size="sm" variant="outline">
          <a href={state.kind === "ready" ? state.url : launch!.url} target="_blank" rel="noopener noreferrer">
            <ExternalLink aria-hidden="true" className="size-4" /> Open Claude Code sign-in
          </a>
        </Button>
      ) : null}
      {error ? <p className="text-destructive" role="alert">{error}</p> : null}
      {state.kind === "ready" || state.kind === "managed" ? (
        <p>Follow the official Claude Code prompt in the private tab, then return here and select Check sign-in. Never paste login codes into chat or a provider settings field.</p>
      ) : null}
    </div>
  );
}

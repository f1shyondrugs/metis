"use client";

import { useEffect, useState } from "react";
import { Button } from "@/shared/ui/button";
import { SetupDisclosure } from "@/features/onboarding/setup-disclosure";

export function SetupTranscriptImport({ disabled }: { disabled: boolean }) {
  const [available, setAvailable] = useState(false);
  const [busy, setBusy] = useState(false);
  const [origin, setOrigin] = useState("");
  const [code, setCode] = useState("");
  const [status, setStatus] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    setOrigin(window.location.origin);
    void fetch("/api/setup", { cache: "no-store", signal: controller.signal }).then(async response => {
      if (response.ok) setAvailable((await response.json()).canImportTranscripts === true);
    }).catch(() => undefined);
    return () => controller.abort();
  }, []);
  if (!available) return null;
  const secure = origin.startsWith("https://");

  async function generate() {
    setBusy(true);
    setCode("");
    setStatus("");
    try {
      const response = await fetch("/api/setup/chat-import-code", { method: "POST", cache: "no-store" });
      const result = await response.json();
      if (!response.ok || typeof result.code !== "string") throw new Error(result.error || "Could not generate an import code.");
      setCode(result.code);
      setStatus("The code expires in 15 minutes or when you finish setup.");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Could not generate an import code.");
    } finally { setBusy(false); }
  }

  return <SetupDisclosure label="Import chats from another computer (optional)">
    {secure ? <div className="space-y-3">
      <ol className="list-decimal space-y-2 pl-4">
        <li><a href="/metis-setup-import.py" download className="underline underline-offset-2">Download the import script</a> on the computer with your Codex or Claude Code chats. For exported Cursor CLI chats, append <code>--cursor-export-dir PATH</code> (complete stream-json, without partial output).</li>
        <li>In that computer’s terminal, run <code className="mt-1 block break-all rounded bg-muted px-2 py-1 text-xs text-foreground">python3 metis-setup-import.py --url {origin}</code><span className="mt-1 block text-xs">On Windows, use <code>py -3</code> instead of <code>python3</code>.</span></li>
        <li>Choose the chats to send. Generate a one-time code and enter it when the script asks. Wait for the upload to finish before selecting Finish.</li>
      </ol>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="outline" disabled={disabled || busy} onClick={() => void generate()}>{code ? "Generate a new code" : "Generate import code"}</Button>
        {code && <Button type="button" size="sm" variant="outline" disabled={disabled || busy} onClick={async () => {
          try { await navigator.clipboard.writeText(code); setStatus("Code copied. Paste it into the script’s hidden prompt."); }
          catch { setStatus("Clipboard access failed. Select and copy the code from the field."); }
        }}>Copy code</Button>}
      </div>
      {code && <input type="password" aria-label="One-time import code" value={code} readOnly autoComplete="off" className="h-9 w-full rounded-md border bg-background px-2 font-mono text-foreground" />}
      {status && <p role="status">{status}</p>}
    </div> : <p>Open this setup page over HTTPS to import. You can also skip this and import a transcript later in Settings.</p>}
  </SetupDisclosure>;
}

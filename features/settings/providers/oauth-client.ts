/** Browser-side calls for a running OAuth sign-in, shared by the settings pane and the setup dialog. */

const JSON_HEADERS = { "Content-Type": "application/json" };

/** Best effort: an ended or unknown flow is not an error, and a failed request must never block closing a dialog. */
export function cancelOAuthRequest(flowId: string): Promise<void> {
  return fetch("/api/providers/oauth/cancel", {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify({ flowId }),
    // keepalive lets the request finish while the dialog or the page is closing.
    keepalive: true,
  }).then(() => undefined, () => undefined);
}

export type OAuthInputResult = { ok: true } | { ok: false; error: string };

export async function submitOAuthInput(flowId: string, code: string): Promise<OAuthInputResult> {
  try {
    const response = await fetch("/api/providers/oauth/input", {
      method: "POST",
      headers: JSON_HEADERS,
      body: JSON.stringify({ flowId, code: code.trim() }),
    });
    if (response.ok) return { ok: true };
    const data = (await response.json().catch(() => ({}))) as { error?: unknown };
    return { ok: false, error: typeof data.error === "string" && data.error ? data.error : "Could not submit the sign-in address." };
  } catch {
    return { ok: false, error: "Could not reach the Metis server. Check your connection and try again." };
  }
}

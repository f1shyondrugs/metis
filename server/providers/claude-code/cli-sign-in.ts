/**
 * An optional operator-owned hand-off, not an OAuth client or callback.
 * Only the saved connection ID is passed. The portal must authenticate the
 * user, verify ownership itself and leave sign-in to the original CLI.
 */
export function claudeCliSignInUrl(
  connectionId: string,
  configured = process.env.METIS_CLAUDE_CLI_SIGN_IN_URL,
): string | null {
  if (!configured?.trim()) return null;

  try {
    const url = new URL(configured.trim());
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) return null;
    url.searchParams.set("connection", connectionId);
    return url.href;
  } catch {
    return null;
  }
}

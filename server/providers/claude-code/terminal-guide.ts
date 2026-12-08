// Static browser source; parse xterm cells, never raw stream chunks.
export const terminalGuideJs = String.raw`function oauthLink(value) {
  if (typeof value !== "string" || value.length > 4096 ||
      !/^https:\/\/[!-~]+$/.test(value) || /[<>"'\\]/.test(value) || /%(?![\da-f]{2})/i.test(value)) return false;
  try {
    const u = new URL(value);
    // Current CLI also prints an opaque request as the entire query.
    const short = /^\/oauth\/authorize\/?$/.test(u.pathname) && /^\?[A-Za-z0-9._~%+-]{16,512}$/.test(u.search);
    const standard = /\/authorize\/?$/.test(u.pathname) && u.searchParams.get("response_type") === "code" &&
      !!u.searchParams.get("client_id") && !!u.searchParams.get("state");
    return !u.username && !u.password && !value.includes("#") && !value.slice(8).split(/[/?#]/, 1)[0].includes("@") && (short || standard);
  } catch { return false; }
}
function renderedLink(b) {
  const cursor = b.baseY + b.cursorY;
  let latest = "", logical = "", skip = false;
  for (let i = b.baseY; i < cursor; i++) {
    const row = b.getLine(i), next = b.getLine(i+1);
    if (!row || !next) break;
    if (i === b.baseY && row.isWrapped) skip = true;
    if (!skip) logical += row.translateToString(!next.isWrapped);
    if (logical.length > 8192) skip = true;
    if (next.isWrapped) continue;
    if (!skip) {
      for (const match of logical.matchAll(/(?:^|\s)(https:\/\/\S+)/g)) {
        if (oauthLink(match[1])) latest = match[1];
      }
    }
    logical = ""; skip = false;
  }
  return latest;
}`;

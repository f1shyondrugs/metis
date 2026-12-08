import { requestOriginAllowed } from "@/server/auth/request-network";

export function privateTerminalOrigin(req: Request) {
  const origin = req.headers.get("origin");
  if (!origin || !requestOriginAllowed(req) || req.headers.get("sec-fetch-site") === "cross-site") return false;
  const u = new URL(origin);
  return u.protocol === "https:" || (u.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname));
}

export async function boundedTerminalBody(req: Request) {
  const cap=16384;
  if (req.headers.get("content-type")?.split(";")[0] !== "application/json" || Number(req.headers.get("content-length")) > cap) return null;
  const reader=req.body?.getReader();
  if (!reader) return null;
  const bytes: Uint8Array[]=[]; let size=0;
  try {
    for (;;) {
      const part=await reader.read(); if (part.done) break;
      size+=part.value.byteLength;
      if (size>cap) { await reader.cancel(); return null; }
      bytes.push(part.value);
    }
    const value=JSON.parse(Buffer.concat(bytes).toString("utf8"));
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string,unknown> : null;
  } catch { return null; }
}

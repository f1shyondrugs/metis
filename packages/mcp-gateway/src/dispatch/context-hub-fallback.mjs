import { asText } from "./result-helpers.mjs";
import { INTERNAL_MEMORY_URL, internalLeaseHeaders } from "./runtime-config.mjs";

/** Connection-level failures only; an HTTP error from a running hub is reported as before. */
export function contextHubUnreachable(error) {
  const code = error?.cause?.code || error?.code;
  return ["ECONNREFUSED", "ENOTFOUND", "EHOSTUNREACH", "ECONNRESET", "EAI_AGAIN"].includes(code)
    || (error instanceof TypeError && /fetch failed/i.test(String(error.message)));
}

const CONTEXT_FALLBACK_NOTE = "The personal context hub is not running; answered from the owner's global Note Brain (account memory).";

/** Request body for the global Note Brain that replaces an unreachable context hub. */
export function noteBrainFallbackRequest(name, args = {}, payload = {}) {
  if (name === "context_search") return { action: "list", scope: "global", query: String(payload?.query || args.query || "") };
  if (name === "context_profile") return { action: "list", scope: "global" };
  if (name === "context_remember") {
    const tags = Array.isArray(args.tags) ? args.tags.map(tag => String(tag)) : [];
    const category = typeof args.category === "string" && args.category ? [args.category] : [];
    return { action: "add", scope: "global", content: String(payload?.text || args.text || "").trim(), tags: [...new Set([...category, ...tags])] };
  }
  throw new Error("Unknown context hub tool");
}

/** Bound the fallback answer like the hub's max_chars budget. */
export function boundedMemoryAnswer(memories, maxChars) {
  const out = [];
  let used = 0;
  for (const memory of Array.isArray(memories) ? memories : []) {
    const content = String(memory?.content || "");
    if (!content) continue;
    const room = maxChars - used;
    if (room <= 80) break;
    const text = content.length > room ? content.slice(0, room - 1) + "…" : content;
    out.push({ id: memory.id, content: text, ...(memory.tags?.length ? { tags: memory.tags } : {}), ...(memory.updatedAt ? { updatedAt: memory.updatedAt } : {}) });
    used += text.length;
  }
  return out;
}

export async function noteBrainGlobalFallback(name, args, payload, context) {
  const response = await fetch(INTERNAL_MEMORY_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${String(process.env.MCP_BEARER_TOKEN || "").trim()}`,
      "X-AI-Chat-Id": String(context.chatId || ""),
      "X-AI-Chat-User-Id": String(context.userId || ""),
      "X-AI-Chat-Job-Id": String(context.jobId || ""),
      ...internalLeaseHeaders(context),
      "X-AI-Chat-Incognito": context.incognito ? "1" : "0",
    },
    body: JSON.stringify(noteBrainFallbackRequest(name, args, payload)),
    signal: AbortSignal.timeout(30_000),
  });
  const body = await response.text();
  if (!response.ok) throw new Error(`Global memory unavailable (HTTP ${response.status}): ${body.slice(0, 300)}`);
  const result = JSON.parse(body);
  if (name === "context_remember") {
    const output = asText({ source: "note_brain_global", note: CONTEXT_FALLBACK_NOTE, ...result });
    return result.status === "review_required" ? { ...output, isError: true } : output;
  }
  const limit = name === "context_search" && Number.isFinite(args?.max_chars)
    ? Math.min(Math.max(Number(args.max_chars), 500), 12000) : name === "context_search" ? 4000 : 8000;
  const memories = [...(result.memories || [])]
    .sort((a, b) => name === "context_profile" ? String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")) : 0);
  return asText({ source: "note_brain_global", note: CONTEXT_FALLBACK_NOTE, memories: boundedMemoryAnswer(memories, limit) });
}

/** Legacy rows have no recoverable send-time cursor. Preserve their original
 * ordering; cursor-bearing rows are interleaved by the transcript projection. */
export function orderInlineBtw<T extends {id:string; role:string; btwReplyId?:string; btwCursor?:unknown}>(messages:T[]):T[] {
  if (!messages.some(m => m.role === "user" && m.btwReplyId)) return messages;
  const replies = new Set<string>(), before = new Map<string,T[]>(), moved = new Set<string>();
  for (const m of messages) {
    if (m.role === "assistant") replies.add(m.id);
    if (m.role === "user" && !m.btwCursor && m.btwReplyId && replies.has(m.btwReplyId)) {
      const bucket = before.get(m.btwReplyId) ?? [];
      bucket.push(m); before.set(m.btwReplyId,bucket); moved.add(m.id);
    }
  }
  return moved.size ? messages.flatMap(m => moved.has(m.id) ? [] : [...before.get(m.id) ?? [],m]) : messages;
}

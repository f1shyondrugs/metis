/** Keep the open, still-growing assistant reply below interjections directed at
 * it. Never guess based on timestamps or reorder completed unrelated turns. */
export function orderInlineBtw<T extends {id:string; role:string; btwReplyId?:string}>(messages:T[]):T[] {
  if (!messages.some(m => m.role === "user" && m.btwReplyId)) return messages;
  const replies = new Set<string>(), before = new Map<string,T[]>(), moved = new Set<string>();
  for (const m of messages) {
    if (m.role === "assistant") replies.add(m.id);
    if (m.role === "user" && m.btwReplyId && replies.has(m.btwReplyId)) {
      const bucket = before.get(m.btwReplyId) ?? [];
      bucket.push(m); before.set(m.btwReplyId,bucket); moved.add(m.id);
    }
  }
  return moved.size ? messages.flatMap(m => moved.has(m.id) ? [] : [...before.get(m.id) ?? [],m]) : messages;
}

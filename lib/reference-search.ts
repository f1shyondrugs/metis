export const REFERENCE_KINDS = ["file", "canvas", "plan", "note", "issue", "browser", "terminal", "memory", "chat", "calendar-event", "automation", "skill", "device"] as const;
export type ReferenceKind = typeof REFERENCE_KINDS[number];
export type ReferenceResult = {
  icon?:string|null;
  project?:{id:string;name:string;icon:string;color:string;logoStoredName?:string;updatedAt:string};
  calendar?:{id:string;name:string;color:string};
  kind: ReferenceKind; id: string; label: string; detail?: string; chatId?: string;
  isCurrentChat?: boolean; path?: string; content?: string; sessionId?: string; parentId?: string; target?: string;
};

/** Chat references select the conversation, even if an older response uses message IDs. */
export function uniqueChatReferences<T extends ReferenceResult>(results: readonly T[]): T[] {
  const seen = new Set<string>();
  return results.filter(item => {
    if (item.kind !== "chat") return true;
    const chatId = item.chatId || item.id;
    if (seen.has(chatId)) return false;
    seen.add(chatId);
    return true;
  }).map(item => item.kind === "chat" && item.chatId && item.id !== item.chatId ? { ...item, id: item.chatId } : item);
}

export const normalizeReferenceText = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLocaleLowerCase().replace(/ß/g, "ss");
/** Search words independently; accents and German spelling should not hide a result. */
export function referenceMatches(query: string, ...values: Array<string | undefined>) {
  const terms = normalizeReferenceText(query).trim().split(/\s+/).filter(Boolean);
  // Most hits match a short title. Do not normalize a 6KB body after every term is found.
  let remaining = terms;
  for (const value of values) {
    if (!remaining.length) return true;
    if (!value) continue;
    const text = normalizeReferenceText(value);
    remaining = remaining.filter(term => !text.includes(term));
  }
  return remaining.length === 0;
}

export type ReferenceSearchState<T> = { key: string; status: "loading" | "ready" | "error"; results: T[]; error?: string; indexing?: boolean; notice?: string };

/** One active lookup; finite polling and revision guards also cover transports that ignore abort. */
export function createReferenceLookup<T>(fetcher: typeof fetch = fetch, options: {
  requestTimeoutMs?: number; pollIntervalMs?: number; maxIndexPolls?: number;
} = {}) {
  let revision = 0;
  let controller: AbortController | undefined;
  const cancel = () => { revision++; controller?.abort(); };
  return {
    cancel,
    async load(input: { chatId?: string | null; projectId?: string | null; kind?: ReferenceKind | null; kinds?: readonly ReferenceKind[]; query: string; key: string;
      workspaceDirectory?: string; workspaceFile?: string },
      publish: (state: ReferenceSearchState<T>) => void) {
      cancel();
      const request = revision, current = controller = new AbortController();
      const active = () => request === revision && !current.signal.aborted;
      let results: T[] = [];
      publish({ key: input.key, status: "loading", results });
      const params = new URLSearchParams({ q: input.query, chatId: input.chatId || "" });
      if (input.projectId && !input.chatId) params.set("projectId", input.projectId);
      if (input.kind) params.set("kind", input.kind);
      if (input.kinds?.length) params.set("kinds", input.kinds.join(","));
      const headers = new Headers();
      if (input.kind === "file") for (const [name, value] of [
        ["x-metis-reference-directory", input.workspaceDirectory],
        ["x-metis-reference-file", input.workspaceFile],
      ] as const) {
        // Hints are ephemeral and should not appear in URL/access logs.
        if (value && value.length <= 4096) {
          try { headers.set(name, encodeURIComponent(value)); } catch { /* invalid path */ }
        }
      }
      const deadline = Date.now() + 10_000;
      try {
        for (let poll = 0; active(); poll++) {
          let timer: ReturnType<typeof setTimeout> | undefined;
          let abort: (() => void) | undefined;
          const operation = async () => {
            const response = await fetcher("/api/references?" + params, { cache: "no-store", signal: current.signal, ...(headers.keys().next().done ? {} : { headers }) });
            if (!response.ok) throw new Error(response.status === 401 ? "Sign in again to search your context." : "Could not load context. Try again.");
            const body = await response.json() as { results?: T[]; indexing?: boolean };
            if (!Array.isArray(body.results)) throw new Error("Could not load context. Try again.");
            return body as { results: T[]; indexing?: boolean };
          };
          let body: {results:T[];indexing?:boolean};
          try {
            body = await Promise.race([operation(), new Promise<never>((_, reject) => {
              timer = setTimeout(() => reject(new Error("Context search timed out. Try again.")), Math.min(options.requestTimeoutMs ?? 8_000, Math.max(1, deadline - Date.now())));
              abort = () => reject(Object.assign(new Error("Search cancelled"), { name: "AbortError" }));
              current.signal.addEventListener("abort", abort, { once: true });
              if (current.signal.aborted) abort();
            })]);
          } finally {
            clearTimeout(timer);
            if (abort) current.signal.removeEventListener("abort", abort);
          }
          if (!active()) return;
          results = body.results;
          const indexing = Boolean(body.indexing);
          const exhausted = indexing && (poll + 1 >= (options.maxIndexPolls ?? 20) || Date.now() >= deadline);
          publish({ key: input.key, status: "ready", results, indexing: indexing && !exhausted,
            ...(exhausted ? { notice: "Some context is still being indexed. Search again shortly." } : {}) });
          if (!indexing || exhausted) return;
          await new Promise<void>(resolve => {
            const done = () => { clearTimeout(wait); current.signal.removeEventListener("abort", done); resolve(); };
            const wait = setTimeout(done, options.pollIntervalMs ?? 500);
            current.signal.addEventListener("abort", done, { once: true });
            if (current.signal.aborted) done();
          });
        }
      } catch (error) {
        if (active()) {
          const message = error instanceof Error ? error.message : "Could not load context. Try again.";
          publish(results.length ? { key: input.key, status: "ready", results, notice: message } : {
            key: input.key, status: "error", results: [], error: message,
          });
          current.abort();
        }
      }
    },
  };
}

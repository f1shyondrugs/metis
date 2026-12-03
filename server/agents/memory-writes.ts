import { retrieveRelevantFacts, type LayeredContextFact, memoryMatchTerms } from "@/server/agents/context-layers";
import { transaction } from "@/server/db/sqlite";

type StoredMemory = LayeredContextFact & { state?: "active" | "archived" | "superseded" };
type MemoryBucket<T extends StoredMemory> = {
  list: () => T[];
  create: (content: string) => T | null;
};

const candidateLimit = 3;
const previewLength = 800;
const active = (memory: StoredMemory) => memory.state !== "archived" && memory.state !== "superseded";
const canonical = (content: string) => content.replace(/\r\n/g, "\n").trim();

function preview(memory: StoredMemory) {
  const { id, content, updatedAt, tags } = memory;
  return { id, content: content.slice(0, previewLength), truncated: content.length > previewLength, updatedAt, tags: tags?.slice(0, 10).map(tag => tag.slice(0, 80)) };
}

export function readAgentMemories<T extends StoredMemory>(body: Record<string, unknown>, list: () => T[]) {
  // Retain the existing unfiltered list contract for older callers.
  if (typeof body.id === "string") {
    const memory = list().find(item => item.id === body.id);
    return memory ? { memory } : null;
  }
  if (typeof body.query === "string") {
    return { memories: retrieveRelevantFacts(body.query.trim().slice(0, 2_000), list().filter(active), { limit: candidateLimit }).map(preview) };
  }
  return { memories: list() };
}

function relatedMemories<T extends StoredMemory>(content: string, memories: T[]) {
  const wanted = memoryMatchTerms(content);
  if (wanted.length < 2) return [];
  const wantedSet = new Set(wanted);
  const related = memories.filter(memory => {
    const terms = memoryMatchTerms(memory.content);
    const shared = terms.filter(term => wantedSet.has(term)).length;
    // Lexical overlap is only a reason to review, never a reason to overwrite.
    // Two generic words in larger memories are not sufficient.
    return shared >= (Math.min(wanted.length, terms.length) <= 3 ? 2 : 3)
      && 2 * shared / (wanted.length + terms.length) >= 0.6;
  });
  return retrieveRelevantFacts(content.slice(0, 10_000), related, { limit: candidateLimit }).map(preview);
}

export function saveAgentMemory<T extends StoredMemory>(
  content: string,
  reviewedIds: unknown,
  { list, create }: MemoryBucket<T>,
) {
  // BEGIN IMMEDIATE (or a nested savepoint) keeps the duplicate check and write
  // together even when simultaneous jobs use different SQLite connections.
  return transaction(() => {
    const memories = list().filter(active);
    const normalized = canonical(content);
    const identical = memories.find(memory => canonical(memory.content) === normalized);
    if (identical) return { status: "existing" as const, memory: identical };

    const candidates = relatedMemories(content, memories);
    const reviewed = new Set(Array.isArray(reviewedIds) ? reviewedIds.slice(0, candidateLimit) : []);
    if (candidates.some(memory => !reviewed.has(memory.id))) {
      return {
        status: "review_required" as const,
        candidates,
        message: "No memory was created. Read the matching memory by ID. Edit the existing ID if the fact changed, skip if it is already recorded, or retry with distinct_from listing the reviewed IDs only if this is a different fact.",
      };
    }

    const memory = create(content);
    return memory ? { status: "created" as const, memory } : null;
  });
}

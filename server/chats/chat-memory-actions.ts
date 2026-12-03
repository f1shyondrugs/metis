import type { MemoryScope } from "@/shared/contracts/memory-scopes.mjs";
import { addLearnedFact, MAX_CHAT_MEMORY_CHARS } from "@/server/agents/context-scope";
import { readAgentMemories, saveAgentMemory } from "@/server/agents/memory-writes";
import { deleteNote, getNote, listNotes, updateNote } from "@/server/agents/shared-context";

/** Memory operations for one owned chat; facts never enter the global store. */
export function chatMemoryAction(ownerId: string | undefined, chatId: string, action: string, body: Record<string, unknown>, availableScopes: readonly MemoryScope[] = ["chat"]) {
  const scopes = { scope: "chat", availableScopes };
  if (action === "access") return Response.json(scopes);
  const list = () => listNotes({ ownerId, chatId, scope: "chat" }).filter(note => note.kind === "learned_fact" && note.chatId === chatId);
  if (action === "list") {
    const result = readAgentMemories(body, list);
    return result ? Response.json({ ...scopes, ...result }) : Response.json({ error: "Memory not found" }, { status: 404 });
  }
  if (action === "add") {
    const content = typeof body.content === "string" ? body.content.trim().slice(0, MAX_CHAT_MEMORY_CHARS) : "";
    if (!content) return Response.json({ error: "content is required" }, { status: 400 });
    const result = saveAgentMemory<{ id: string; content: string; createdAt?: string; updatedAt?: string }>(content, body.distinct_from, {
      list,
      create: value => addLearnedFact(ownerId, chatId, { content: value }),
    });
    return result ? Response.json({ ...scopes, ...result }) : Response.json({ error: "Chat memory unavailable" }, { status: 403 });
  }
  const id = typeof body.id === "string" ? body.id : "";
  const note = id ? getNote(id, ownerId) : null;
  if (!note || note.kind !== "learned_fact" || note.scope !== "chat" || note.chatId !== chatId) return Response.json({ error: "Memory not found" }, { status: 404 });
  if (action === "delete") return Response.json({ ...scopes, ok: deleteNote(id, ownerId), id });
  if (action === "edit") {
    const content = typeof body.content === "string" ? body.content.trim() : "";
    if (!content) return Response.json({ error: "content is required" }, { status: 400 });
    return Response.json({ ...scopes, memory: updateNote(id, { ownerId, content, author: "agent" }) });
  }
  return Response.json({ error: "Unknown memory action" }, { status: 400 });
}

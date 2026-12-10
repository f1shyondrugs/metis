import { createHash } from "node:crypto";
import { listMemories, updateMemory } from "@/server/db/db-store";
import { getDatabase, transaction } from "@/server/db/sqlite";
import { getProject, listProjects, updateProjectMemory } from "@/server/projects/projects";
import type { Memory } from "@/server/db/types";
import { BRAIN_MARKDOWN_MAX, brainConnections, type BrainDocument, type BrainIndex, type BrainPage } from "@/shared/contracts/note-brain";

export const activeBrainMemory = (memory: Memory) => memory.state !== "archived" && memory.state !== "superseded";

function brainPage(memory: Memory, projectId: string | null): BrainPage {
  const heading = memory.content.split(/\r?\n/, 1)[0].replace(/^\s*#{1,6}\s+/, "").trim();
  const fallback = heading || "Untitled";
  const title = fallback.length > 78 ? fallback.slice(0, 77).trimEnd() + "…" : fallback;
  return { id: memory.id, projectId, title };
}

function document(memory: Memory, projectId: string | null): BrainDocument {
  const revision = createHash("sha256").update(JSON.stringify([memory.updatedAt, memory.content])).digest("hex");
  return { ...brainPage(memory, projectId), markdown: memory.content, revision };
}

export function readBrainIndex(ownerId: string): BrainIndex {
  if (!ownerId) return { branches: [], edges: [] };
  const buckets = [
    { id: null, name: "Global", memories: listMemories(ownerId) },
    ...listProjects(ownerId).map(project => ({ id: project.id, name: project.name, memories: project.memories })),
  ];
  const entries = buckets.map(bucket => ({
    projectId: bucket.id,
    name: bucket.name,
    documents: bucket.memories.filter(activeBrainMemory).map(memory => ({
      ...brainPage(memory, bucket.id), markdown: memory.content,
    })),
  }));
  const docs = entries.flatMap(bucket => bucket.documents);
  const scopeFor = new Map(docs.map(page => [page.id, brainScope(ownerId,page.projectId)]));
  const edges = new Map(brainConnections(docs).map(edge => [edge.from + ":" + edge.to,edge]));
  const scopes = JSON.stringify(entries.map(branch => brainScope(ownerId,branch.projectId)));
  const manual = getDatabase().prepare(`SELECT source_id AS src,target_id AS dst,source_scope AS s,target_scope AS t
    FROM brain_page_links WHERE source_scope IN (SELECT value FROM json_each(?))
    AND target_scope IN (SELECT value FROM json_each(?))`).all(scopes,scopes);
  for (const {src,dst,s,t} of manual) {
    if (typeof src === "string" && typeof dst === "string" && scopeFor.get(src) === s && scopeFor.get(dst) === t)
      edges.set(src+":"+dst,{from:src,to:dst,manual:true});
  }
  return {
    branches: entries.map(({ projectId, name, documents }) => ({ projectId, name, pages: documents.map(({markdown: _markdown, ...page}) => page) })),
    edges: Array.from(edges.values()),
  };
}

const brainScope = (owner:string,project:string|null) => project === null ? "u:"+owner : "p:"+project;

export function changeBrainLink(owner:string, from:string, to:string, context:string|null, add:boolean) {
  return transaction(() => {
    const source=findMemory(owner,from), target=findMemory(owner,to);
    if (!source || !target) return "missing";
    if (source.projectId !== context) return "context";
    const keys=[brainScope(owner,context),from,brainScope(owner,target.projectId),to];
    const db=getDatabase();
    if (add) db.prepare("INSERT OR IGNORE INTO brain_page_links(source_scope,source_id,target_scope,target_id) VALUES(?,?,?,?)").run(...keys);
    else db.prepare("DELETE FROM brain_page_links WHERE source_scope=? AND source_id=? AND target_scope=? AND target_id=?").run(...keys);
    return "saved";
  });
}

function findMemory(ownerId: string, id: string) {
  if (!ownerId) return null;
  const personal = listMemories(ownerId).find(memory => memory.id === id && activeBrainMemory(memory));
  if (personal) return { memory: personal, projectId: null };
  for (const { id: projectId, memories } of listProjects(ownerId)) {
    const memory = memories.find(item => item.id === id && activeBrainMemory(item));
    if (memory) return { memory, projectId };
  }
  return null;
}

export function readBrainDocument(ownerId: string, id: string) {
  const found = findMemory(ownerId, id);
  return found ? document(found.memory, found.projectId) : null;
}

export function updateBrainDocument(ownerId: string, id: string, context: string | null, revision: string, markdown: string) {
  if (!markdown.trim() || markdown.length > BRAIN_MARKDOWN_MAX) return { status: "invalid" as const };
  return transaction(() => {
    const found = findMemory(ownerId, id);
    if (!found) return { status: "missing" as const };
    if (found.projectId !== context) return { status: "context" as const };
    if (context && !getProject(context, ownerId)) return { status: "missing" as const };
    const before = document(found.memory, found.projectId);
    if (before.revision !== revision) return { status: "conflict" as const };
    if (before.markdown === markdown) return { status: "saved" as const, page: before };
    const updated = context
      ? updateProjectMemory(context, id, { content: markdown }, ownerId)
      : updateMemory(id, { content: markdown }, ownerId);
    return updated ? { status: "saved" as const, page: document(updated, context) } : { status: "missing" as const };
  });
}

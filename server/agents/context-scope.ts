import {resolveAutomationReference} from "../automations/automation-reference";
import { resolveDeviceReference } from "../devices/device-reference";
import {resolveCalendarReference} from "../calendar/reference";
import {
  getChatMetadata,
  listMemories,
} from "@/server/db/db-store";
import { getProject } from "@/server/projects/projects";
import { listSkillReferences } from "../skills/skill-reference";
import { getIssue } from "@/server/notebooks/issues";
import { issueReference } from "@/shared/contracts/issue-types";
import {
  createNote,
  getNote,
  listNotes,
  type NoteWriteInput,
} from "@/server/agents/shared-context";
import type { Chat, ChatMessage, Memory, Project, SharedNote } from "@/server/db/store";

export type ScopedContextReference = {
  kind: string;
  id: string;
  label: string;
  source: "explicit" | "pinned" | "chat" | "project" | "global";
  detail?: string;
  path?: string;
  content?: string;
};

export type ScopedLearnedFact = {
  id: string;
  content: string;
  tags?: string[];
  createdAt: string;
  updatedAt: string;
  importance?: number;
  confidence?: number;
  confirmed?: boolean;
};

import { projectRole } from "@/server/projects/project-access";

export type ContextScope = {
  chatId: string;
  ownerId?: string;
  projectId?: string;
  incognito: boolean;
  notes: SharedNote[];
  pinnedNotes: SharedNote[];
  learnedFacts: ScopedLearnedFact[];
  project?: Project;
};

export type ContextScopeInput = {
  chatId: string;
  ownerId?: string;
  references?: ReadonlyArray<ScopedContextReference>;
  includeGlobal?: boolean;
};

const MAX_NOTE_CHARS = 8_000;
const MAX_REFERENCE_CHARS = 8_000;
const MAX_FACT_CHARS = 2_000;

function noteToReference(
  note: SharedNote,
  source: ScopedContextReference["source"],
): ScopedContextReference {
  return {
    kind: "note",
    id: note.id,
    label: note.title || "Untitled note",
    source,
    detail: source === "pinned" ? "Pinned note" : "Chat-scoped note",
    ...(note.chatId ? { content: note.content.slice(0, MAX_NOTE_CHARS) } : {}),
  };
}

function visibleNotes(ownerId: string | undefined, chatId: string, incognito: boolean) {
  if (incognito) return [];
  // Passing chatId makes the SQL scope filter explicit: global notes remain
  // available, while chat notes from another chat cannot enter this scope.
  return listNotes({ ownerId, chatId }).filter((note) => note.ownerId === ownerId || (note.kind !== "learned_fact" && projectRole(note.projectId,ownerId)));
}

/**
 * Load the bounded context that belongs to this chat. The transcript remains
 * separate; this is only the scoped note/reference/project memory surface.
 */
export function loadContextScope(input: ContextScopeInput): ContextScope | null {
  const chat = getChatMetadata(input.chatId, input.ownerId);
  if (!chat) return null;

  const incognito = Boolean(chat.incognito);
  const ownerId = input.ownerId ?? chat.ownerId;
  const notes = visibleNotes(ownerId, chat.id, incognito);
  const noteIds = new Set(notes.map((note) => note.id));
  const pinnedIds = [
    ...new Set(chat.sessionState?.pinnedNoteIds?.filter((id) => noteIds.has(id)) || []),
  ];
  const pinnedNotes = pinnedIds
    .map((id) => notes.find((note) => note.id === id))
    .filter((note): note is SharedNote => Boolean(note));

  const references = resolveScopeReferences(
    input.ownerId ?? chat.ownerId,
    chat.id,
    input.references || [],
    incognito,
  );
  const explicitNoteIds = new Set(
    references.filter((reference) => reference.source === "explicit" && reference.kind === "note").map((reference) => reference.id),
  );

  const project =
    !incognito && chat.projectId
      ? getProject(chat.projectId, input.ownerId ?? chat.ownerId)
      : undefined;

  return {
    chatId: chat.id,
    ownerId: input.ownerId ?? chat.ownerId,
    ...(chat.projectId ? { projectId: chat.projectId } : {}),
    incognito,
    notes: references
      .filter((reference) => reference.source === "explicit" && reference.kind === "note")
      .map((reference) => {
        const existing = notes.find((note) => note.id === reference.id);
        if (existing) return existing;
        return {
          id: reference.id,
          title: reference.label,
          content: reference.content || "",
          color: "#000000",
          position: { x: 0, y: 0 },
          size: { width: 280, height: 220 },
          scope: "chat" as const,
          kind: "note" as const,
          author: "user" as const,
          createdAt: "",
          updatedAt: "",
          version: 1,
          archived: false,
        };
      }),
    pinnedNotes,
    learnedFacts: incognito ? [] : learnedFactsForChat(chat),
    ...(project ? { project } : {}),
  };
}

function learnedFactsForChat(chat: Chat): ScopedLearnedFact[] {
  const notes = listNotes({
    ownerId: chat.ownerId,
    chatId: chat.id,
    scope: "chat",
  }).filter((note) => note.kind === LEARNED_FACT_KIND && note.ownerId === chat.ownerId && note.chatId === chat.id);
  const seen = new Set<string>();
  return notes
    .map((note): ScopedLearnedFact => ({
      id: note.id,
      content: note.content,
      createdAt: note.createdAt,
      updatedAt: note.updatedAt,
    }))
    .filter((fact) => {
      const key = fact.id || fact.content;
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    // Retrieval is relevance-ranked later, so keep a reasonably deep local
    // candidate pool without injecting it into model context. listNotes is
    // newest-first; the old slice(-20) accidentally kept only the oldest 20.
    .slice(0, 200);
}

/** Rehydrate persisted note/issue references against their current account/project permissions. */
export function resolveScopeReferences(
  ownerId: string | undefined,
  chatId: string,
  references: ReadonlyArray<ScopedContextReference>,
  incognito = false,
): ScopedContextReference[] {
  const allowed = new Map(visibleNotes(ownerId, chatId, incognito).map((note) => [note.id, note]));
  const skillIds = new Set(references.slice(0, 20).filter(reference => reference.kind === "skill").map(reference => reference.id));
  const skillRefs = ownerId && !incognito && skillIds.size
    ? new Map(listSkillReferences(ownerId, chatId, undefined, skillIds).map(item => [item.id, item])) : undefined;
  return references
    .slice(0, 20)
    .map((reference): ScopedContextReference | null => {
      if (reference.kind === "skill") {
        const skill = skillRefs?.get(reference.id);
        return skill ? { ...skill, source: "explicit" } : null;
      }
      if(reference.kind==="automation"){const resolved=incognito?null:resolveAutomationReference(ownerId,reference.id);return resolved?{...resolved,source:"explicit"}:null;}
      if (reference.kind === "device") {
        const device = incognito ? null : resolveDeviceReference(ownerId, reference.id);
        return device ? { ...device, detail: device.detail + "; target client:" + device.id + " (subject to normal device permissions)" } : null;
      }
      if(reference.kind==="calendar-event"){
        if(incognito)return null;const resolved=resolveCalendarReference(ownerId,reference.id);return resolved?{...resolved,source:"explicit"}:null;
      }
      if (reference.kind === "issue") {
        if (!ownerId || incognito) return null;
        const issue = getIssue(reference.id, ownerId);
        if (!issue) return null;
        const project = issue.projectId ? getProject(issue.projectId, ownerId) : null;
        return { ...issueReference(issue, project?.name), source: "explicit" };
      }
      if (reference.kind !== "note") {
        return {
          ...reference,
          source: reference.source || "explicit",
          ...(reference.content ? { content: reference.content.slice(0, MAX_REFERENCE_CHARS) } : {}),
        };
      }
      const note = allowed.get(reference.id) ||
        (incognito
          ? getNote(reference.id, ownerId)
          : getNote(reference.id, ownerId, { chatId }));
      if (!note || note.ownerId !== ownerId || (note.scope === "chat" && note.chatId !== chatId)) return null;
      return {
        ...noteToReference(note, "explicit"),
        detail: reference.detail || "Referenced note",
      };
    })
    .filter((reference): reference is ScopedContextReference => Boolean(reference));
}

export function createChatNote(
  ownerId: string | undefined,
  chatId: string,
  input: Omit<NoteWriteInput, "chatId" | "scope" | "ownerId" | "projectId">,
) {
  const chat = getChatMetadata(chatId, ownerId);
  if (!chat) return null;
  return createNote({
    ...input,
    ownerId: ownerId ?? chat.ownerId,
    chatId: chat.id,
    projectId: chat.projectId,
    scope: "chat",
  });
}

const LEARNED_FACT_KIND = "learned_fact" as const;

export function addLearnedFact(
  ownerId: string | undefined,
  chatId: string,
  fact: { id?: string; content: string },
): ScopedLearnedFact | null {
  const chat = getChatMetadata(chatId, ownerId);
  if (!chat || chat.incognito) return null;
  const content = fact.content.trim().slice(0, MAX_FACT_CHARS);
  if (!content) return null;
  // Use the existing durable chat-note store; never promote ordinary chat
  // state into account/global memory. Return the actual persisted identity.
  const note = createNote({
    ownerId: ownerId ?? chat.ownerId,
    chatId: chat.id,
    projectId: chat.projectId,
    scope: "chat",
    kind: LEARNED_FACT_KIND,
    title: `Learned fact: ${content.slice(0, 80)}`,
    content,
    author: "agent",
    ...(fact.id?.trim() ? { idempotencyKey: `chat-fact:${chat.id}:${fact.id.trim().slice(0, 120)}` } : {}),
  });
  return { id: note.id, content: note.content, createdAt: note.createdAt, updatedAt: note.updatedAt };
}

export function scopeFactsFromMemories(memories: readonly Memory[]): ScopedLearnedFact[] {
  return memories.map((memory) => ({
    id: memory.id,
    content: memory.content,
    ...(memory.tags?.length ? { tags: memory.tags } : {}),
    createdAt: memory.createdAt,
    updatedAt: memory.updatedAt,
    ...(memory.importance !== undefined ? { importance: memory.importance } : {}),
    ...(memory.confidence !== undefined ? { confidence: memory.confidence } : {}),
    ...(memory.confirmed !== undefined ? { confirmed: memory.confirmed } : {}),
  }));
}

export function globalFactsForScope(input: ContextScopeInput): ScopedLearnedFact[] {
  const chat = getChatMetadata(input.chatId, input.ownerId);
  if (!chat || chat.incognito || input.includeGlobal === false) return [];
  const project = chat.projectId ? getProject(chat.projectId, input.ownerId ?? chat.ownerId) : null;
  if ((chat.projectId && !project) || project?.memoryMode === "project_only") return [];
  return scopeFactsFromMemories(
    listMemories(input.ownerId ?? chat.ownerId).filter((memory) => memory.state !== "superseded" && memory.state !== "archived"),
  );
}

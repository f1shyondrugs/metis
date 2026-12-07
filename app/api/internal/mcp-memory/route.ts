import { availableMemoryScopes, isMemoryScope } from "@/shared/contracts/memory-scopes.mjs";
import { chatMemoryAction } from "@/server/chats/chat-memory-actions";
import { readAgentMemories, saveAgentMemory } from "@/server/agents/memory-writes";
import { createMemory, deleteMemory, getChat, listMemories, updateMemory } from "@/server/db/db-store";
import {
  getProject,
  listProjects,
  MAX_PROJECT_MEMORY_CHARS,
  createProjectMemory,
  deleteProjectMemory,
  listProjectMemories,
  updateProjectMemory,
} from "@/server/projects/projects";
import { getJob } from "@/server/db/db-jobs";
import { internalRunLeaseAuthorized } from "@/server/runtime/internal-run-lease";
import { bearerTokenMatches } from "@/server/auth/security";
import { projectIsShared } from "@/server/projects/project-access";
import { activeBrainMemory } from "@/server/notebooks/note-brain";
import { brainPageHref } from "@/shared/contracts/note-brain";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function authorized(req: Request) {
  return bearerTokenMatches(req, process.env.MCP_BEARER_TOKEN);
}

export async function POST(req: Request) {
  if (!authorized(req)) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const jobId = req.headers.get("x-ai-chat-job-id")?.trim() || "";
  if (!jobId) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (!internalRunLeaseAuthorized(req, jobId)) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const userId = req.headers.get("x-ai-chat-user-id")?.trim() || undefined;
  if (req.headers.get("x-ai-chat-incognito") === "1") {
    return Response.json({ error: "Memory tools are unavailable in Incognito." }, { status: 403 });
  }
  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  const action = typeof body.action === "string" ? body.action : "list";
  const chatId = req.headers.get("x-ai-chat-id")?.trim() || "";
  // Resolve the live policy from the owned chat on every call, including during
  // a running job. Never fall back to account memory for a missing project/chat.
  if (process.env.NODE_ENV === "production" && (!jobId || !userId)) {
    return Response.json({ error: "A leased owner context is required" }, { status: 401 });
  }
  const chat = chatId ? getChat(chatId, userId) : null;
  if (!chat) return Response.json({ error: "Chat not found" }, { status: 404 });
  if (jobId) {
    const job = getJob(jobId);
    if (!job || job.chatId !== chat.id || job.userId !== userId) {
      return Response.json({ error: "Run context does not match this chat" }, { status: 403 });
    }
  }
  if (chat.incognito) return Response.json({ error: "Memory tools are unavailable in Incognito." }, { status: 403 });
  const project = chat.projectId ? getProject(chat.projectId, userId) : null;
  if (chat.projectId && !project) return Response.json({ error: "Project not found" }, { status: 404 });
  if (body.scope !== undefined && !isMemoryScope(body.scope)) {
    return Response.json({ error: "scope must be chat, project or global" }, { status: 400 });
  }
  const hasPublicAudience = Boolean(chat.share?.active);
  const sharedProject = projectIsShared(project?.id);
  const privateAllowed = !hasPublicAudience && !sharedProject && project?.memoryMode !== "project_only";
  const scope = body.scope ?? (project ? "project" : "global");
  const availableScopes = availableMemoryScopes({hasProject: Boolean(project), includeGlobal: privateAllowed});
  if (body.across_projects !== undefined) {
    if (action !== "list" || body.across_projects !== true || body.scope !== undefined
      || (!userId || !(typeof body.id === "string" && body.id.trim() || typeof body.query === "string" && body.query.trim()))) {
      return Response.json({ error: "Use across_projects only for a focused read, without scope." }, { status: 400 });
    }
    const result = readAgentMemories(body, () => {
      if (hasPublicAudience) return [];
      const projects = sharedProject && project ? [project] : listProjects(userId);
      return [
        ...(privateAllowed ? listMemories(userId).map(memory => ({ ...memory, projectId: null })) : []),
        ...projects.flatMap(item => item.memories.map(memory => ({ ...memory, projectId: item.id }))),
      ].filter(activeBrainMemory);
    });
    return result ? Response.json({ ...result, availableScopes }) : Response.json({ error: "Memory not found" }, { status: 404 });
  }
  if (scope === "chat") return chatMemoryAction(userId, chat.id, action, body, availableScopes);
  if (scope === "project" && !project) return Response.json({ error: "No project is active" }, { status: 400 });
  if (hasPublicAudience) return Response.json({ error: "Note Brain is not available in a publicly shared chat." }, { status: 403 });
  if (scope === "global" && !privateAllowed) {
    return Response.json({ error: "Global memory access is disabled for this project or audience. Use scope project." }, { status: 403 });
  }
  const projectId = scope === "project" ? project?.id : undefined;
  if (action === "access") return Response.json({ scope, availableScopes });

  const list = () => projectId ? listProjectMemories(projectId, userId) : listMemories(userId);
  if (action === "list") {
    const result = readAgentMemories(body, list);
    return result ? Response.json({ scope, availableScopes, ...result }) : Response.json({ error: "Memory not found" }, { status: 404 });
  }
  if (action === "add") {
    const raw = typeof body.content === "string" ? body.content.trim() : "";
    const content = projectId ? raw.slice(0, MAX_PROJECT_MEMORY_CHARS) : raw;
    if (!content) return Response.json({ error: "content is required" }, { status: 400 });
    const tags = Array.isArray(body.tags) ? body.tags.filter((tag): tag is string => typeof tag === "string") : undefined;
    const result = saveAgentMemory(content, body.distinct_from, {
      list,
      create: value => projectId ? createProjectMemory(projectId, value, tags, userId) : createMemory(value, tags, userId),
    });
    return result ? Response.json({ scope, availableScopes, ...result,
      ...(result.status === "created" ? { noteBrainPage: { id: result.memory.id, href: brainPageHref(result.memory.id) } } : {}),
    }) : Response.json({ error: "Memory unavailable" }, { status: 403 });
  }
  if (action === "edit") {
    const id = typeof body.id === "string" ? body.id : "";
    const content = typeof body.content === "string" ? body.content.trim() : undefined;
    const patch = {
      ...(content ? { content } : {}),
      ...(Array.isArray(body.tags) ? { tags: body.tags.filter((tag): tag is string => typeof tag === "string") } : {}),
    };
    const memory = projectId
      ? updateProjectMemory(projectId, id, patch, userId)
      : updateMemory(id, patch, userId);
    if (!memory) return Response.json({ error: "Memory not found" }, { status: 404 });
    return Response.json({ scope, availableScopes, memory, noteBrainPage: { id: memory.id, href: brainPageHref(memory.id) } });
  }
  if (action === "delete") {
    const id = typeof body.id === "string" ? body.id : "";
    const deleted = projectId ? deleteProjectMemory(projectId, id, userId) : deleteMemory(id, userId);
    if (!deleted) return Response.json({ error: "Memory not found" }, { status: 404 });
    return Response.json({ ok: true, scope, availableScopes, id });
  }
  return Response.json({ error: "Unknown memory action" }, { status: 400 });
}

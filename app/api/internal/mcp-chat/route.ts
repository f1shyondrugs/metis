import {
  getChatMetadata,
  listChatsForUser,
  normalizeChatKeywords,
  normalizeChatTitle,
  searchChatsForUser,
  updateChat,
} from "@/lib/db-store";
import { bearerTokenMatches } from "@/lib/security";
import { internalRunLeaseAuthorized } from "@/lib/internal-run-lease";
import { getActiveJob, getJob } from "@/lib/db-jobs";
import { transaction } from "@/lib/sqlite";
import { ChatProjectError, chatProjectChoices, moveChatToProject, validateChatProjectMove } from "@/lib/chat-projects";
import { CHAT_LIST_MAX_PAGE_SIZE, CHAT_LIST_PAGE_SIZE, decodeChatListCursor, encodeChatListCursor } from "@/lib/chat-list-pagination";
import { projectIsShared } from "@/lib/project-access";
import { getProjectAgentForChat } from "@/lib/project-team";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function authorized(req: Request) {
  return bearerTokenMatches(req, process.env.MCP_BEARER_TOKEN);
}

function suppliedId(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= 200;
}

function listChatTitles(body: Record<string, unknown>, chat: NonNullable<ReturnType<typeof getChatMetadata>>, userId: string) {
  const { projectId, limit = CHAT_LIST_PAGE_SIZE, cursor } = body;
  if (projectId !== undefined && projectId !== null && !suppliedId(projectId)) {
    return Response.json({ error: "projectId must be an existing project ID or null" }, { status: 400 });
  }
  if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > CHAT_LIST_MAX_PAGE_SIZE) {
    return Response.json({ error: "Invalid chat list limit" }, { status: 400 });
  }
  let after;
  try {
    if (cursor !== undefined) {
      if (typeof cursor !== "string") throw new Error();
      after = decodeChatListCursor(cursor);
    }
  } catch {
    return Response.json({ error: "Invalid chat list cursor" }, { status: 400 });
  }
  const filter = typeof projectId === "string" ? projectId.trim() : projectId;
  // Tool results can be seen by the members of the calling chat's project.
  const sharedProjectId = projectIsShared(chat.projectId) ? chat.projectId : undefined;
  if (sharedProjectId && filter !== undefined && filter !== sharedProjectId) {
    return Response.json({ error: "Only this project's chat titles are available from a shared chat." }, { status: 403 });
  }
  const rows = listChatsForUser(userId, { projectId: sharedProjectId ?? filter, after, limit: limit + 1 });
  return Response.json({
    chats: rows.slice(0, limit).map(row => ({
      id: row.id, title: row.title, projectId: row.projectId ?? null, owned: row.ownerId === userId,
    })),
    nextCursor: rows.length > limit ? encodeChatListCursor(rows[limit - 1]) : null,
  }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function GET(req: Request) {
  if (!authorized(req)) return Response.json({ error: "Unauthorized" }, { status: 401 });
  return Response.json({ ok: true, service: "chat" });
}

export async function POST(req: Request) {
  if (!authorized(req)) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const chatId = req.headers.get("x-ai-chat-id")?.trim() || "";
  const userId = req.headers.get("x-ai-chat-user-id")?.trim() || undefined;
  const jobId = req.headers.get("x-ai-chat-job-id")?.trim() || "";
  if (!jobId) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const chat = chatId ? getChatMetadata(chatId, userId) : null;
  if (!chat || !jobId) return Response.json({ error: "Invalid chat context" }, { status: 400 });
  if (!internalRunLeaseAuthorized(req, jobId)) {
    return Response.json({ error: "Worker run lease is expired or invalid" }, { status: 409 });
  }

  const input: unknown = await req.json().catch(() => null);
  const body = input && typeof input === "object" && !Array.isArray(input) ? input as Record<string, unknown> : {};
  if (body.action === "projects" || body.action === "list-titles" || body.action === "move-project") {
    if (!userId) return Response.json({ error: "Authenticated account required" }, { status: 401 });
    const job = getJob(jobId);
    if (!job || job.chatId !== chatId || job.userId !== userId) {
      return Response.json({ error: "Invalid run context" }, { status: 403 });
    }
    if (chat.incognito || job.incognito) {
      return Response.json({ error: "Project tools are unavailable in Incognito." }, { status: 400 });
    }
    if (body.action === "projects") {
      return Response.json({ projects: chatProjectChoices(userId), currentProjectId: chat.projectId || null });
    }
    if (body.action === "list-titles") return listChatTitles(body, chat, userId);
    if (body.projectId !== null && !suppliedId(body.projectId)) {
      return Response.json({ error: "projectId must be an existing project ID or null" }, { status: 400 });
    }
    if (body.chatId !== undefined && !suppliedId(body.chatId)) {
      return Response.json({ error: "chatId must be a valid chat ID" }, { status: 400 });
    }
    if (body.allowShared !== undefined && typeof body.allowShared !== "boolean") {
      return Response.json({ error: "allowShared must be a boolean" }, { status: 400 });
    }
    const projectId = typeof body.projectId === "string" ? body.projectId.trim() : null;
    const targetId = typeof body.chatId === "string" ? body.chatId.trim() : chatId;
    try {
      const result = transaction(() => {
        const run = getJob(jobId);
        if (!run || run.chatId !== chatId || run.userId !== userId) throw new ChatProjectError("Invalid run context", 403);
        if (!internalRunLeaseAuthorized(req, jobId)) throw new ChatProjectError("Worker run lease is expired or invalid", 409);
        const current = getChatMetadata(chatId, userId);
        if (!current) throw new ChatProjectError("Chat not found", 404);
        if (current.incognito || run.incognito) throw new ChatProjectError("Project tools are unavailable in Incognito.");
        const target = targetId === chatId ? current : getChatMetadata(targetId, userId);
        if (!target || (targetId !== chatId && target.incognito)) throw new ChatProjectError("Chat not found", 404);
        if (targetId !== chatId) {
          if (projectIsShared(current.projectId)) {
            throw new ChatProjectError("Other chats cannot be moved from a shared chat.", 403);
          }
          if (target.ownerId !== userId) throw new ChatProjectError("Only the chat creator can move this chat.", 403);
          if (target.archived || target.automationRunId || getProjectAgentForChat(targetId, userId)) {
            throw new ChatProjectError("Only regular, unarchived chats can be moved by ID.");
          }
          if (getActiveJob(targetId) || target.runStatus === "paused") {
            throw new ChatProjectError("The target chat has an active or paused run. Wait for it to finish before moving it.", 409);
          }
        }
        // Check the destination's current sharing state under the same write lock.
        // Look up visibility first so inaccessible project IDs remain indistinguishable.
        const destination = validateChatProjectMove(targetId, projectId, userId);
        if (destination && target.projectId !== projectId && projectIsShared(destination.id) && body.allowShared !== true) {
          throw new ChatProjectError("Moving to a shared project requires explicit user consent for that destination.", 409);
        }
        if ((target.projectId ?? null) === projectId) {
          return { chatId: targetId, projectId, projectName: destination?.name ?? null };
        }
        return moveChatToProject(targetId, projectId, userId);
      });
      return Response.json({ ...result, actor: "agent", jobId });
    } catch (error) {
      if (error instanceof ChatProjectError) return Response.json({ error: error.message }, { status: error.status });
      throw error;
    }
  }
  const action = body.action === "search" ? "search" : body.action === "title" ? "title" : "update";
  if (action === "search") {
    const query = typeof body.query === "string" ? body.query.trim().slice(0, 200) : "";
    if (!query) return Response.json({ results: [] });
    const requestedLimit = typeof body.limit === "number" ? Math.floor(body.limit) : 10;
    const limit = Math.min(30, Math.max(1, requestedLimit));
    return Response.json({
      results: await searchChatsForUser(query, userId, limit),
      actor: "agent",
      jobId,
    });
  }

  if (action === "title") {
    const title = normalizeChatTitle(body.title);
    if (!title) return Response.json({ error: "title must not be empty" }, { status: 400 });
    return transaction(() => {
      const job = getJob(jobId);
      if (!job || job.chatId !== chatId || job.userId !== userId) {
        return Response.json({ error: "Invalid run context" }, { status: 403 });
      }
      // Recheck under the write lock: cancellation/revert and manual title
      // changes must not race this agent write.
      if (!internalRunLeaseAuthorized(req, jobId)) {
        return Response.json({ error: "Worker run lease is expired or invalid" }, { status: 409 });
      }
      const current = getChatMetadata(chatId, userId);
      if (!current) return Response.json({ error: "Chat not found" }, { status: 404 });
      if (current.agentTitleLocked === true
        || (current.agentTitleLocked === undefined && current.titleSource === "user")) {
        return Response.json({
          chatId,
          title: current.title,
          titleSource: current.titleSource || "user",
          updated: false,
          skipped: "agent-title-locked",
          actor: "agent",
          jobId,
        });
      }
      const updated = updateChat(chatId, { title, titleSource: "agent" }, userId, {
        titleTurnMessageId: job.messageId,
        metadataProjection: true,
      });
      if (!updated) return Response.json({ error: "Chat not found" }, { status: 404 });
      return Response.json({
        chatId,
        title: updated.title,
        titleSource: updated.titleSource || "agent",
        updated: true,
        actor: "agent",
        jobId,
      });
    });
  }

  const incoming = normalizeChatKeywords(body.keywords);
  if (!incoming.length) return Response.json({ error: "keywords must contain at least one value" }, { status: 400 });
  const mode = body.mode === "replace" ? "replace" : "add";
  const keywords = mode === "replace"
    ? incoming
    : normalizeChatKeywords([...(chat.keywords || []), ...incoming]);
  const updated = updateChat(chatId, { keywords }, userId);
  if (!updated) return Response.json({ error: "Chat not found" }, { status: 404 });
  return Response.json({
    chatId,
    keywords: updated.keywords || [],
    actor: "agent",
    jobId,
  });
}

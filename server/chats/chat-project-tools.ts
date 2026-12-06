import { CHAT_LIST_MAX_PAGE_SIZE, CHAT_LIST_PAGE_SIZE, decodeChatListCursor, encodeChatListCursor } from "@/features/chat/session/chat-list-pagination";
import { ChatProjectError, chatProjectChoices, moveChatToProject, validateChatProjectMove } from "@/server/chats/chat-projects";
import { getActiveJob, getJob } from "@/server/db/db-jobs";
import { getChatMetadata, listChatsForUser } from "@/server/db/db-store";
import { isMetisSubchat } from "@/server/db/db-subchat-inbox";
import { transaction } from "@/server/db/sqlite";
import type { Chat } from "@/server/db/store";
import { projectIsShared } from "@/server/projects/project-access";
import { getProjectAgentForChat } from "@/server/projects/project-team";
import { internalRunLeaseAuthorized } from "@/server/runtime/internal-run-lease";

type RunContext = { chatId: string; userId?: string; jobId: string };
type ProjectAction = "projects" | "list-titles" | "move-project";

function suppliedId(value: unknown): value is string {
  return typeof value === "string" && value.length <= 200 && value.trim().length > 0;
}

function listChatTitles(body: Record<string, unknown>, chat: Chat, userId: string) {
  if (chat.share?.active) {
    throw new ChatProjectError("Chat titles are unavailable from a chat shared by link.", 403);
  }
  const { projectId, limit = CHAT_LIST_PAGE_SIZE, cursor } = body;
  if (projectId !== undefined && projectId !== null && !suppliedId(projectId)) {
    throw new ChatProjectError("projectId must be an existing project ID or null.");
  }
  if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > CHAT_LIST_MAX_PAGE_SIZE) {
    throw new ChatProjectError("Invalid chat list limit.");
  }
  let after;
  if (cursor !== undefined) {
    if (typeof cursor !== "string" || cursor.length > 1024) throw new ChatProjectError("Invalid chat list cursor.");
    try {
      after = decodeChatListCursor(cursor);
      if (!after) throw new Error("Missing cursor");
    } catch {
      throw new ChatProjectError("Invalid chat list cursor.");
    }
  }
  const filter = typeof projectId === "string" ? projectId.trim() : projectId;
  const sharedProjectId = projectIsShared(chat.projectId) ? chat.projectId : undefined;
  if (sharedProjectId && filter !== undefined && filter !== sharedProjectId) {
    throw new ChatProjectError("Only this project's chat titles are available from a shared project.", 403);
  }
  const rows = listChatsForUser(userId, {
    projectId: sharedProjectId ?? filter, after, limit: limit + 1,
    sidebar: true, excludeSubchats: true,
  });
  return {
    chats: rows.slice(0, limit).map(row => ({
      id: row.id, title: row.title, projectId: row.projectId ?? null, owned: row.ownerId === userId,
    })),
    nextCursor: rows.length > limit ? encodeChatListCursor(rows[limit - 1]) : null,
  };
}

export function chatProjectTool(req: Request, context: RunContext, action: ProjectAction, body: Record<string, unknown>) {
  const { chatId, userId, jobId } = context;
  const headers = { "Cache-Control": "private, no-store" };
  if (!userId) return Response.json({ error: "Authenticated account required" }, { status: 401, headers });

  try {
    // Recheck the lease, membership, share state and destination while holding the
    // transaction, so a change of access or run state cannot race a move.
    return transaction(() => {
      const job = getJob(jobId);
      if (!job || job.chatId !== chatId || job.userId !== userId) throw new ChatProjectError("Invalid run context", 403);
      if (!internalRunLeaseAuthorized(req, jobId)) throw new ChatProjectError("Worker run lease is expired or invalid", 409);
      const current = getChatMetadata(chatId, userId);
      if (!current) throw new ChatProjectError("Chat not found", 404);
      if (current.incognito || job.incognito) throw new ChatProjectError("Project tools are unavailable in Incognito.");
      if (action === "projects") {
        return Response.json({ projects: chatProjectChoices(userId), currentProjectId: current.projectId ?? null }, { headers });
      }
      if (action === "list-titles") {
        if (job.automationId || job.parentJobId || job.projectHandoffId) {
          throw new ChatProjectError("Listing chat titles requires a direct interactive run.", 403);
        }
        return Response.json(listChatTitles(body, current, userId), { headers });
      }
      if (body.projectId !== null && !suppliedId(body.projectId)) {
        throw new ChatProjectError("projectId must be an existing project ID or null.");
      }
      if (body.chatId !== undefined && !suppliedId(body.chatId)) throw new ChatProjectError("chatId must be a valid chat ID.");
      const projectId = typeof body.projectId === "string" ? body.projectId.trim() : null;
      const targetId = typeof body.chatId === "string" ? body.chatId.trim() : chatId;

      if (targetId !== chatId) {
        if (current.share?.active || projectIsShared(current.projectId)) {
          throw new ChatProjectError("Other chats cannot be moved from a shared chat.", 403);
        }
        if (job.automationId || job.parentJobId || job.projectHandoffId) {
          throw new ChatProjectError("Moving another chat requires a direct interactive run.", 403);
        }
        const target = getChatMetadata(targetId, userId);
        if (!target || target.incognito) throw new ChatProjectError("Chat not found", 404);
        if (target.ownerId !== userId) throw new ChatProjectError("Only the chat creator can move this chat.", 403);
        if (target.archived || target.automationRunId || isMetisSubchat(targetId) || getProjectAgentForChat(targetId, userId)) {
          throw new ChatProjectError("Only regular, unarchived chats can be moved by ID.");
        }
        if (getActiveJob(targetId) || target.runStatus === "paused") {
          throw new ChatProjectError("The target chat has an active or paused run.", 409);
        }
        const destination = validateChatProjectMove(targetId, projectId, userId);
        if ((target.projectId ?? null) === projectId) {
          return Response.json({ chatId: targetId, projectId, projectName: destination?.name ?? null, actor: "agent", jobId }, { headers });
        }
        // There is no target-bound user-approval receipt for this operation yet.
        // Never interpret agent arguments as consent to disclose another transcript.
        if (destination && projectIsShared(destination.id)) {
          throw new ChatProjectError("Use the target chat's project picker to move it to a shared project.", 409);
        }
      }

      return Response.json({ ...moveChatToProject(targetId, projectId, userId), actor: "agent", jobId }, { headers });
    });
  } catch (error) {
    if (error instanceof ChatProjectError) return Response.json({ error: error.message }, { status: error.status, headers });
    throw error;
  }
}

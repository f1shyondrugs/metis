import { getJob } from "@/server/db/db-jobs";
import { getChatMetadata } from "@/server/db/db-store";
import { internalRunLeaseAuthorized } from "@/server/runtime/internal-run-lease";
import { listProjectRules, ProjectRuleError, projectRuleWritesFromRun, saveProjectRule } from "@/server/projects/project-rules";
import { transaction } from "@/server/db/sqlite";

export function projectRulesTool(
  req: Request,
  context: { chatId: string; userId?: string; jobId: string },
  body: Record<string, unknown>,
  write: boolean,
) {
  const { chatId, userId, jobId } = context;
  if (!userId) return Response.json({ error: "Authenticated account required." }, { status: 401 });
  const execute = () => {
    const job = getJob(jobId);
    if (!job || job.chatId !== chatId || job.userId !== userId) {
      throw new ProjectRuleError(403, "Invalid run context.");
    }
    if (job.status !== "running") throw new ProjectRuleError(409, "The run is not active.");
    const chat = getChatMetadata(chatId, userId);
    if (!chat) throw new ProjectRuleError(404, "Chat not found.");
    if (job.incognito || chat.incognito) {
      throw new ProjectRuleError(403, "Project rules are unavailable in Incognito.");
    }
    if (!chat.projectId) throw new ProjectRuleError(400, "The current chat is not in a project.");
    if (!write) {
      if (body.includeArchived !== undefined && typeof body.includeArchived !== "boolean") {
        throw new ProjectRuleError(400, "includeArchived must be a boolean.");
      }
      const result = listProjectRules(chat.projectId, userId, body.includeArchived === true);
      return Response.json({ ...result, canEdit: result.canEdit && projectRuleWritesFromRun(job) });
    }
    if (!projectRuleWritesFromRun(job)) {
      throw new ProjectRuleError(403, "Only direct interactive runs can change project rules.");
    }
    if (body.projectId !== chat.projectId) {
      throw new ProjectRuleError(409, "The active project changed. List its rules before writing.");
    }
    const result = saveProjectRule(chat.projectId, userId, "agent", body.id === undefined ? "add" : "edit", body);
    return Response.json({ projectId: chat.projectId, ...result });
  };

  try {
    if (!write) return execute();
    // A project move, lease loss and rule update must not race each other.
    return transaction(() => {
      if (!internalRunLeaseAuthorized(req, jobId)) {
        throw new ProjectRuleError(409, "Worker run lease is expired or invalid.");
      }
      return execute();
    });
  } catch (error) {
    if (error instanceof ProjectRuleError) {
      return Response.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }
}

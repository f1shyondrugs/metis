import { getAuthenticatedUserId, isAuthenticated } from "@/server/auth/auth";
import { getGlobalModelSettings, listChatsForUser, updateChat } from "@/server/db/db-store";
import { captureApiError } from "@/server/runtime/error-logs";
import { deleteProject, getProject, listProjectFiles, updateProject } from "@/server/projects/projects";
import { listNotes } from "@/server/agents/shared-context";
import { listSkillSettings, projectSkillSettings } from "@/server/skills/skills";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(req: Request, { params }: Params) {
  if (!(await isAuthenticated(req))) return Response.json({ error: "Unauthorized" }, { status: 401 });
  try {
  const ownerId = (await getAuthenticatedUserId(req)) ?? undefined;
  const { id } = await params;
  const project = getProject(id, ownerId);
  if (!project) return Response.json({ error: "Not found" }, { status: 404 });
  return Response.json({
    project,
    files: listProjectFiles(id, ownerId),
    notes: listNotes({ ownerId }).filter((note) => note.projectId === id),
    chats: listChatsForUser(ownerId).filter((chat) => chat.projectId === id),
    skills: listSkillSettings(projectSkillSettings(getGlobalModelSettings(ownerId), project)),
  });
  } catch (error) {
    captureApiError("/api/projects/[id] GET", error, req);
    return Response.json({ error: "Could not load your project. Try again." }, { status: 500 });
  }
}

export async function PATCH(req: Request, { params }: Params) {
  if (!(await isAuthenticated(req))) return Response.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const ownerId = (await getAuthenticatedUserId(req)) ?? undefined;
    const { id } = await params;
    const body = (await req.json().catch(() => ({}))) as {
      name?: string;
      mode?: "chat" | "agents";
      defaultModelEnabled?: boolean;
  defaultModelId?: string;
  defaultModelParams?: Array<{ id: string; value: string }>;
      icon?: string;
      color?: string;
      instructions?: string;
      memoryMode?: "default" | "project_only";
      disabledSkillIds?: string[];
      allowAgentManagement?: boolean;
      hideChatsFromAll?: boolean;
    };
    if (body.allowAgentManagement !== undefined && typeof body.allowAgentManagement !== "boolean") {
      return Response.json({ error: "allowAgentManagement must be a boolean" }, { status: 400 });
    }
    if (body.hideChatsFromAll !== undefined && typeof body.hideChatsFromAll !== "boolean") {
      return Response.json({ error: "hideChatsFromAll must be a boolean" }, { status: 400 });
    }
    const { mode: _ignoredMode, ...patch } = body;
    const project = updateProject(id, patch, ownerId);
    if (!project) return Response.json({ error: "Not found" }, { status: 404 });
    return Response.json({ project });
  } catch (error) {
    if (error instanceof Error && error.name === "InvalidProjectModel") {
      return Response.json({ error: error.message }, { status: 400 });
    }
    captureApiError("/api/projects/[id] PATCH", error, req);
    return Response.json({ error: "Could not update project" }, { status: 500 });
  }
}

export async function DELETE(req: Request, { params }: Params) {
  if (!(await isAuthenticated(req))) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const ownerId = (await getAuthenticatedUserId(req)) ?? undefined;
  const { id } = await params;
  const result = deleteProject(id, ownerId);
  if (!result) return Response.json({ error: "Not found" }, { status: 404 });
  for (const chatId of result.chatIds) updateChat(chatId, { projectId: null }, ownerId);
  return Response.json({ ok: true });
}

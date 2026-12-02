import { getAuthenticatedUserId, isAuthenticated } from "@/server/auth/auth";
import { captureApiError } from "@/server/runtime/error-logs";
import { transaction } from "@/server/db/sqlite";
import { importTeamDraft } from "@/server/projects/team-presets";
import { createProjectTeamPreset } from "@/server/projects/project-team";
import { createProject, listProjects, searchProjects } from "@/server/projects/projects";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  if (!(await isAuthenticated(req))) return Response.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const ownerId = (await getAuthenticatedUserId(req)) ?? undefined;
    const query = new URL(req.url).searchParams.get("q")?.trim() || "";
    return Response.json({ projects: query ? searchProjects(query, ownerId) : listProjects(ownerId) });
  } catch (error) {
    captureApiError("/api/projects GET", error, req);
    return Response.json({ error: "Could not list projects" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  if (!(await isAuthenticated(req))) return Response.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const ownerId = (await getAuthenticatedUserId(req)) ?? undefined;
    const body = (await req.json().catch(() => ({}))) as {
      name?: string;
      mode?: "chat" | "agents";
      defaultModelEnabled?: boolean;
  defaultModelId?: string;
  defaultModelParams?: Array<{ id: string; value: string }>;
      teamPreset?: boolean;
      teamDraft?: unknown;
      icon?: string;
      color?: string;
      instructions?: string;
      memoryMode?: "default" | "project_only";
    };
    const project = transaction(() => { const result = createProject({ ...body, ownerId }); if (result.mode === "agents") { if (body.teamDraft) importTeamDraft(result.id, body.teamDraft, ownerId); else if (body.teamPreset === true) createProjectTeamPreset(result.id, ownerId); } return result; });
    return Response.json({ project }, { status: 201 });
  } catch (error) {
    if (error instanceof Error && error.name === "InvalidProjectModel") {
      return Response.json({ error: error.message }, { status: 400 });
    }
    captureApiError("/api/projects POST", error, req);
    return Response.json({ error: "Could not create project" }, { status: 500 });
  }
}

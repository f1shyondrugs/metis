import { requiredScheduleFromBody } from "@/server/automations/schedule-body";
import {automationIconPatch} from "@/server/automations/automation-icon";
import { getAuthenticatedUserId, isAuthenticated } from "@/server/auth/auth";
import {
  createAutomation,
  listAutomations,
  modelParamsPatchFromBody,
  extendedModelParamsPatchFromBody,
  deleteAfterCompletionPatchFromBody,
} from "@/server/automations/automations";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  if (!(await isAuthenticated(req))) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const ownerId = await getAuthenticatedUserId(req);
  if (!ownerId) return Response.json({ automations: [] });
  return Response.json({ automations: listAutomations(ownerId) });
}

export async function POST(req: Request) {
  if (!(await isAuthenticated(req))) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const ownerId = await getAuthenticatedUserId(req);
  if (!ownerId) return Response.json({ error: "Account context is required" }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  try {
    const automation = createAutomation({
      ownerId,
      creator: "user",
      ...automationIconPatch(body),
      ...deleteAfterCompletionPatchFromBody(body),
      chatId: typeof body.chatId === "string" ? body.chatId : undefined,
      name: typeof body.name === "string" ? body.name : "",
      prompt: typeof body.prompt === "string" ? body.prompt : "",
      modeId: typeof body.modeId === "string" ? body.modeId : undefined,
      modelId: typeof body.modelId === "string" ? body.modelId : undefined,
      extendedModelId: typeof body.extendedModelId === "string" ? body.extendedModelId : undefined,
      ...modelParamsPatchFromBody(body),
      ...extendedModelParamsPatchFromBody(body),
      maxRunMinutes: typeof body.maxRunMinutes === "number" ? body.maxRunMinutes : undefined,
      schedule: requiredScheduleFromBody(body),
      timezone: typeof body.timezone === "string" ? body.timezone : undefined,
          projectId: typeof body.projectId === "string" ? body.projectId : body.projectId === null ? null : undefined,
    });
    return Response.json({ automation }, { status: 201 });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Could not create automation." }, { status: 400 });
  }
}

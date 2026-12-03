import { getAuthenticatedUserId } from "@/server/auth/auth";
import { listProjectRules, ProjectRuleError, projectRuleBody, saveProjectRule } from "@/server/projects/project-rules";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export async function GET(req: Request, { params }: Params) {
  const userId = await getAuthenticatedUserId(req);
  if (!userId) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  try {
    return Response.json(listProjectRules(id, userId, true));
  } catch (error) {
    if (error instanceof ProjectRuleError) return Response.json({ error: error.message }, { status: error.status });
    throw error;
  }
}

async function write(req: Request, { params }: Params, operation: "add" | "edit") {
  const userId = await getAuthenticatedUserId(req);
  if (!userId) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await params;
  try {
    const body = projectRuleBody(await req.json().catch(() => null));
    const result = saveProjectRule(id, userId, "user", operation, body);
    return Response.json(result, { status: operation === "add" && result.changed ? 201 : 200 });
  } catch (error) {
    if (error instanceof ProjectRuleError) return Response.json({ error: error.message }, { status: error.status });
    throw error;
  }
}

export function POST(req: Request, context: Params) {
  return write(req, context, "add");
}

export function PATCH(req: Request, context: Params) {
  return write(req, context, "edit");
}

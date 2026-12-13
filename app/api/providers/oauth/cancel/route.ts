import { getAuthenticatedUserId, isAuthenticated } from "@/server/auth/auth";
import { cancelOAuthFlow, getOAuthFlow } from "@/server/providers/oauth-flows";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Cancel the caller's own running OAuth sign-in so its callback port is free for the next attempt. */
export async function POST(req: Request) {
  if (!(await isAuthenticated(req))) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const ownerId = await getAuthenticatedUserId(req);
  if (!ownerId) return Response.json({ error: "A user session is required." }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as { flowId?: unknown };
  const flowId = typeof body.flowId === "string" ? body.flowId.trim() : "";
  if (!flowId) return Response.json({ error: "flowId is required." }, { status: 400 });
  const existing = getOAuthFlow(flowId, ownerId);
  if (!existing) return Response.json({ error: "OAuth flow not found." }, { status: 404 });
  // An already finished flow is not an error: closing a dialog after success must stay harmless.
  const flow = cancelOAuthFlow(flowId, ownerId) ?? existing;
  return Response.json({ flow: { ...flow, manualInputRequired: false } });
}

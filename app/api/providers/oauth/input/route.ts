import { getAuthenticatedUserId, isAuthenticated } from "@/server/auth/auth";
import { logOAuthEvent, submitOAuthManualCode } from "@/server/providers/oauth-flows";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  if (!(await isAuthenticated(req))) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const ownerId = await getAuthenticatedUserId(req);
  if (!ownerId) return Response.json({ error: "A user session is required." }, { status: 401 });
  const body = (await req.json().catch(() => ({}))) as {
    flowId?: unknown;
    code?: unknown;
  };
  if (typeof body.flowId !== "string" || typeof body.code !== "string") {
    return Response.json({ error: "flowId and code are required." }, { status: 400 });
  }
  const flow = submitOAuthManualCode(body.flowId.trim(), ownerId, body.code);
  if (!flow) return Response.json({ error: "OAuth flow not found or code is empty." }, { status: 404 });
  // Pasting into a sign-in that already ended would look like success but can never complete.
  if (flow.status === "completed" || flow.status === "error" || flow.status === "cancelled") {
    return Response.json(
      { error: flow.status === "completed" ? "This sign-in is already complete." : "This sign-in has ended. Start a new sign-in and paste the address from that attempt.", flow },
      { status: 409 },
    );
  }
  // Only the length is logged, never the pasted code or address.
  logOAuthEvent("info", "OAuth code submitted", {
    flowId: flow.id, ownerId, providerKey: flow.providerKey, context: { length: body.code.trim().length },
  });
  return Response.json({ flow });
}

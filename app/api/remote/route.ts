import { getAuthenticatedUserId, isAuthenticated } from "@/server/auth/auth";
import {
  gatewayContext,
  pollRemoteTerminal,
  runRemoteAction,
  type RemoteActionBody,
} from "@/server/devices/remote-actions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  if (!(await isAuthenticated(req))) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const ownerId = await getAuthenticatedUserId(req) ?? undefined;
  const result = await pollRemoteTerminal(ownerId, new URL(req.url));
  return Response.json(result.body, { status: result.status });
}

export async function POST(req: Request) {
  if (!(await isAuthenticated(req))) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const ownerId = await getAuthenticatedUserId(req) ?? undefined;
  if (!ownerId) return Response.json({ error: "Account context is required" }, { status: 401 });
  let isolation: ReturnType<typeof gatewayContext>;
  try {
    isolation = gatewayContext(ownerId);
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Workspace isolation is required" },
      { status: 403 },
    );
  }

  let body: RemoteActionBody;
  try {
    body = (await req.json()) as RemoteActionBody;
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const result = await runRemoteAction(ownerId, isolation, body);
  return Response.json(result.body, { status: result.status });
}

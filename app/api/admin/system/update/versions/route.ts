import { getAuthenticatedUserId, isAuthenticated } from "@/server/auth/auth";
import { config } from "@/server/runtime/config";
import { isHostAdmin } from "@/server/auth/user-access";
import { listUpdateVersions } from "@/server/updates/github-releases";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  if (!(await isAuthenticated(req))) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const userId = await getAuthenticatedUserId(req);
  if (!isHostAdmin(userId)) {
    return Response.json({ error: "Only host administrators can list installable versions." }, { status: 403 });
  }
  try {
    const versions = await listUpdateVersions(config.root, fetch);
    return Response.json(versions, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return Response.json({
      error: error instanceof Error ? error.message : "Could not list GitHub versions.",
    }, { status: 502 });
  }
}

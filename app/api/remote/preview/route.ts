import { getAuthenticatedUserId } from "@/server/auth/auth";
import { getUserAgentCwd } from "@/server/runtime/mcp";
import { requireUserExecutionIdentity } from "@/server/auth/user-access";
import { workspaceFileDownload } from "@/server/workspaces/workspace-file-download";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const ownerId = await getAuthenticatedUserId(req);
  if (!ownerId) return Response.json({ error: "Unauthorized" }, { status: 401 });
  try { requireUserExecutionIdentity(ownerId); }
  catch { return Response.json({ error: "Workspace access is required" }, { status: 403 }); }
  return workspaceFileDownload(getUserAgentCwd(ownerId), new URL(req.url).searchParams.get("path") || "", req, { inline: true });
}
export const HEAD = GET;

import { getAuthenticatedUserId, isAuthenticated } from "@/server/auth/auth";
import { config } from "@/server/runtime/config";
import { isHostAdmin } from "@/server/auth/user-access";
import { readPackageDiagnostics } from "@/server/updates/package-update-diagnostics";
import { readUpdateHistory } from "@/server/updates/update-history";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  if (!(await isAuthenticated(req))) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const userId = await getAuthenticatedUserId(req);
  if (!isHostAdmin(userId)) {
    return Response.json({ error: "Only host administrators can read update logs." }, { status: 403 });
  }
  if (new URL(req.url).searchParams.get("download") === "diagnostics") {
    return Response.json(await readPackageDiagnostics(config.dataDir), { headers: {
      "Cache-Control":"private, no-store", "Content-Disposition":'attachment; filename="metis-update-diagnostics.json"',
    } });
  }
  const entries = await readUpdateHistory(config.dataDir);
  return Response.json({ entries }, { headers: { "Cache-Control": "private, no-store" } });
}

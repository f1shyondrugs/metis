import { getAuthenticatedUserId } from "@/server/auth/auth";
import { isErrorLogLevel, isAccountLogSource, queryAccountErrorLogSummary } from "@/server/runtime/error-logs";
import { queryHostLogSummary } from "@/server/settings/settings-host-logs";
import { isHostAdmin } from "@/server/auth/user-access";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const headers = { "Cache-Control": "private, no-store" };
  const userId = await getAuthenticatedUserId(req);
  if (!userId) {
    return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  }
  const params = new URL(req.url).searchParams;
  const scope = params.get("scope") ?? "account";
  if (scope !== "account" && scope !== "host") {
    return Response.json({ error: "Invalid scope" }, { status: 400, headers });
  }
  if (scope === "host" && !isHostAdmin(userId)) {
    return Response.json({ error: "Forbidden" }, { status: 403, headers });
  }
  const source = params.get("source") ?? undefined;
  const level = params.get("level") ?? undefined;
  const sinceParam = Number(params.get("since") || "0");
  const limitParam = Number(params.get("limit"));
  if (scope === "host" && (params.has("source") || params.has("level"))) {
    return Response.json({ error: "Source and severity filters apply to account events only" }, { status: 400, headers });
  }
  if (source && !isAccountLogSource(source)) {
    return Response.json({ error: "Invalid source" }, { status: 400, headers });
  }
  if (level && !isErrorLogLevel(level)) {
    return Response.json({ error: "Invalid level" }, { status: 400, headers });
  }
  try {
    if (scope === "host") {
      const logs = await queryHostLogSummary(
        Number.isFinite(sinceParam) ? sinceParam : 0,
        Number.isFinite(limitParam) ? limitParam : 50,
      );
      return Response.json({ logs }, { headers });
    }
    const logs = queryAccountErrorLogSummary(userId, {
      since: Number.isFinite(sinceParam) ? sinceParam : undefined,
      source: isAccountLogSource(source) ? source : undefined,
      level: isErrorLogLevel(level) ? level : undefined,
      limit: Number.isFinite(limitParam) ? limitParam : undefined,
      includeDetails: params.get("details") === "1",
    });
    return Response.json({ logs }, { headers });
  } catch {
    return Response.json({ error: "Could not load application logs." }, { status: 500, headers });
  }
}

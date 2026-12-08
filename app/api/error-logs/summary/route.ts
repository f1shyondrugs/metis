import { getAuthenticatedUserId } from "@/server/auth/auth";
import { isErrorLogLevel, isAccountLogSource, queryAccountErrorLogSummary } from "@/server/runtime/error-logs";
import { queryHostLogSummary } from "@/server/settings/settings-host-logs";
import { readServiceJournal } from "@/server/settings/settings-service-journal";
import { config } from "@/server/runtime/config";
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
  if (scope !== "account" && scope !== "host" && scope !== "services") {
    return Response.json({ error: "Invalid scope" }, { status: 400, headers });
  }
  if (scope !== "account" && !isHostAdmin(userId)) {
    return Response.json({ error: "Forbidden" }, { status: 403, headers });
  }
  const source = params.get("source") ?? undefined;
  const level = params.get("level") ?? undefined;
  const sinceParam = Number(params.get("since") || "0");
  const limitParam = Number(params.get("limit"));
  if (scope !== "account" && (params.has("source") || params.has("level"))) {
    return Response.json({ error: "Source and severity filters apply to account events only" }, { status: 400, headers });
  }
  if (source && !isAccountLogSource(source)) {
    return Response.json({ error: "Invalid source" }, { status: 400, headers });
  }
  if (level && !isErrorLogLevel(level)) {
    return Response.json({ error: "Invalid level" }, { status: 400, headers });
  }
  try {
    if (scope === "services") {
      const now = Date.now();
      const cutoff = Math.min(now, Math.max(now - 7 * 86_400_000, Number.isFinite(sinceParam) ? sinceParam : 0));
      const limit = Math.max(1, Math.min(50, Math.trunc(limitParam) || 50));
      const result = await readServiceJournal(config.serviceName, cutoff, now);
      return Response.json({ journalStatus: result.status, logs: result.logs.slice(0, limit) }, { headers });
    }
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

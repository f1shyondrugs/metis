import { requireHostAdmin } from "@/server/auth/api-auth";
import { claudeReadiness, failedReadinessChecks } from "@/server/providers/claude-code/readiness";
import { logError } from "@/server/runtime/error-logs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const cache = { "Cache-Control": "private, no-store" };

// Read-only diagnostic for the Claude Code CLI integration. It exposes host paths and kernel settings,
// so it is limited to host administrators. Probes are fixed and parameterless; nothing here changes state.
export async function GET(req: Request) {
  const auth = await requireHostAdmin(req);
  if ("error" in auth && auth.error) return auth.error;
  try {
    const report = await claudeReadiness();
    const failed = failedReadinessChecks(report);
    logError({
      level: failed.length ? "warn" : "info",
      source: "api",
      userId: auth.userId,
      message: failed.length
        ? `Claude readiness check found ${failed.length} failing check(s): ${failed.join(", ")}`
        : "Claude readiness check passed",
      context: { route: "claude-readiness", mode: report.mode, ready: report.ready, failed,
        causes: Object.fromEntries(report.checks.flatMap((item) => (item.cause ? [[item.id, item.cause]] : []))) },
    });
    return Response.json(report, { headers: cache });
  } catch (error) {
    logError({
      level: "error",
      source: "api",
      userId: auth.userId,
      message: "Claude readiness check could not run",
      stack: error instanceof Error ? error.stack : undefined,
      context: { route: "claude-readiness" },
    });
    return Response.json({ error: "The Claude readiness check could not run. See Settings → Logs for details." }, { status: 500, headers: cache });
  }
}

import { getAuthenticatedUserId } from "@/server/auth/auth";
import { requestOriginAllowed } from "@/server/auth/request-network";
import { claudeEnrollment } from "@/server/providers/claude-code/enrollment-preflight";
import { claudeCliProfile, isClaudeCliConnection } from "@/server/providers/claude-code/cli-login";
import { startManagedClaudeCliSignIn } from "@/server/providers/claude-code/cli-browser-enrollment";
import { claudeTerminals } from "@/server/providers/claude-code/terminal-sessions";
import { privateTerminalOrigin } from "@/server/providers/claude-code/terminal-request";
import { withNativeRuntime } from "@/server/providers/native-sandbox";
import { getProviderConnection } from "@/server/providers/provider-connections";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

type Context = { params: Promise<{ id: string }> };
const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };

async function target(req: Request, { params }: Context) {
  const ownerId = await getAuthenticatedUserId(req);
  if (!ownerId) return { error: Response.json({ error: "Unauthorized" }, { headers, status: 401 }) };
  const { id } = await params;
  const connection = getProviderConnection(id, ownerId);
  if (!connection || !isClaudeCliConnection(connection)) {
    return { error: Response.json({ error: "CLI connection not found." }, { headers, status: 404 }) };
  }
  return { ownerId, id: connection.id };
}

export async function GET(req: Request, context: Context) {
  const result = await target(req, context);
  if (result.error) return result.error;
  const enrollment = await claudeEnrollment(req, result.id);
  if (!enrollment.available) return Response.json(enrollment, { headers });
  return Response.json("prepared" in enrollment ? { prepared: true } : "managed" in enrollment ? { managed: true } : { url: enrollment.url }, { headers });
}

export async function POST(req: Request, context: Context) {
  if (!req.headers.has("origin") || !requestOriginAllowed(req)) {
    return Response.json({ error: "Invalid request origin." }, { headers, status: 403 });
  }
  const result = await target(req, context);
  if (result.error) return result.error;
  const enrollment = await claudeEnrollment(req, result.id);
  if (!enrollment.available) return Response.json({ ...enrollment, error: enrollment.reason }, { headers, status: 503 });
  if ("prepared" in enrollment) {
    if (!privateTerminalOrigin(req)) return Response.json({ error: "Private sign-in requires HTTPS or localhost." }, { headers, status: 403 });
    const ticket = claudeTerminals.issue(result.ownerId, result.id);
    if (!ticket) return Response.json({ error: "A private sign-in is already open. Close it or retry in a minute." }, { headers, status: 409 });
    return Response.json({ ticket }, { headers, status: 201 });
  }
  if (!("managed" in enrollment)) {
    return Response.json({ error: "Use the configured external sign-in link instead." }, { headers, status: 503 });
  }
  try {
    withNativeRuntime(result.ownerId, undefined, () => claudeCliProfile(result.ownerId, result.id));
    const started = await startManagedClaudeCliSignIn(enrollment.managed, result.ownerId, result.id);
    if (started.url) return Response.json({ url: started.url }, { headers, status: 201 });
    if (started.busy) return Response.json({ error: "A sign-in is already open or the server is busy. Close it or retry in a minute." }, { headers, status: 409 });
  } catch {
    // Runtime details and any credentials remain outside HTTP responses.
  }
  return Response.json({ error: "Could not start the private Claude Code sign-in. Ask your server operator to check enrollment." }, { headers, status: 503 });
}

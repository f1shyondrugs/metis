import { getAuthenticatedUserId } from "@/server/auth/auth";
import { requestOriginAllowed } from "@/server/auth/request-network";
import { claudeCliSignInUrl } from "@/server/providers/claude-code/cli-sign-in";
import { claudeCliProfile, isClaudeCliConnection } from "@/server/providers/claude-code/cli-login";
import { managedClaudeCliSignIn, startManagedClaudeCliSignIn } from "@/server/providers/claude-code/cli-browser-enrollment";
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
  const managed = managedClaudeCliSignIn();
  if (managed) return Response.json({ managed: true }, { headers });
  return Response.json({ url: claudeCliSignInUrl(result.id) }, { headers });
}

export async function POST(req: Request, context: Context) {
  if (!req.headers.has("origin") || !requestOriginAllowed(req)) {
    return Response.json({ error: "Invalid request origin." }, { headers, status: 403 });
  }
  const result = await target(req, context);
  if (result.error) return result.error;
  const config = managedClaudeCliSignIn();
  if (!config || config.origin === req.headers.get("origin")) {
    return Response.json({ error: "A separate browser sign-in service is not configured." }, { headers, status: 503 });
  }
  try {
    withNativeRuntime(result.ownerId, undefined, () => claudeCliProfile(result.ownerId, result.id));
    const started = await startManagedClaudeCliSignIn(config, result.ownerId, result.id);
    if (started.url) return Response.json({ url: started.url }, { headers, status: 201 });
    if (started.busy) return Response.json({ error: "A sign-in is already open or the server is busy. Close it or retry in a minute." }, { headers, status: 409 });
  } catch {
    // Runtime details and any credentials remain outside HTTP responses.
  }
  return Response.json({ error: "Could not start the private Claude Code sign-in. Ask your server operator to check enrollment." }, { headers, status: 503 });
}

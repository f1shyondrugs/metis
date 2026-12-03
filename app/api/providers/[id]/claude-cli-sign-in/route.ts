import { getAuthenticatedUserId } from "@/server/auth/auth";
import { claudeCliSignInUrl } from "@/server/providers/claude-cli-sign-in";
import { isClaudeCliConnection } from "@/server/providers/claude-cli-login";
import { getProviderConnection } from "@/server/providers/provider-connections";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const options = { headers: { "Cache-Control": "private, no-store" } };
  const ownerId = await getAuthenticatedUserId(req);
  if (!ownerId) return Response.json({ error: "Unauthorized" }, { ...options, status: 401 });
  const { id } = await params;
  const connection = getProviderConnection(id, ownerId);
  if (!connection || !isClaudeCliConnection(connection)) {
    return Response.json({ error: "CLI connection not found." }, { ...options, status: 404 });
  }

  return Response.json({ url: claudeCliSignInUrl(connection.id) }, options);
}

import { bearerTokenMatches } from "@/server/auth/security";
import { takeNativeBtwContext } from "@/server/chats/run-context";
import { internalRunContextAuthorized } from "@/server/runtime/internal-run-lease";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const jobId = req.headers.get("x-ai-chat-job-id")?.trim() || "";
  const chatId = req.headers.get("x-ai-chat-id")?.trim() || "";
  const ownerId = req.headers.get("x-ai-chat-user-id")?.trim() || "";
  if (!bearerTokenMatches(req, process.env.MCP_BEARER_TOKEN) || !jobId ||
      !internalRunContextAuthorized(req, jobId)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  const context = takeNativeBtwContext(jobId, chatId, ownerId, () => internalRunContextAuthorized(req, jobId));
  return Response.json({ context }, { headers: { "Cache-Control": "private, no-store" } });
}

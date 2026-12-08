import { bearerTokenMatches } from "@/server/auth/security";
import { getJob, isJobLeaseActive } from "@/server/db/db-jobs";
import { requireUserExecutionIdentity } from "@/server/auth/user-access";
import { nativeIsolationEnabled } from "@/server/devices/native-isolation-policy";
import { getChat } from "@/server/db/db-store";
import { parseModelKey } from "@/shared/model-picker/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const denied = () => Response.json({ error: "Execution identity unavailable" }, {status: 403, headers});

export async function POST(req: Request) {
  if (!nativeIsolationEnabled() || process.platform !== "linux" || process.getuid?.() !== 0 ||
      !bearerTokenMatches(req, process.env.MCP_BEARER_TOKEN)) return denied();
  const get = (field: string) => req.headers.get(`x-ai-chat-${field}`)?.trim() || "";
  const jobId = get("job-id"), chatId = get("id"), ownerId = get("user-id");
  const worker = get("worker-id"), lease = get("lease-token");
  if (!jobId || !chatId || !ownerId || !worker || !lease) return denied();
  const belongsToRun = () => {
    const job = getJob(jobId);
    if (job?.status !== "running" || job.userId !== ownerId || job.chatId !== chatId ||
        !isJobLeaseActive(jobId, worker, lease)) return false;
    const chat = getChat(chatId, ownerId);
    return !!chat && parseModelKey(job.modelId || chat.modelId || "").providerKey === "compatible";
  };
  if (!belongsToRun()) return denied();
  try {
    // All values come from the normal account mapping and real effective-access
    // check in the trust domain of the native web service, not from caller input.
    const identity = requireUserExecutionIdentity(ownerId);
    if (!identity.uid || identity.uid < 1000 || identity.uid === 65534 || !identity.gid || !belongsToRun()) return denied();
    return Response.json({ ownerId, chatId, jobId, identity }, { headers });
  } catch {
    return denied();
  }
}

import { bearerTokenMatches } from "@/server/auth/security";
import { waitForJobUserInput } from "@/server/agents/user-question-wait";
import { getJob } from "@/server/db/db-jobs";
import { internalRunContextAuthorized } from "@/server/runtime/internal-run-lease";
import { getChat } from "@/server/db/db-store";
import { QuestionValidationError } from "@/features/chat/transcript/question-contract";
import { runtimeModeForChat } from "@/shared/contracts/runtime-mode";
import { CredentialQuestionError } from "@/packages/mcp-gateway/src/policy/credential-question-policy.mjs";
import { getHostToolPolicy } from "@/server/devices/host-tool-policy-store";
import { prepareMcpQuestion, runMcpQuestion, type McpQuestionContext } from "@/server/questions/mcp-question";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function authorized(req: Request) {
  return bearerTokenMatches(req, process.env.MCP_BEARER_TOKEN);
}

export async function POST(req: Request) {
  if (!authorized(req)) return Response.json({ error: "Unauthorized" }, { status: 401 });

  const chatId = req.headers.get("x-ai-chat-id")?.trim() || "";
  const userId = req.headers.get("x-ai-chat-user-id")?.trim() || undefined;
  const jobId = req.headers.get("x-ai-chat-job-id")?.trim() || "";
  if (!jobId) return Response.json({ error: "Unauthorized" }, { status: 401 });
  if (!internalRunContextAuthorized(req, jobId)) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const automation=req.headers.get("x-ai-chat-automation") === "1";
  const chat = chatId ? getChat(chatId, userId) : null;
  if (!chat || !jobId) return Response.json({ error: "Invalid chat context" }, { status: 400 });

  const ctx: McpQuestionContext = { req, chat, chatId, userId, jobId, automation };
  let prepared;
  try {
    prepared = await prepareMcpQuestion(ctx);
  }
  catch (error) {
    if (error instanceof CredentialQuestionError) return Response.json({ error: error.message, code: error.code }, { status: 400 });
    return Response.json({ error: error instanceof QuestionValidationError ? error.message : "Invalid form" }, { status: 400 });
  }
  if (prepared instanceof Response) return prepared;
  return runMcpQuestion(ctx, prepared);
}

// Other MCP calls use this gate before executing, including after a disconnect.
export async function GET(req: Request) {
  if (!authorized(req)) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const jobId = req.headers.get("x-ai-chat-job-id")?.trim() || "";
  const userId = req.headers.get("x-ai-chat-user-id")?.trim() || undefined;
  const chatId = req.headers.get("x-ai-chat-id")?.trim() || "";
  const job = getJob(jobId);
  if (!job || job.userId !== userId || job.chatId !== chatId || !internalRunContextAuthorized(req, jobId)) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    await waitForJobUserInput(jobId, userId, req.signal);
    const chat = getChat(chatId, userId);
    if (!chat || !internalRunContextAuthorized(req, jobId)) return Response.json({ error: "Unauthorized" }, { status: 401 });
    const hostToolPolicy = getHostToolPolicy();
    const upgraded = req.headers.get("X-Metis-Tool-Policy") === "1";
    // A mixed-version gateway must not silently ignore non-default enforcement.
    if (!upgraded && Object.values(hostToolPolicy.rules).some(rule => rule !== "inherit")) {
      return Response.json({error: "This gateway does not support the configured host tool policy."}, {status: 409});
    }
    return Response.json({ waitingForUser: false, runtimeMode: runtimeModeForChat(chat),
      ...(upgraded ? {hostToolPolicy} : {}),
    }, {headers: {"Cache-Control":"private, no-store"}});
  } catch {
    return Response.json({ error: "The run is waiting for an answer or has been stopped." }, { status: req.signal.aborted ? 499 : 409 });
  }
}

import path from "node:path";
import { z } from "zod";
import { config } from "./config";
import type { UserExecutionIdentity } from "@/server/auth/user-access";
import type { AgentJob } from "@/server/chats/jobs";
import { nativeIsolationEnabled } from "@/server/devices/native-isolation-policy";

export function usesWebExecutionIdentity(provider: string) {
  return provider === "compatible" && nativeIsolationEnabled() && process.platform === "linux" &&
    typeof process.getuid === "function" && process.getuid() !== 0;
}

const responseSchema = z.object({
  ownerId: z.string().min(1), chatId: z.string().min(1), jobId: z.string().min(1),
  identity: z.object({username: z.string().min(1), uid: z.number().int().min(1000).max(0xfffffffe),
    gid: z.number().int().positive().max(0xfffffffe), home: z.string().optional(), workspaceRoot: z.string().min(1)}).strict()
}).strict();

export async function requestWorkerExecutionIdentity(job: AgentJob): Promise<UserExecutionIdentity> {
  const worker = process.env.AI_CHAT_WORKER_ID?.trim();
  const lease = process.env.AI_CHAT_JOB_LEASE_TOKEN?.trim();
  const token = config.mcpBearerToken;
  const target = new URL(config.internalOrigin);
  // Never send the shared internal credential to a public reverse proxy or across a redirect.
  if (!token || !worker || !lease || !job.userId || !job.chatId || !job.id ||
      target.protocol !== "http:" || !["127.0.0.1", "[::1]"].includes(target.hostname) ||
      target.username || target.password) throw Error("The unprivileged compatible worker requires a local execution identity service and a current job lease.");
  const res = await fetch(new URL("/api/internal/worker-execution-identity", target), {
    method: "POST", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(15000), headers: {
      Authorization: `Bearer ${token}`,
      "x-ai-chat-job-id": job.id, "x-ai-chat-id": job.chatId, "x-ai-chat-user-id": job.userId,
      "x-ai-chat-worker-id": worker, "x-ai-chat-lease-token": lease,
    },
  });
  if (!res.ok) throw Error("The web service did not verify this run's Linux execution identity.");
  const grant = responseSchema.parse(await res.json());
  const { identity } = grant;
  if (grant.ownerId !== job.userId || grant.chatId !== job.chatId || grant.jobId !== job.id ||
      identity.uid === process.getuid?.() || identity.uid === 65534 || !path.isAbsolute(identity.workspaceRoot) ||
      (identity.home !== undefined && !path.isAbsolute(identity.home))) {
    throw Error("The execution identity does not match this run.");
  }
  return identity;
}

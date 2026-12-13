import { randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { spawn } from "node:child_process";
import { writeWorkerHeartbeat } from "@/server/runtime/worker-health";
import { appendRunEvent, cancelAgentJob, cancelChildJobs, claimNextJob, drainNextQueuedMessage, enqueueJob, getActiveJob, getJob, listChildJobs, reapExpiredJobLeases, recoverStaleJobs, requeueSwitchingJob, syncQueuedMemoryWait, updateJob } from "@/server/db/db-jobs";
import { snapshotInterruptedJob } from "@/server/runtime/recovery";
import { canDrainArchivedSubchat } from "@/server/db/db-subchat-inbox";
import { appendMessage, appendMessageInTransaction, getChat, listChatsWithQueuedMessages, updateChat } from "@/server/db/db-store";
import { expireProjectHandoffs, getProjectAgentForChat } from "@/server/projects/project-team";
import {
  claimDueAutomations,
  failAutomationClaim,
  finalizeAutomationRunForJob,
  queueAutomationRun,
  reconcileTerminalAutomationRuns,
} from "@/server/automations/automations";
import { parseWorkerConcurrency, waitForSchedulerTick } from "@/server/runtime/worker-scheduler";
import { countStartingJobs, describeWorkerMemoryAdmission, readWorkerMemoryState, workerMemoryAdmission } from "@/server/runtime/worker-memory";
import { logError } from "@/server/runtime/error-logs";
import { workerAdvancedOptions } from "@/server/settings/server-advanced-options";
import { persistWorkerFailureMessage } from "@/server/runtime/worker-failure";
import { checkGatewayHealth } from "@/server/runtime/mcp";
import { refreshConfiguredProviderRuntimes } from "@/server/providers/runtime-updates";
import { agentRuntimeDeadline, scheduleRuntimeDeadline, workerRuntimeMs } from "@/shared/contracts/agent-runtime-policy.mjs";

const concurrency = parseWorkerConcurrency(process.env.AI_CHAT_WORKER_CONCURRENCY);
let stopping = false;

function stop() {
  stopping = true;
}

function runJobInIsolatedProcess(
  claimedJob: Awaited<ReturnType<typeof claimNextJob>>,
  { workerCrashRetries, workerMaxJobSeconds }: ReturnType<typeof workerAdvancedOptions>,
) {
  if (!claimedJob) return Promise.resolve();
  const crashRetries = workerCrashRetries.effective;
  const maxJobMs = workerMaxJobSeconds.effective * 1000;
  const jobId = claimedJob.id;
  return new Promise<void>((resolveProcess, reject) => {
    const markFailed = (message: string) => {
      const beforeFailure = getJob(jobId);
      if (!beforeFailure || ["cancelled", "interrupted", "completed"].includes(beforeFailure.status)) {
        console.warn(`[ai-chat-worker] ignored child failure for terminal job ${jobId} (${beforeFailure?.status || "missing"})`);
        return;
      }
      try {
        updateJob(jobId, { status: "error", error: message });
        cancelChildJobs(jobId, beforeFailure.userId, "Parent agent failed.");
        const failedJob = getJob(jobId);
        void logError({
          level: "error",
          source: "worker",
          chatId: failedJob?.chatId,
          userId: failedJob?.userId || undefined,
          message: `Worker process failed: ${message}`,
          context: { jobId, stderrTail: stderr.slice(-2000) },
        });
      } catch (error) {
        // Failure reporting itself must never terminate the scheduler.
        console.error(`[ai-chat-worker] could not persist failure for ${jobId}`, error);
        return;
      }
      const job = getJob(jobId);
      if (job && job.status === "error") {
        appendRunEvent(job.id, job.chatId, job.userId, "error", { message });
        persistWorkerFailureMessage(job.id, message);
        updateChat(job.chatId, {
          runStatus: "error",
          runUpdatedAt: new Date().toISOString(),
          badge: "red",
        }, job.userId);
      }
    };
    const requeueUnexpectedCrash = (message: string) => {
      const current = getJob(jobId);
      if (!current || current.status !== "running") return false;
      // attempts is incremented when a job is claimed. Two crash retries means
      // at most three isolated-process attempts for the same logical run.
      if (current.attempts >= crashRetries + 1) return false;
      const resumedAt = new Date().toISOString();
      const updated = updateJob(jobId, {
        status: "queued",
        error: undefined,
        resumePrompt: "The isolated worker process crashed unexpectedly. Resume from the saved agent/chat/tool/browser state. Do not repeat completed tool calls or user-facing work.",
        resumeRequestedAt: resumedAt,
      });
      if (!updated) return false;
      updateChat(current.chatId, {
        runStatus: "running",
        runUpdatedAt: resumedAt,
        queueMessage: null,
        badge: null,
      }, current.userId);
      appendRunEvent(current.id, current.chatId, current.userId, "status", {
        status: "recovering",
        message: "Worker process restarted automatically; continuing from the last checkpoint.",
        attempt: current.attempts + 1,
      });
      void logError({
        level: "warn",
        source: "worker",
        chatId: current.chatId,
        userId: current.userId || undefined,
        message: "Unexpected worker child exit; automatically resumed the run.",
        context: { jobId, attempt: current.attempts, detail: message.slice(-1200) },
      });
      return true;
    };
    let forceKillTimer: NodeJS.Timeout | undefined;
    let stderr = "";
    const currentJob = getJob(jobId);
    const jobMaxMs = workerRuntimeMs(currentJob, maxJobMs);
    const persistedDeadline = Date.parse(currentJob?.agentRuntimeDeadlineAt || "");
    const deadline = jobMaxMs === 0 ? Infinity : Math.min(
      agentRuntimeDeadline(Date.now(), jobMaxMs),
      Number.isFinite(persistedDeadline) ? persistedDeadline : Infinity,
    );
    const releaseTimeout = scheduleRuntimeDeadline(deadline, () => {
        const timedOut = getJob(jobId);
        if (timedOut?.parentJobId || timedOut?.projectTeamId) {
          cancelAgentJob(jobId, timedOut.userId, "Agent runtime limit reached.", "runtime_limit");
        } else {
          markFailed(`Worker job exceeded the ${Math.round(jobMaxMs / 60_000)} minute limit.`);
        }
        child.kill("SIGTERM");
        forceKillTimer = setTimeout(() => child.kill("SIGKILL"), 10_000);
      });
    const child = spawn(
      process.execPath,
      [resolve("node_modules/tsx/dist/cli.mjs"), "worker-job.ts", jobId],
      {
        cwd: process.cwd(),
        env: {
          ...process.env,
          ...(claimedJob.leaseOwner ? { AI_CHAT_WORKER_ID: claimedJob.leaseOwner } : {}),
          ...(claimedJob.leaseToken ? { AI_CHAT_JOB_LEASE_TOKEN: claimedJob.leaseToken } : {}),
          AI_CHAT_PROVIDER_LIMIT_WAITER: "1",
          AI_CHAT_JOB_ID: claimedJob.id,
        },
        stdio: ["ignore", "inherit", "pipe"],
      },
    );
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr = `${stderr}${chunk.toString()}`.slice(-4_000);
    });
    child.once("error", (error) => {
      releaseTimeout();
      const message = `Could not start isolated worker: ${error instanceof Error ? error.message : String(error)}`;
      if (requeueUnexpectedCrash(message)) {
        resolveProcess();
        return;
      }
      markFailed(message);
      reject(error);
    });
    child.once("exit", (code, signal) => {
      releaseTimeout();
      if (forceKillTimer) clearTimeout(forceKillTimer);
      if (code === 0) {
        const current = getJob(jobId);
        if (current?.status === "running") {
          const message =
            "Isolated worker exited cleanly without publishing a terminal run state.";
          if (requeueUnexpectedCrash(message)) {
            console.warn(`[ai-chat-worker] ${message} Requeued ${jobId} from its durable checkpoint.`);
            resolveProcess();
            return;
          }
          markFailed(message);
        }
        resolveProcess();
        return;
      }
      const baseMessage = signal
        ? `Isolated worker exited with signal ${signal}.`
        : `Isolated worker exited with code ${code ?? "unknown"}.`;
      const detail = stderr
        .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]")
        .replace(/(api[_-]?key|access[_-]?token|refresh[_-]?token)\s*[:=]\s*\S+/gi, "$1=[redacted]")
        .split(/\r?\n/)
        .filter((line) => !/ExperimentalWarning|node --trace-warnings/i.test(line))
        .join("\n")
        .trim();
      const message = detail ? `${baseMessage} ${detail.slice(-2_000)}` : baseMessage;
      const current = getJob(jobId);
      if (!current || ["cancelled", "interrupted", "completed", "switching"].includes(current.status)) {
        resolveProcess();
        return;
      }
      if (stopping && current.status === "running") {
        const resumedAt = new Date().toISOString();
        updateJob(jobId, {
          status: "queued",
          error: undefined,
          resumePrompt: "The worker stopped intentionally. Continue from the last saved agent/chat/tool/browser state without repeating completed work.",
          resumeRequestedAt: resumedAt,
        });
        updateChat(current.chatId, {
          runStatus: "running",
          runUpdatedAt: resumedAt,
          queueMessage: null,
          badge: null,
        }, current.userId);
        appendRunEvent(current.id, current.chatId, current.userId, "status", {
          status: "recovering",
          message: "Worker stopped intentionally; the run will continue when the worker is available again.",
        });
        resolveProcess();
        return;
      }
      if (requeueUnexpectedCrash(message)) {
        resolveProcess();
        return;
      }
      markFailed(message);
      reject(new Error(message));
    });
  });
}

function reconcileSubagentParent(parentJobId: string) {
 const parent = getJob(parentJobId);
 if (!parent || parent.subagentFollowUp || !["completed", "error", "cancelled", "interrupted"].includes(parent.status)) return;
 // Normal user chats must not receive synthetic review prompts, even in Agent mode.
 // Keep reconciliation inside delegated chats and registered project-agent chats.
 if (!parent.parentJobId && !getProjectAgentForChat(parent.chatId, parent.userId)) return;
 const children = listChildJobs(parent.id, parent.userId);
 const asyncChildren = children.filter((child) => child.subagentAutoReview && !child.subagentFollowUp);
 if (!asyncChildren.length || asyncChildren.some((child) => ["queued", "running", "switching", "waiting_input", "waiting_for_user"].includes(child.status))) return;
 if (children.some((child) => child.subagentFollowUp)) return;

 const outcomes = asyncChildren.map((child) => {
 const childChat = getChat(child.chatId, child.userId);
 const assistant = childChat
 ? [...childChat.messages].reverse().find((message) => message.role === "assistant")
 : undefined;
 const state = child.status === "completed" ? "completed" : child.status;
 return `- ${child.subagentTitle || "Subagent"} (${state})${child.error ? `: ${child.error}` : assistant?.content ? `: ${assistant.content.slice(0, 2_000)}` : ""}`;
 }).join("\\n");
 const reviewPrompt = [
 "Automatic subagent lifecycle review.",
 "All asynchronous subagents for the parent run are now terminal. Inspect their outcomes and the current working tree, verify whether their requested work was actually completed, and fix or adjust incomplete, conflicting, or failed work yourself. Do not merely summarize the reports. Preserve successful changes and avoid repeating completed work.",
 "Child outcomes:",
 outcomes,
 ].join("\\n\\n");
 const messageId = randomUUID();
 const reviewJob = enqueueJob({
 chatId: parent.chatId,
 userId: parent.userId,
 message: reviewPrompt,
 messageId,
 modeId: parent.modeId,
 modelId: parent.modelId,
 extendedModelId: parent.extendedModelId,
 modelParams: parent.modelParams,
 parentJobId: parent.id,
 parentChatId: parent.chatId,
 subagentTitle: "Subagent lifecycle review",
 subagentDepth: parent.subagentDepth,
 subagentFollowUp: true,
 ...(parent.maxRuntimeMs !== undefined ? { maxRuntimeMs: parent.maxRuntimeMs } : {}),
 }, {
 beforeInsert: () => appendMessageInTransaction(parent.chatId, {
 id: messageId,
 role: "user",
 content: reviewPrompt,
 }, parent.userId),
 });
 updateChat(parent.chatId, {
 runStatus: "running",
 runUpdatedAt: new Date().toISOString(),
 queueMessage: reviewJob.queueMessage || null,
 badge: null,
 }, parent.userId);
 appendRunEvent(parent.id, parent.chatId, parent.userId, "subagent_review_queued", {
 reviewJobId: reviewJob.id,
 children: asyncChildren.map((child) => ({ jobId: child.id, status: child.status })),
 });
}

function reconcileJobLifecycle(jobId: string) {
 const job = getJob(jobId);
 if (!job || !["completed", "error", "cancelled", "interrupted"].includes(job.status)) return;
 reconcileSubagentParent(job.id);
 if (job.parentJobId) reconcileSubagentParent(job.parentJobId);
  drainPersistedChatQueues();
}

function enqueuePersistedChatFollowUp(chatId: string, userId?: string) {
  if (getActiveJob(chatId)) return null;
  try {
    const job = drainNextQueuedMessage(chatId, userId);
    if (job) {
      console.log(`[ai-chat-worker] drained queued chat message -> ${job.id} (${chatId})`);
    }
    return job;
  } catch (error) {
    if (error instanceof Error && error.name === "ActiveChatRun") return null;
    throw error;
  }
}

function drainPersistedChatQueues() {
  for (const chat of listChatsWithQueuedMessages()) {
    if (chat.archived && !canDrainArchivedSubchat(chat.ownerId, chat.id, chat.queuedMessages?.[0]?.id)) continue;
    try {
      enqueuePersistedChatFollowUp(chat.id, chat.ownerId);
    } catch (error) {
      console.error(`[ai-chat-worker] could not drain queued message for ${chat.id}`, error);
    }
  }
}

function enqueueDueAutomations() {
  for (const automation of claimDueAutomations()) {
    try {
      queueAutomationRun(automation, "scheduled");
    } catch (error) {
      failAutomationClaim(
        automation.id,
        automation.ownerId,
        error instanceof Error ? error.message : "Could not enqueue automation run.",
      );
    }
  }
}

process.on("SIGTERM", stop);
process.on("SIGINT", stop);

async function warmLiveMcp() {
  const started = Date.now();
  try {
    const health = await checkGatewayHealth();
    const ms = Date.now() - started;
    if (health.ok) {
      console.log(`[ai-chat-worker] mcp warm ${health.url} (${ms}ms)`);
    } else {
      console.warn(`[ai-chat-worker] mcp not ready ${health.detail} (${ms}ms)`);
    }
  } catch (error) {
    console.warn(`[ai-chat-worker] mcp warmup failed`, error);
  }
}

async function main() {
  writeWorkerHeartbeat();
  const heartbeat = setInterval(() => writeWorkerHeartbeat(), 5_000);
  heartbeat.unref();
  for (const expired of reapExpiredJobLeases()) {
    updateChat(expired.chatId, {
      runStatus: "running",
      runUpdatedAt: expired.updatedAt,
      queueMessage: null,
      badge: null,
    }, expired.userId);
    appendRunEvent(expired.id, expired.chatId, expired.userId, "status", {
      status: "recovering",
      message: "Worker lease expired; the run was requeued from its durable checkpoint.",
    });
  }
  const recovered = recoverStaleJobs();
  for (const job of recovered.interrupted) snapshotInterruptedJob(job);
  if (recovered.resumed.length) {
    console.log(`[ai-chat-worker] requeued ${recovered.resumed.length} orphaned run${recovered.resumed.length === 1 ? "" : "s"} after restart`);
  }
  if (recovered.interrupted.length) {
    console.log(`[ai-chat-worker] marked ${recovered.interrupted.length} orphaned run${recovered.interrupted.length === 1 ? "" : "s"} interrupted after restart`);
  }
  console.log(`[ai-chat-worker] started (concurrency: ${Number.isFinite(concurrency) ? concurrency : "unlimited"})`);
  void warmLiveMcp();
  const active = new Set<Promise<void>>();
  const starting = new Map<Promise<void>, number>();
  let lastHandoffExpiry = 0;
  let lastQueueDrain = 0;
  let waitingForMemory = false;
  let lastRuntimeRefresh = 0;
  let runtimeRefresh: Promise<void> | undefined;
  while (!stopping) {
    enqueueDueAutomations();
    if (Date.now() - lastQueueDrain > 1_000) {
      lastQueueDrain = Date.now();
      drainPersistedChatQueues();
    }
    if (Date.now() - lastHandoffExpiry > 5_000) {
      lastHandoffExpiry = Date.now();
      reconcileTerminalAutomationRuns((id, error) => console.error(`[ai-chat-worker] automation finalization ${id} failed`, error));
      expireProjectHandoffs();

    }
    const options = workerAdvancedOptions();
    const pollMs = options.workerPollMs.effective;
    const perJobMb = options.workerMemoryMb.effective === null ? "" : String(options.workerMemoryMb.effective);
    const memory = await readWorkerMemoryState();
    const freeFloorMb = String(options.workerMemoryFreeFloorMb.effective);
    let admission = workerMemoryAdmission(memory, countStartingJobs(starting.values()), perJobMb, freeFloorMb);
    const memoryBlocked = admission.additionalJobs === 0;
    if (memoryBlocked !== waitingForMemory) {
      // Log every transition with the numbers that decided it (free floor source: Server Variables).
      console.log(memoryBlocked
        ? `[ai-chat-worker] High RAM usage, waiting: queued jobs remain pending (${describeWorkerMemoryAdmission(memory, admission)})`
        : `[ai-chat-worker] memory available; accepting queued jobs (${describeWorkerMemoryAdmission(memory, admission)})`);
      waitingForMemory = memoryBlocked;
    }
    syncQueuedMemoryWait(memoryBlocked);
    if (!memoryBlocked && !runtimeRefresh && Date.now() - lastRuntimeRefresh >= 20_000) {
      lastRuntimeRefresh = Date.now();
      runtimeRefresh = refreshConfiguredProviderRuntimes()
        .catch(() => { /* first use retries independently; never block queue scheduling */ })
        .finally(() => { runtimeRefresh = undefined; });
    }
    while (!stopping && active.size < concurrency) {
      const job = claimNextJob({
        // Only an explicit request for this queued run can bypass RAM admission.
        memoryOverrideOnly: admission.additionalJobs === 0,
        // Keep one slot available for a normal interactive chat while
        // background automation/MCP work is already occupying the pool.
        interactiveOnly: Number.isFinite(concurrency) &&
          concurrency > 1 &&
          active.size >= concurrency - 1,
      });
      if (!job) break;
      console.log(`[ai-chat-worker] claimed ${job.id} (${job.chatId})`);
      const task = runJobInIsolatedProcess(job, options)
        .catch((error) => {
          console.error(`[ai-chat-worker] job ${job.id} failed`, error);
        })
        .finally(() => {
          active.delete(task);
          starting.delete(task);
          const current = getJob(job.id);
          if (current?.status === "switching") {
            requeueSwitchingJob(job.id);
          } else if (current && ["completed", "cancelled", "error", "interrupted"].includes(current.status)) {
            try {
              finalizeAutomationRunForJob(job.id);
            } catch (error) {
              console.error(`[ai-chat-worker] automation finalization ${job.id} failed; will retry`, error);
            }
            reconcileJobLifecycle(job.id);
            // Explicit cancellation pauses the user's queued follow-ups. Normal
            // completion or failure advances the FIFO so one broken run cannot
            // strand later change requests.
            if (current.status !== "cancelled") {
              enqueuePersistedChatFollowUp(current.chatId, current.userId);
            }
          }
        });
      active.add(task);
      starting.set(task, Date.now());
      admission = workerMemoryAdmission(memory, countStartingJobs(starting.values()), perJobMb, freeFloorMb);
    }
    syncQueuedMemoryWait(admission.additionalJobs === 0);
    await waitForSchedulerTick(active, concurrency, pollMs);
  }
  await Promise.all(active);
  clearInterval(heartbeat);
  writeWorkerHeartbeat("stopping");
  console.log("[ai-chat-worker] stopped");
}

main().catch((error) => {
  console.error("[ai-chat-worker] fatal", error);
  process.exitCode = 1;
});

import { runJobById } from "@/server/runtime/worker-runner";

const jobId = process.argv[2]?.trim();
if (!jobId) {
  throw new Error("A job id is required.");
}

runJobById(jobId)
  .then(() => {
    // The run has persisted its result. Lingering SDK/MCP handles must not hold
    // this one-shot child (and its scheduler slot) open.
    process.exit(0);
  })
  .catch((error) => {
    console.error(`[ai-chat-worker-job] ${jobId} failed`, error);
    process.exit(1);
  });

import type { ReleaseManifest } from "./release-manifest";
import type { UpdateJob } from "./update-job";

export const UPDATE_COMPLETION_COOKIE = "metis-update-completion";
export const UPDATE_COMPLETION_MAX_AGE = 600;
export const UPDATE_JOB_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export function completedUpdate(job: UpdateJob, manifest: ReleaseManifest, now = Date.now()) {
  if (job.status !== "ready" || !job.finishedAt ||
      !(now - Date.parse(job.finishedAt) >= 0 && now - Date.parse(job.finishedAt) < UPDATE_COMPLETION_MAX_AGE * 1000)) return null;
  const targetTag = job.toTag || (job.result?.tag !== "latest" && job.result?.tag !== "master" ? job.result?.tag : "");
  const targetCommit = job.toCommit || job.result?.commit;
  const commitMatches = /^[0-9a-f]{7,40}$/i.test(targetCommit || "") &&
    Boolean(manifest.commit?.toLowerCase().startsWith(targetCommit!.toLowerCase()));
  if (targetTag ? manifest.tag !== targetTag || (Boolean(targetCommit) && !commitMatches) : !commitMatches) return null;
  if (job.fromCommit && job.fromCommit === manifest.commit && (!job.fromTag || job.fromTag === manifest.tag)) return null;
  return { jobId: job.jobId, from: job.fromLabel || "Unknown version", to: manifest.tag || manifest.commit!.slice(0, 12) };
}

export function readReleaseChanges(changelog: string, tag: string) {
  const lines = changelog.split(/\r?\n/);
  const start = lines.findIndex(line => line.startsWith("## " + tag + " ") || line === "## " + tag);
  if (start < 0) return "";
  const end = lines.findIndex((line, index) => index > start && line.startsWith("## "));
  return lines.slice(start + 1, end < 0 ? undefined : end).join("\n").trim().slice(0, 16000);
}

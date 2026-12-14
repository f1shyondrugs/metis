import { lstatSync, readdirSync, rmdirSync, unlinkSync } from "node:fs";
import { unlink } from "node:fs/promises";
import path from "node:path";
import { chatUploadDir, saveFileAttachment, type StoredAttachment } from "@/server/chats/uploads";
import { logError } from "@/server/runtime/error-logs";
import { registerProvidedFile } from "@/server/workspaces/provided-files";

/**
 * Codex's built-in image tool (`image_gen`, ChatGPT login) writes finished images to
 * `$CODEX_HOME/generated_images/...` and only reports text. Metis copies the new files of a turn into the
 * chat as attachments, so they appear in the response gallery. Symlinks are never followed, the number and
 * size of files is bounded, and old files are pruned from the persistent Codex home.
 */
export const CODEX_GENERATED_IMAGE_LIMIT = 8;
export const CODEX_GENERATED_IMAGE_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;
const MAX_DEPTH = 4;
const MAX_ENTRIES = 2_000;
/** File systems round modification times; a small slack keeps a file written right at turn start. */
const CLOCK_SLACK_MS = 2_000;

const IMAGE_TYPES: Readonly<Record<string, string>> = Object.freeze({
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif",
});

export type GeneratedImageFile = { file: string; mimeType: string; mtimeMs: number };

export const codexGeneratedImagesDir = (home: string) => path.join(home, "generated_images");

type Visit = (file: string, extension: string, mtimeMs: number, size: number) => void;

/** Bounded walk of regular files; symlinks, special files and over-deep trees are skipped. */
function walkImages(root: string, visit: Visit) {
  let seen = 0;
  const pending: Array<{ dir: string; depth: number }> = [{ dir: root, depth: 0 }];
  while (pending.length) {
    const { dir, depth } = pending.pop()!;
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { continue; }
    for (const entry of entries) {
      if (++seen > MAX_ENTRIES) return;
      const file = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (depth < MAX_DEPTH) pending.push({ dir: file, depth: depth + 1 });
        continue;
      }
      if (!entry.isFile()) continue;
      const extension = path.extname(entry.name).toLowerCase();
      if (!IMAGE_TYPES[extension]) continue;
      try {
        const info = lstatSync(file);
        if (info.isFile() && info.size > 0) visit(file, extension, info.mtimeMs, info.size);
      } catch { /* vanished while scanning */ }
    }
  }
}

/**
 * New images of one turn. When Codex keeps a folder named after the thread, only that folder counts, so
 * a parallel chat on the same connection cannot leak its images into this one; otherwise the time window
 * decides.
 */
export function findCodexGeneratedImages(
  home: string,
  sinceMs: number,
  options: { threadId?: string | undefined; limit?: number } = {},
): { images: GeneratedImageFile[]; truncated: boolean } {
  const base = codexGeneratedImagesDir(home);
  let root = base;
  if (options.threadId && /^[A-Za-z0-9_-]{1,128}$/.test(options.threadId)) {
    const scoped = path.join(base, options.threadId);
    try { if (lstatSync(scoped).isDirectory()) root = scoped; } catch { /* no per-thread folder */ }
  }
  const found: GeneratedImageFile[] = [];
  walkImages(root, (file, extension, mtimeMs) => {
    if (mtimeMs >= sinceMs - CLOCK_SLACK_MS) found.push({ file, mimeType: IMAGE_TYPES[extension]!, mtimeMs });
  });
  found.sort((a, b) => a.mtimeMs - b.mtimeMs || a.file.localeCompare(b.file));
  const limit = options.limit ?? CODEX_GENERATED_IMAGE_LIMIT;
  return { images: found.slice(0, limit), truncated: found.length > limit };
}

/** Remove images older than the retention window and then-empty folders; never leaves the images folder. */
export function pruneCodexGeneratedImages(home: string, now = Date.now(), maxAgeMs = CODEX_GENERATED_IMAGE_MAX_AGE_MS): number {
  const base = codexGeneratedImagesDir(home);
  let removed = 0;
  walkImages(base, (file, _extension, mtimeMs) => {
    if (now - mtimeMs <= maxAgeMs) return;
    try { unlinkSync(file); removed += 1; } catch { /* keep it for the next run */ }
  });
  // Deepest folders first; rmdir only succeeds on empty folders.
  const directories: string[] = [];
  const collect = (dir: string, depth: number) => {
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (entry.isDirectory() && !entry.isSymbolicLink() && depth < MAX_DEPTH) {
        const child = path.join(dir, entry.name);
        collect(child, depth + 1);
        directories.push(child);
      }
    }
  };
  collect(base, 0);
  for (const dir of directories) { try { rmdirSync(dir); } catch { /* not empty */ } }
  return removed;
}

export type AttachGeneratedImagesResult = { attached: StoredAttachment[]; skipped: number; truncated: boolean };

/**
 * Copy this turn's new images into the chat and register them on the active assistant message. Failures of
 * single files never fail the turn; every outcome is logged without paths or contents.
 */
export async function attachCodexGeneratedImages(input: {
  home: string;
  sinceMs: number;
  threadId?: string | undefined;
  chatId: string;
  jobId: string;
  ownerId?: string | undefined;
}): Promise<AttachGeneratedImagesResult> {
  const result: AttachGeneratedImagesResult = { attached: [], skipped: 0, truncated: false };
  const trace = { route: "codex-generated-images", jobId: input.jobId };
  try {
    try { pruneCodexGeneratedImages(input.home); } catch { /* retention is best effort */ }
    const { images, truncated } = findCodexGeneratedImages(input.home, input.sinceMs, { threadId: input.threadId });
    result.truncated = truncated;
    for (const [index, image] of images.entries()) {
      let stored: StoredAttachment | undefined;
      try {
        stored = await saveFileAttachment(
          input.chatId, image.file,
          { name: `generated-image-${index + 1}${path.extname(image.file).toLowerCase()}`, mimeType: image.mimeType },
          input.ownerId,
        );
        registerProvidedFile(input.chatId, input.jobId, input.ownerId, stored);
        result.attached.push(stored);
      } catch (error) {
        result.skipped += 1;
        if (stored) await unlink(path.join(chatUploadDir(input.chatId, input.ownerId), stored.storedName)).catch(() => undefined);
        logError({
          level: "warn", source: "worker", chatId: input.chatId, ...(input.ownerId ? { userId: input.ownerId } : {}),
          message: "Codex generated image could not be attached",
          context: { ...trace, reason: error instanceof Error ? error.message.slice(0, 120) : "unknown" },
        });
      }
    }
    if (images.length || truncated) {
      logError({
        level: "info", source: "worker", chatId: input.chatId, ...(input.ownerId ? { userId: input.ownerId } : {}),
        message: "Codex generated images attached to the chat",
        context: { ...trace, attached: result.attached.length, skipped: result.skipped, truncated },
      });
    }
  } catch (error) {
    logError({
      level: "warn", source: "worker", chatId: input.chatId, ...(input.ownerId ? { userId: input.ownerId } : {}),
      message: "Codex generated images could not be collected",
      context: { ...trace, reason: error instanceof Error ? error.message.slice(0, 120) : "unknown" },
    });
  }
  return result;
}

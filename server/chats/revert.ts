import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import type { ChatMessage, ToolPart } from "@/server/db/store";
import { editedFileFromTool } from "@/features/chat/transcript/edited-files";
import {readSafeFile,ensureSafeDirectory,writeSafeFile,unlinkSafeFile} from "@/server/workspaces/safe-file-read";

const MAX_ROLLBACK_BYTES = 10 * 1024 * 1024;

export type RevertFileResult =
  | { status: "reverted"; path: string; action: "write" | "delete" }
  | { status: "conflict"; path: string; reason: string }
  | { status: "warning"; path: string; reason: string };

function isInside(root: string, candidate: string) {
  const relative = path.relative(root, candidate);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

export function resolveAgentPath(rawPath: string, agentCwd: string): string | null {
  if (!rawPath.trim()) return null;
  const root = path.resolve(agentCwd);
  const candidate = path.resolve(root, rawPath);
  if (!isInside(root, candidate) || candidate === root) return null;

  try {
    const realRoot = realpathSync(root);
    const existing = existsSync(candidate)
      ? candidate
      : path.dirname(candidate);
    const realExisting = realpathSync(existing);
    if (!isInside(realRoot, realExisting)) return null;
  } catch {
    return null;
  }
  return candidate;
}

// null means present or inaccessible but unverifiable; undefined means absent.
function readCurrent(filePath: string): string | null | undefined {
  let current;
  try {
    current = lstatSync(filePath);
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT" ? undefined : null;
  }
  if (!current.isFile() || current.size > MAX_ROLLBACK_BYTES) return null;
  try {
    return readSafeFile(filePath, MAX_ROLLBACK_BYTES).toString("utf8");
  } catch {
    return null;
  }
}

function writeRollback(filePath: string, content: string, mode?: number) {
  if (Buffer.byteLength(content, "utf8") > MAX_ROLLBACK_BYTES) {
    throw new Error("rollback content exceeds size limit");
  }
  ensureSafeDirectory(path.dirname(filePath),{mode:0o755});
  writeSafeFile(filePath,content,{mode:(mode??0o644)&0o777});
}

function recoverBeforeFromEditInput(tool: ToolPart, current: string | undefined, after: string | undefined) {
  if (typeof current !== "string" || typeof after !== "string" || current !== after || typeof tool.input !== "string") {
    return undefined;
  }
  try {
    const input = JSON.parse(tool.input) as { edits?: unknown };
    if (!Array.isArray(input.edits)) return undefined;
    let recovered = current;
    for (let index = input.edits.length - 1; index >= 0; index -= 1) {
      const edit = input.edits[index];
      if (!edit || typeof edit !== "object") return undefined;
      const oldText = (edit as { oldText?: unknown }).oldText;
      const newText = (edit as { newText?: unknown }).newText;
      if (typeof oldText !== "string" || typeof newText !== "string") return undefined;
      const position = recovered.indexOf(newText);
      if (position < 0) return undefined;
      recovered = `${recovered.slice(0, position)}${oldText}${recovered.slice(position + newText.length)}`;
    }
    return recovered !== current ? recovered : undefined;
  } catch {
    return undefined;
  }
}

export function revertEditTool(tool: ToolPart, agentCwd: string): RevertFileResult {
  const editedFile = editedFileFromTool(tool);
  if (editedFile && editedFile.target !== "server") {
    return { status: "warning", path: editedFile.path, reason: "remote file rollback requires its original device" };
  }
  const filePath = tool.path ? resolveAgentPath(tool.path, agentCwd) : null;
  const displayPath = tool.path || tool.name;
  if (!filePath) {
    return { status: "warning", path: displayPath, reason: "path is outside the agent workspace" };
  }

  let before = tool.diff?.before;
  const after = tool.diff?.after;
  if (typeof before !== "string" && typeof after !== "string") {
    return { status: "conflict", path: displayPath, reason: "no complete before/after snapshot" };
  }
  const current = readCurrent(filePath);
  if (current === null) {
    return { status: "conflict", path: displayPath, reason: "cannot verify current file contents" };
  }
  before = recoverBeforeFromEditInput(tool, current, after) ?? before;
  if (current !== after) {
    return { status: "conflict", path: displayPath, reason: "current file differs from recorded result" };
  }

  try {
    if (typeof before === "string") {
      const mode = existsSync(filePath) ? statSync(filePath).mode & 0o777 : undefined;
      writeRollback(filePath, before, mode);
      return { status: "reverted", path: displayPath, action: "write" };
    }
    if (existsSync(filePath)) unlinkSafeFile(filePath);
    return { status: "reverted", path: displayPath, action: "delete" };
  } catch (error) {
    return {
      status: "warning",
      path: displayPath,
      reason: error instanceof Error ? error.message : "could not write rollback",
    };
  }
}

export function revertMessages(
  messages: ChatMessage[],
  agentCwd: string,
) {
  const revertedFiles: RevertFileResult[] = [];
  const nonReversibleNames: string[] = [];
  const nonReversibleTools: ToolPart[] = [];
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const tools = messages[i].tools ?? [];
    for (let j = tools.length - 1; j >= 0; j -= 1) {
      const tool = tools[j];
      if (tool.kind === "edit") {
        revertedFiles.push(revertEditTool(tool, agentCwd));
      } else {
        nonReversibleNames.push(tool.name);
        nonReversibleTools.push(tool);
      }
    }
  }

  return {
    revertedFiles,
    nonReversibleNames,
    nonReversibleTools,
  };
}

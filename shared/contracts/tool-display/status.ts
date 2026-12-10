// Tool run status and tool kind vocabulary shared by every tool-display module.
const RUNNING_TOOL_STATUSES = new Set([
  "running",
  "in_progress",
  "pending",
  "started",
  "executing",
  "queued",
]);

export function isToolRunning(status?: string): boolean {
  return Boolean(status && RUNNING_TOOL_STATUSES.has(status.toLowerCase()));
}

export type ToolKind =
  | "plan"
  | "edit"
  | "read"
  | "shell"
  | "subagent"
  | "mcp"
  | "canvas"
  | "note"
  | "todo"
  | "automation"
  | "browser"
  | "memory"
 | "compaction"
  | "other";

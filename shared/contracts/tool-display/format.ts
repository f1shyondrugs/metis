// Tool text truncation, file diffs, group labels, memory cards and thought durations.
import { isMemoryScope } from "@/shared/contracts/memory-scopes.mjs";
import { asRecordOrUndefined as asRecord } from "@/shared/utils/record";
import { isToolRunning } from "./status";
import { innerToolName, nonEmptyString, unwrapToolRecord } from "./payload";
import { resolveToolAction } from "./action";
import type { ToolActionCategory } from "./action";

function countedLabel(count: number, one: string, many: string): string {
  return count === 1 ? `1 ${one}` : `${count} ${many}`;
}

export function truncateToolText(value: string, max = 2400): string {
  if (value.length <= max) return value;
  const keepHead = Math.max(800, Math.floor(max * 0.7));
  const keepTail = Math.max(400, max - keepHead - 80);
  const omitted = value.length - keepHead - keepTail;
  return `${value.slice(0, keepHead)}\n… [${omitted} chars omitted]\n${value.slice(-keepTail)}`;
}

export function compactFileDiff(before?: string, after?: string, contextLines = 2): string {
  if (before == null && after == null) return "";
  if ((before ?? "") === (after ?? "")) return "(no line changes)";
  const beforeLines = (before ?? "").split("\n");
  const afterLines = (after ?? "").split("\n");
  let start = 0;
  while (start < beforeLines.length && start < afterLines.length && beforeLines[start] === afterLines[start]) {
    start += 1;
  }
  let beforeEnd = beforeLines.length;
  let afterEnd = afterLines.length;
  while (beforeEnd > start && afterEnd > start && beforeLines[beforeEnd - 1] === afterLines[afterEnd - 1]) {
    beforeEnd -= 1;
    afterEnd -= 1;
  }
  const from = Math.max(0, start - contextLines);
  const afterTo = Math.min(afterLines.length, afterEnd + contextLines);
  const lines = [`@@ -${from + 1},${Math.min(beforeLines.length, beforeEnd + contextLines) - from} +${from + 1},${afterTo - from} @@`];
  for (let index = from; index < start; index += 1) lines.push(` ${beforeLines[index]}`);
  for (let index = start; index < beforeEnd; index += 1) lines.push(`-${beforeLines[index]}`);
  for (let index = start; index < afterEnd; index += 1) lines.push(`+${afterLines[index]}`);
  for (let index = afterEnd; index < afterTo; index += 1) lines.push(` ${afterLines[index]}`);
  return truncateToolText(lines.join("\n"), 4000);
}

export function toolGroupLabel(tools: Array<{ name?: string; kind?: string }>): string {
  if (tools.length <= 0) return "Tools";
  if (tools.length === 1) return "Tool";

  const counts: Record<ToolActionCategory, number> = {
    file: 0,
    search: 0,
    edit: 0,
    shell: 0,
    browser: 0,
    memory: 0,
    tool: 0,
  };
  for (const tool of tools) {
    counts[resolveToolAction(tool.name, tool.kind).category] += 1;
  }

  const parts: string[] = [];
  if (counts.file) {
    parts.push(counts.file === 1 ? "Explored 1 file" : `Explored ${counts.file} files`);
  }
  if (counts.search) parts.push(countedLabel(counts.search, "search", "searches"));
  if (counts.edit) parts.push(countedLabel(counts.edit, "edit", "edits"));
  if (counts.shell) parts.push(countedLabel(counts.shell, "command", "commands"));
  if (counts.browser) parts.push(countedLabel(counts.browser, "browser tool", "browser tools"));
  if (counts.memory) parts.push(countedLabel(counts.memory, "memory", "memories"));
  if (counts.tool) parts.push(countedLabel(counts.tool, "tool", "tools"));
 return parts.join(", ") || "Tools";
}


export function memoryCardFromPayload(
  name: string,
  input?: unknown,
  result?: unknown,
  status?: string,
): { title: string; body: string } {
  const inner = innerToolName(name, input, result).toLowerCase();
  const resultRecord = unwrapToolRecord(result) || {};
  const structured = unwrapToolRecord(resultRecord.structuredContent);
  const record = structured ? { ...resultRecord, ...structured } : resultRecord;
  const inputRecord = unwrapToolRecord(input) || {};
  const contentFrom = (entry: Record<string, unknown>): string | undefined => {
    const memory = asRecord(entry.memory);
    return nonEmptyString(memory?.content)
      || nonEmptyString(memory?.text)
      || nonEmptyString(entry.content)
      || nonEmptyString(entry.text);
  };
  const list = Array.isArray(record.memories)
    ? record.memories
    : Array.isArray(record.items) ? record.items : [];
  const contents = list.flatMap((item) => {
    if (typeof item === "string" && item.trim()) return [item.trim()];
    const content = contentFrom(asRecord(item) || {});
    return content ? [content] : [];
  });
  const isList = /list/.test(inner);
  const isDelete = /(delete|remove)/.test(inner);
  // The response reports the effective scope, including server-selected defaults.
  // Older payloads without a scope stay generic rather than guessing a default.
  const scope = [record.scope, asRecord(record.memory)?.scope, inputRecord.scope]
    .find(isMemoryScope);
  const scopeLabel = scope === "chat" ? "Chat " : scope === "project" ? "Project " : scope === "global" ? "Global " : "";
  const label = `${scopeLabel}${isList && contents.length !== 1 ? "Memories" : "Memory"}`;
  const isEdit = /(edit|update)/.test(inner);
  const isSave = /(add|create|remember)/.test(inner);
  const running = isToolRunning(status) && result === undefined;
  const title = running
    ? `${isList ? "Listing" : isDelete ? "Deleting" : isEdit ? "Updating" : isSave ? "Saving" : "Reading"} ${label}…`
    : isList ? label
    : isDelete ? `Deleted ${label}`
    : isEdit ? `Updated ${label}`
    : isSave ? `Saved ${label}`
    : label;
  // Mutation acknowledgements can contain only an ID/success flag. In that
  // case show the submitted content, while preferring the actual stored text.
  const single = contentFrom(record) || (!isList ? contentFrom(inputRecord) : undefined);
  const error = nonEmptyString(record.error);
  if (error || record.isError === true || status === "failed" || status === "error") {
    return { title: `${scopeLabel}Memory Failed`, body: error || "Memory operation failed" };
  }
  if (isList && !contents.length && !single) return { title, body: "No memories" };
  const body = contents.length
    ? (contents.length === 1 ? contents[0] : contents.map((item) => `• ${item}`).join("\n"))
    : single || (isDelete ? "Memory deleted" : "Memory content unavailable");
  return { title, body };
}

export function formatThoughtDuration(ms?: number): string | null {
 if (ms == null || !Number.isFinite(ms) || ms <= 0) return null;
 if (ms < 1000) return `${Math.round(ms)}ms`;
 const s = ms / 1000;
 if (s < 10 && !Number.isInteger(s)) return `${s.toFixed(1)}s`;
 return `${Math.round(s)}s`;
}

export function activityGroupLabel(
 tools: Array<{ name?: string; kind?: string }>,
 thinking?: { done?: boolean; durationMs?: number } | null,
): string {
 const duration = formatThoughtDuration(thinking?.durationMs ?? undefined);
 const thought = thinking
 ? (thinking.done === false
 ? (duration ? `Thinking for ${duration}` : "Thinking")
 : (duration ? `Thought for ${duration}` : "Thought"))
 : null;
 const toolsLabel = tools.length ? toolGroupLabel(tools) : null;
 if (thought && toolsLabel) return `${thought} — ${toolsLabel}`;
 return thought || toolsLabel || "Tools";
}


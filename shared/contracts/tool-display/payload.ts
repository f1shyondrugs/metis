// Parsing of tool input/result payloads: unwrapping envelopes, tool kind classification, todos, plans and note references.
import { isSubagentControlName, isSubagentSpawnName } from "@/shared/contracts/subagent-bar";
import { isMcpWrapperName } from "@/shared/contracts/tool-kind";
import { parseInternalLink } from "@/shared/references/internal-link";
import { noteDisplayTitle } from "@/shared/references/notes-tree";
import { noteLinkFields } from "@/shared/references/note-reference";
import { asRecordOrUndefined as asRecord } from "@/shared/utils/record";
import { isToolRunning } from "./status";
import type { ToolKind } from "./status";

export function nonEmptyString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function parseToolValue(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (!trimmed) return value;
  try {
    return JSON.parse(trimmed);
  } catch {
    return value;
  }
}

export function unwrapToolRecord(value: unknown, depth = 0): Record<string, unknown> | undefined {
  if (depth > 5) return asRecord(value);
  const parsed = parseToolValue(value);
  const record = asRecord(parsed);
  if (!record) return undefined;
  const nestedText = Array.isArray(record.content)
    ? record.content
      .map((item) => {
        const block = asRecord(item);
        const text = block?.text;
        if (typeof text === "string") return text;
        const inner = asRecord(text);
        return typeof inner?.text === "string" ? inner.text : "";
      })
      .filter(Boolean)
      .join("\n")
    : typeof record.content === "string"
      ? record.content
      : "";
  if (nestedText.trim().startsWith("{") || nestedText.trim().startsWith("[")) {
    const inner = unwrapToolRecord(nestedText, depth + 1);
    if (inner) return { ...record, ...inner };
  }
  for (const key of Object.keys(record)) {
    if (/ToolCall$/i.test(key) || /^(call_mcp_tool|CallMcpTool)$/i.test(key)) {
      const inner = unwrapToolRecord(record[key], depth + 1);
      if (inner) Object.assign(record, inner);
    }
  }
  for (const key of ["value", "result", "output", "args", "arguments", "input", "data", "params", "structuredContent", "structured_content"]) {
    if (record[key] == null) continue;
    const inner = unwrapToolRecord(record[key], depth + 1);
    if (inner) Object.assign(record, inner);
  }
  return record;
}

/** Read saved note identities from actual MCP results, including older nested envelopes. */
export function noteReferencesFromToolPayload(result: unknown, status?: string): Array<{id:string;title:string;noteLink:string}> {
  if (isToolRunning(status) && result === undefined || /^(error|failed|declined|canceled|cancelled)$/i.test(status || "")) return [];
  const record = unwrapToolRecord(result);
  if (!record || record.isError === true || record.error) return [];
  const structured = unwrapToolRecord(record.structuredContent);
  const value = structured ? {...record,...structured} : record;
  if (value.isError === true || value.error) return [];
  const candidates = [value.note, ...(Array.isArray(value.notes) ? value.notes : [])];
  const found = new Map<string, {id:string;title:string;noteLink:string}>();
  for (const candidate of candidates) {
    const note = asRecord(candidate);
    if (typeof note?.id !== "string") continue;
    const title = typeof note.title === "string" ? noteDisplayTitle(note.title).trim() || "Untitled note" : "Untitled note";
    const {noteLink} = noteLinkFields({id:note.id,title});
    if (!parseInternalLink(noteLink)) continue;
    found.set(note.id,{id:note.id,title,noteLink});
  }
  return [...found.values()];
}

function normalizeTodoStatus(status?: string): string | undefined {
  if (!status) return undefined;
  const value = status.trim();
  if (/^in[_\s-]?progress$/i.test(value)) return "in_progress";
  if (/^(complete[d]?|done)$/i.test(value)) return "completed";
  if (/^(cancel(led)?|cancelled)$/i.test(value)) return "cancelled";
  return value;
}

export function nestedRecord(record: Record<string, unknown>, key: string): Record<string, unknown> {
  return asRecord(record[key]) || {};
}

function todosFromList(list: unknown): Array<{ id?: string; content: string; status?: string }> {
  if (!Array.isArray(list)) return [];
  return list.flatMap((item) => {
    if (typeof item === "string" && item.trim()) return [{ content: item.trim() }];
    const entry = asRecord(item);
    if (!entry) return [];
    const content = [entry.content, entry.text, entry.title, entry.task]
      .find((value): value is string => typeof value === "string" && Boolean(value.trim()));
    if (!content) return [];
    const status = normalizeTodoStatus(typeof entry.status === "string" ? entry.status : undefined);
    return [{
      ...(typeof entry.id === "string" ? { id: entry.id } : {}),
      content,
      ...(status ? { status } : {}),
    }];
  });
}

export function innerToolName(name: string, input?: unknown, result?: unknown): string {
  const outer = (name || "").trim() || "tool";
  const outerKey = outer.replace(/^(mcp[_:-])?(gateway[_:-])?/i, "");
  const isWrapper = /^(mcp|call_mcp_tool|callmcptool)$/i.test(outerKey);
  if (!isWrapper) return outer;
  const record = unwrapToolRecord(input) || unwrapToolRecord(result);
  const nested = [record?.toolName, record?.tool_name, record?.name, record?.tool]
    .find((value): value is string => typeof value === "string" && Boolean(value.trim()));
  return (nested || outer).trim();
}

function routedMcpServer(value: unknown, depth = 0): string | undefined {
  if (depth > 5) return undefined;
  const record = asRecord(parseToolValue(value));
  if (!record) return undefined;
  const server = nonEmptyString(record.server);
  const tool = [record.tool, record.toolName, record.tool_name].some(nonEmptyString);
  // Read the routing envelope before tool arguments, which can have their own server.
  if (server && tool) return server;
  const wrappers = Object.keys(record).filter(key => /ToolCall$/i.test(key) || isMcpWrapperName(key));
  for (const key of [...wrappers, "input", "args", "arguments", "params", "value"]) {
    const nested = routedMcpServer(record[key], depth + 1);
    if (nested) return nested;
  }
  return undefined;
}

export function toolSourceLabel(tool: {name: string; input?: unknown; kind?: string; source?: string}): string | null {
  if (tool.source === "native") return "CLI";
  const qualified = tool.name.match(/(?:^|\.)mcp__([^]+?)__(.+)$/);
  if (qualified && !isMcpWrapperName(qualified[2])) return qualified[1] === "metis_ai" ? "Metis" : qualified[1];
  if (tool.source === "mcp" || qualified || isMcpWrapperName(tool.name)) {
    const server = routedMcpServer(tool.input);
    if (server) return server;
    if (qualified) return qualified[1] === "metis_ai" ? "Metis" : qualified[1];
  }
  return tool.source === "mcp" && tool.kind !== "mcp" ? "Metis" : null;
}

export function classifyToolKind(name: string, input?: unknown, result?: unknown): ToolKind {
  const inner = innerToolName(name, input, result);
  const value = `${inner} ${name}`.toLowerCase();
  if (/compaction|context[ _-]?compact/.test(value)) return "compaction";
 if (/(todo)/.test(value)) return "todo";
  if (value.includes("automation")) return "automation";
  if (/(note)/.test(value)) return "note";
  if (/(memory|remember)/.test(value)) return "memory";
  if (/(browser|navigate|playwright|webfetch)/.test(value)) return "browser";
  if (value.includes("edit_plan") || /(?:\b|__)create_plan\b/.test(value)) return "plan";
  if (value.includes("edit_canvas") || /(?:\b|__)create_canvas\b/.test(value)) return "canvas";
  if (isSubagentControlName(value) || isSubagentControlName(inner)) return "mcp";
  if (isSubagentSpawnName(value) || isSubagentSpawnName(inner)) return "subagent";
  if (/\bplan\b/.test(value)) return "plan";
  if (/(edit|write|patch|replace|create_file|delete|remove|unlink)/.test(value)) return "edit";
  if (/(read|search|list|glob|grep)/.test(value)) return "read";
  if (/(shell|terminal|command|exec|run)/.test(value)) return "shell";
  if (/(mcp|connector|integration|getmcptools|call_mcp)/.test(value)) return "mcp";
  if (value.includes("canvas")) return "canvas";
  return "other";
}

export function todosFromToolPayload(
  input?: string,
  result?: string,
): Array<{ id?: string; content: string; status?: string }> | undefined {
  for (const raw of [input, result]) {
    if (!raw) continue;
    const record = unwrapToolRecord(raw);
    const list = record?.todos ?? record?.items ?? record?.tasks ?? record?.todoList;
    const todos = todosFromList(list);
    if (Array.isArray(list)) return todos;
  }
  return undefined;
}

export function planFromToolPayload(input?: string, result?: string, detail?: string): {
  title: string;
  content: string;
  workspaceLink?: string;
} | undefined {
  let content = "";
  let workspaceLink = "";
  let fallbackContent = "";
  const titles: string[] = [];

  for (const source of [result, input, detail]) {
    if (!source) continue;
    const record = unwrapToolRecord(source);
    if (record) {
      const plan = nestedRecord(record, "plan");
      const value = nestedRecord(record, "value");
      content ||= [
        record.content,
        record.plan,
        plan.content,
        value.content,
        value.plan,
      ].map(nonEmptyString).find(Boolean) || "";
      for (const candidate of [
        record.title,
        record.name,
        plan.title,
        plan.name,
        value.title,
        value.name,
      ].map(nonEmptyString)) {
        if (candidate) titles.push(candidate);
      }
      const sourceId = nonEmptyString(record.id) || nonEmptyString(plan.id) || nonEmptyString(value.id);
      workspaceLink ||= [
        record.workspaceLink,
        plan.workspaceLink,
        value.workspaceLink,
      ].map(nonEmptyString).find(Boolean) || (sourceId ? `workspace://plan/${sourceId}` : "");
    } else if (!fallbackContent && source.trim() && !source.trim().startsWith("{")) {
      fallbackContent = source.trim();
    }
  }

  content ||= fallbackContent;
  if (!content && !workspaceLink) return undefined;
  return {
    title: titles.find((candidate) => candidate !== "Plan") || titles[0] || "Plan",
    content,
    ...(workspaceLink ? { workspaceLink } : {}),
  };
}

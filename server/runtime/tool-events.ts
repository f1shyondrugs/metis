import type { ToolPart } from "@/server/db/types";
import { payloadRecord } from "@/shared/contracts/agent-payload";
import { subagentMetadataFromTool } from "@/shared/contracts/subagent-tool";
import { classifyTool, resolveMcpToolName } from "@/shared/contracts/tool-kind";

// Pure helpers that normalise provider tool events (call ids, names, args,
// results, status) and extract attachments, subagents, workspaces and
// automations from tool results. Used by the worker runner's event ingestion.

const asRecord = (value: unknown) => payloadRecord(value);

export function toolNameFromDelta(update: {
  callId?: string;
  toolCall?: { type?: string; args?: unknown; result?: unknown };
}) {
  const toolCall = update.toolCall || {};
  const args = asRecord(toolCall.args);
  const typeName = typeof toolCall.type === "string" ? toolCall.type : "";
  if (typeName === "mcp") {
    return resolveMcpToolName(
      typeName,
      args,
      (typeof args.toolName === "string" && args.toolName) ||
        (typeof args.providerIdentifier === "string" && args.providerIdentifier) ||
        "mcp",
    );
  }
  return resolveMcpToolName(typeName || "tool", args);
}

export type ProvidedAttachment = {
  id: string;
  name: string;
  mimeType: string;
  kind: "image" | "file";
  storedName: string;
  size: number;
};

export function extractProvidedAttachment(value: unknown): ProvidedAttachment | null {
  if (typeof value === "string") {
    try {
      return extractProvidedAttachment(JSON.parse(value));
    } catch {
      return null;
    }
  }
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (record.attachment) return extractProvidedAttachment(record.attachment);
  if (
    typeof record.id === "string" &&
    typeof record.name === "string" &&
    typeof record.mimeType === "string" &&
    (record.kind === "image" || record.kind === "file") &&
    typeof record.storedName === "string" &&
    typeof record.size === "number"
  ) {
    return {
      id: record.id,
      name: record.name,
      mimeType: record.mimeType,
      kind: record.kind,
      storedName: record.storedName,
      size: record.size,
    };
  }
  if (Array.isArray(record.content)) {
    for (const item of record.content) {
      const attachment = extractProvidedAttachment(item);
      if (attachment) return attachment;
      if (item && typeof item === "object" && "text" in item) {
        const textAttachment = extractProvidedAttachment((item as { text?: unknown }).text);
        if (textAttachment) return textAttachment;
      }
    }
  }
  return null;
}

export function extractSubagent(
  name: string,
  args: unknown,
  result: unknown,
): ToolPart["subagent"] | undefined {
  const resolved = resolveMcpToolName(name, args);
  return subagentMetadataFromTool(resolved, args, result, classifyTool(resolved));
}

export function normalizeToolId(value: string) {
  return value.trim().replace(/\s+/g, "");
}

function toolEventValue(update: Record<string, unknown>, ...keys: string[]) {
  for (const key of keys) {
    const value = update[key];
    if (value !== undefined && value !== null && value !== "") return value;
  }
  return undefined;
}

export function normalizedToolDelta(update: Record<string, unknown>) {
  const nested = asRecord(update.toolCall) || asRecord(update.tool_call) || {};
  return {
    callId: toolEventValue(update, "callId", "call_id", "toolCallId", "tool_call_id") ??
      toolEventValue(nested, "callId", "call_id", "toolCallId", "tool_call_id"),
    name: toolEventValue(update, "name", "toolName", "tool_name", "tool") ??
      toolEventValue(nested, "name", "toolName", "tool_name", "tool"),
    args: toolEventValue(update, "args", "input", "arguments", "toolInput", "tool_input") ??
      toolEventValue(nested, "args", "input", "arguments", "toolInput", "tool_input"),
    result: toolEventValue(update, "result", "output", "content", "toolResult", "tool_result") ??
      toolEventValue(nested, "result", "output", "content", "toolResult", "tool_result"),
  };
}

export function isFinishedToolStatus(value: string) {
  return ["completed", "success", "succeeded", "done"].includes(value.trim().toLowerCase());
}

export function isActiveToolStatus(value: string) {
  return ["running", "in_progress", "pending", "started", "executing", "queued"].includes(value.trim().toLowerCase());
}

export function closeRunningTools(tools: ToolPart[], status: string) {
  for (const tool of tools) {
    if (isActiveToolStatus(tool.status)) tool.status = status;
  }
}

export function extractWorkspace(value: string) {
  const visit = (candidate: unknown, depth = 0): {
    type?: "plan" | "canvas";
    id?: string;
    workspaceLink?: string;
    title: string;
    content: string;
    version?: number;
    createdAt?: string;
    updatedAt?: string;
  } | null => {
    if (depth > 8 || candidate == null) return null;
    if (typeof candidate === "string") {
      const plain = candidate.trim();
      if (!plain) return null;
      try {
        return visit(JSON.parse(plain), depth + 1);
      } catch {
        return plain.startsWith("{") ? null : { title: "Plan", content: plain };
      }
    }
    if (Array.isArray(candidate)) {
      for (const item of candidate) {
        const result = visit(item, depth + 1);
        if (result) return result;
      }
      return null;
    }
    if (typeof candidate !== "object") return null;
    const parsed = candidate as Record<string, unknown>;
    const nested = parsed.value && typeof parsed.value === "object"
      ? parsed.value as Record<string, unknown>
      : {};
    const contentCandidate = [parsed.content, parsed.plan, nested.content, nested.plan]
      .find((item): item is string => typeof item === "string");
    if (contentCandidate !== undefined) {
      const type = [parsed.type, nested.type]
        .find((item): item is "plan" | "canvas" => item === "plan" || item === "canvas");
      const title = [parsed.title, parsed.name, nested.title, nested.name]
        .find((item): item is string => typeof item === "string" && item.trim().length > 0);
      const id = [parsed.id, nested.id]
        .find((item): item is string => typeof item === "string" && item.trim().length > 0);
      const workspaceLink = [parsed.workspaceLink, nested.workspaceLink]
        .find((item): item is string => typeof item === "string" && item.trim().length > 0);
      const version = [parsed.version, nested.version]
        .find((item): item is number => typeof item === "number" && Number.isFinite(item));
      const createdAt = [parsed.createdAt, nested.createdAt]
        .find((item): item is string => typeof item === "string" && item.trim().length > 0);
      const updatedAt = [parsed.updatedAt, nested.updatedAt]
        .find((item): item is string => typeof item === "string" && item.trim().length > 0);
      return {
        type,
        id,
        workspaceLink,
        title: title?.trim() || (type === "canvas" ? "Canvas" : "Plan"),
        content: contentCandidate,
        ...(version !== undefined ? { version: Math.max(1, Math.floor(version)) } : {}),
        ...(createdAt ? { createdAt } : {}),
        ...(updatedAt ? { updatedAt } : {}),
      };
    }
    for (const key of ["value", "content", "text", "result"]) {
      const result = visit(parsed[key], depth + 1);
      if (result) return result;
    }
    return null;
  };
  return visit(value);
}

export function extractAutomation(value: string) {
  const visit = (candidate: unknown, depth = 0): { id: string; name: string } | null => {
    if (depth > 8 || candidate == null) return null;
    if (typeof candidate === "string") {
      const plain = candidate.trim();
      if (!plain) return null;
      try {
        return visit(JSON.parse(plain), depth + 1);
      } catch {
        const link = plain.match(/automation:\/\/([^/?#\s]+)/i);
        return link ? { id: decodeURIComponent(link[1]), name: "Automation" } : null;
      }
    }
    if (Array.isArray(candidate)) {
      for (const item of candidate) {
        const result = visit(item, depth + 1);
        if (result) return result;
      }
      return null;
    }
    if (typeof candidate !== "object") return null;
    const parsed = candidate as Record<string, unknown>;
    const nested = parsed.automation && typeof parsed.automation === "object" && !Array.isArray(parsed.automation)
      ? parsed.automation as Record<string, unknown>
      : parsed.value && typeof parsed.value === "object" && !Array.isArray(parsed.value)
        ? parsed.value as Record<string, unknown>
        : {};
    const id = [nested.id, parsed.id]
      .find((item): item is string => typeof item === "string" && item.trim().length > 0);
    if (!id) {
      for (const key of ["automation", "value", "content", "text", "result"]) {
        const result = visit(parsed[key], depth + 1);
        if (result) return result;
      }
      return null;
    }
    const name = [nested.name, parsed.name]
      .find((item): item is string => typeof item === "string" && item.trim().length > 0);
    return { id: id.trim(), name: name?.trim() || "Automation" };
  };
  return visit(value);
}

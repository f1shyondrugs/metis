// Enrichment of raw tool calls with the inner tool name, kind and todos.
import type { ToolKind } from "./status";
import { classifyToolKind, innerToolName, todosFromToolPayload } from "./payload";

export function enrichToolDisplay(tool: {
  name: string;
  input?: string;
  result?: string;
  kind?: string;
}): { name: string; kind: ToolKind; todos?: Array<{ id?: string; content: string; status?: string }> } {
  const name = innerToolName(tool.name, tool.input, tool.result);
  const classified = classifyToolKind(name, tool.input, tool.result);
  const isNote = classified === "note" || tool.kind === "note";
  const todos = isNote ? undefined : todosFromToolPayload(tool.input, tool.result);
  const kind: ToolKind = isNote ? "note" : todos?.length || classified === "todo"
    ? "todo"
    : tool.kind && tool.kind !== "mcp" && tool.kind !== "other"
      ? tool.kind as ToolKind
      : classified;
  return {
    name: name || tool.name,
    kind,
    ...(todos !== undefined ? { todos } : {}),
  };
}

export function withEnrichedToolDisplay<T extends {
  name?: string;
  input?: string;
  result?: string;
  kind?: string;
  todos?: Array<{ id?: string; content: string; status?: string }>;
}>(tool: T): T {
  const enriched = enrichToolDisplay({
    name: tool.name || "",
    input: tool.input,
    result: tool.result,
    kind: tool.kind,
  });
  return {
    ...tool,
    name: enriched.name || tool.name,
    kind: enriched.kind as T["kind"],
    ...(enriched.todos !== undefined && tool.todos === undefined ? { todos: enriched.todos } : {}),
  };
}

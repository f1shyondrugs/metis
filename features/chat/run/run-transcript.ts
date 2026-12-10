import type { Msg, MsgAttachment, MsgPart, ThinkingPart, ToolMsgPart, ToolPart, WorkspaceItem } from "@/shared/contracts/chat-client";
import { classifyToolKind, todosFromToolPayload } from "@/shared/contracts/tool-call-display";
import { partsFromFlat } from "@/features/chat/transcript/chat-message-parts";
import { withSyncedFlat } from "@/features/chat/transcript/message-projection";
import type { RunControlPart } from "../../../shared/domain/chat/run-control-event";
import type { ProviderRetryPart } from "@/server/providers/provider-retry";

export function updateAssistantMessage(messages: Msg[], id: string, update: (message: Msg) => Msg): Msg[] {
  return messages.map(message => message.id === id ? update(message) : message);
}

export function bindRunAssistantMessageId(messages: Msg[], optimisticId: string, serverId: string): Msg[] {
  if (optimisticId === serverId) return messages;
  const optimistic = messages.find(message => message.id === optimisticId && message.role === "assistant");
  if (!optimistic) return messages;
  const durable = messages.find(message => message.id === serverId && message.role === "assistant");
  // A checkpoint can already contain the answer under its durable ID. Keep
  // the submitted turn's slot and the SSE-owned body; replay will supply the
  // same saved text. Only capture positional metadata from the checkpoint.
  const bound: Msg = { ...optimistic, id: serverId, historyPosition: durable?.historyPosition ?? optimistic.historyPosition };
  return messages.flatMap(message => message.id === optimisticId ? [bound]
    : message.id === serverId ? [] : [message]);
}

export function appendRunText(x: Msg, chunk: string, sequence: number): Msg {
  const parts = [...(x.parts ?? partsFromFlat(x))];
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (p.type === "thinking" && !p.done) {
      parts[i] = { ...p, done: true };
    }
  }
  const last = parts[parts.length - 1];
  if (last?.type === "text") {
    parts[parts.length - 1] = {
      type: "text",
      content: last.content + chunk,
    };
  } else {
    parts.push({ type: "text", content: chunk });
  }
  return {
    ...x,
    ...withSyncedFlat(parts, { thinkingDone: true }),
    ...(sequence > 0 && (x.serverSequence || 0) < sequence ? { serverSequence: sequence } : {}),
  };
}

export function clearRunText(x: Msg): Msg {
  // Refusal retries discard only streamed answer text, not activity.
  const parts = (x.parts ?? partsFromFlat(x)).filter(part => part.type !== "text");
  return { ...x, ...withSyncedFlat(parts, {}) };
}

export function applyRunThinking(x: Msg, payload: Record<string, unknown>): Msg {
  const parts = [...(x.parts ?? partsFromFlat(x))];
  const done =
    payload.done === true ? true : undefined;
  const durationMs =
    typeof payload.durationMs === "number"
      ? payload.durationMs
      : undefined;
  let thinkingIdx = -1;
  for (let i = parts.length - 1; i >= 0; i--) {
    if (parts[i].type === "thinking") {
      thinkingIdx = i;
      break;
    }
  }
  if (typeof payload.text === "string") {
    if (payload.replace || thinkingIdx < 0) {
      const prevThinking: ThinkingPart | null =
        thinkingIdx >= 0 && parts[thinkingIdx].type === "thinking"
          ? (parts[thinkingIdx] as ThinkingPart)
          : null;
      const nextThinking: MsgPart = {
        type: "thinking",
        content: payload.text,
        done: done ?? false,
        durationMs:
          durationMs ?? prevThinking?.durationMs,
      };
      if (thinkingIdx >= 0) parts[thinkingIdx] = nextThinking;
      else parts.push(nextThinking);
    } else {
      const prev = parts[thinkingIdx];
      if (prev.type === "thinking") {
        parts[thinkingIdx] = {
          ...prev,
          content: prev.content + payload.text,
          done: done ?? prev.done,
          durationMs: durationMs ?? prev.durationMs,
        };
      }
    }
  } else if (thinkingIdx >= 0) {
    const prev = parts[thinkingIdx];
    if (prev.type === "thinking") {
      parts[thinkingIdx] = {
        ...prev,
        done: done ?? prev.done,
        durationMs: durationMs ?? prev.durationMs,
      };
    }
  }
  const flat = withSyncedFlat(parts);
  return {
    ...x,
    ...flat,
    thinkingDone:
      payload.done === true ? true : x.thinkingDone,
  };
}

export function applyRunCompaction(x: Msg, payload: Record<string, unknown>): Msg {
  const status = payload.status === "error"
    ? "error"
    : payload.status === "completed"
      ? "completed"
      : "started";
  const nextCompaction: MsgPart = {
    type: "compaction",
    id: typeof payload.id === "string" ? payload.id : undefined,
    status,
    beforeTokens: typeof payload.beforeTokens === "number" ? payload.beforeTokens : undefined,
    targetTokens: typeof payload.targetTokens === "number" ? payload.targetTokens : undefined,
    afterTokens: typeof payload.afterTokens === "number" ? payload.afterTokens : undefined,
    removedMessages: typeof payload.removedMessages === "number" ? payload.removedMessages : undefined,
    message: typeof payload.message === "string" ? payload.message : undefined,
  };
  const parts = [...(x.parts ?? partsFromFlat(x))];
  const index = parts.findIndex((part) => part.type === "compaction");
  if (index >= 0) parts[index] = nextCompaction;
  else parts.push(nextCompaction);
  return { ...x, parts };
}

export function readRunToolUpdate(payload: Record<string, unknown>) {
  const callId =
    typeof payload.callId === "string" ? payload.callId : String(payload.call_id);
  const name =
    typeof payload.name === "string" ? payload.name : "tool";
  const status =
    typeof payload.status === "string"
      ? payload.status
      : "running";
  const detail =
    typeof payload.detail === "string" ? payload.detail : undefined;
  const path =
    typeof payload.path === "string" ? payload.path : undefined;
  const diff =
    payload.diff && typeof payload.diff === "object"
      ? payload.diff as ToolPart["diff"]
      : undefined;
  const phase: ToolPart["phase"] = payload.phase === "preparing" || payload.phase === "executing" ? payload.phase : undefined;
  const source: ToolPart["source"] = payload.source === "mcp" || payload.source === "native" || payload.source === "browser" ? payload.source : undefined;
  const inputChars = typeof payload.inputChars === "number" && Number.isFinite(payload.inputChars) && payload.inputChars >= 0 ? payload.inputChars : undefined;
  const input = typeof payload.input === "string" ? payload.input : undefined;
  const result = typeof payload.result === "string" ? payload.result : undefined;
  const subagent =
    payload.subagent && typeof payload.subagent === "object"
      ? payload.subagent as ToolPart["subagent"]
      : undefined;
  const todos =
    Array.isArray(payload.todos)
      ? payload.todos as ToolPart["todos"]
      : todosFromToolPayload(input, result);
  const resolvedKind =
    (typeof payload.kind === "string" && payload.kind !== "mcp" && payload.kind !== "other"
      ? payload.kind as ToolPart["kind"]
      : undefined)
    ?? classifyToolKind(name, input, result);
  const attachmentPayload =
    payload.attachment && typeof payload.attachment === "object"
      ? payload.attachment as Partial<MsgAttachment>
      : undefined;
  const providedAttachment =
    attachmentPayload &&
    typeof attachmentPayload.id === "string" &&
    typeof attachmentPayload.name === "string" &&
    typeof attachmentPayload.mimeType === "string" &&
    (attachmentPayload.kind === "image" || attachmentPayload.kind === "file") &&
    typeof attachmentPayload.storedName === "string" &&
    typeof attachmentPayload.size === "number"
      ? attachmentPayload as MsgAttachment
      : undefined;
  return { callId, name, status, detail, path, diff, phase, source, inputChars, input, result, subagent, todos, resolvedKind, providedAttachment };
}

export function applyRunTool(x: Msg, update: ReturnType<typeof readRunToolUpdate>): Msg {
  const { callId, name, status, detail, path, diff, phase, source, inputChars, input, result, subagent, todos, resolvedKind, providedAttachment } = update;
  const parts = [...(x.parts ?? partsFromFlat(x))];
  const exactIndex = parts.findIndex(
    (p) => p.type === "tool" && p.id === callId,
  );
  const workspaceIndex = exactIndex < 0 && (resolvedKind === "plan" || resolvedKind === "canvas")
    ? parts.findIndex(
      (p) => p.type === "tool" && p.id.startsWith("workspace-") && p.kind === resolvedKind,
    )
    : -1;
  const idx = exactIndex >= 0 ? exactIndex : workspaceIndex;
  const prevTool: ToolMsgPart | null =
    idx >= 0 && parts[idx].type === "tool"
      ? (parts[idx] as ToolMsgPart)
      : null;
  const next: MsgPart = {
    type: "tool",
    id: prevTool?.id || callId,
    name,
    status,
    phase: phase ?? (status === "running" ? prevTool?.phase : undefined),
    inputChars: inputChars ?? prevTool?.inputChars,
    source: source ?? prevTool?.source,
    detail: detail ?? prevTool?.detail,
    kind: resolvedKind ?? prevTool?.kind,
    path: path ?? prevTool?.path,
    diff: diff ?? prevTool?.diff,
    input: input ?? prevTool?.input,
    result: result ?? prevTool?.result,
    subagent: subagent ?? prevTool?.subagent,
    todos: todos ?? prevTool?.todos,
  };
  if (idx >= 0) {
    parts[idx] = prevTool ? { ...prevTool, ...next } : next;
  } else {
    parts.push(next);
  }
  return {
    ...x,
    ...withSyncedFlat(parts),
    ...(providedAttachment
      ? {
          attachments: [
            ...(x.attachments || []).filter((item) => item.id !== providedAttachment.id),
            providedAttachment,
          ],
        }
      : {}),
  };
}

export function applyRunWorkspace(message: Msg, workspace: WorkspaceItem, match: "id" | "kind"): Msg {
  const parts = [...(message.parts ?? partsFromFlat(message))];
  const workspaceTool: ToolPart = {
    id: "workspace-" + workspace.id,
    name: workspace.type === "plan" ? "create_plan" : "create_canvas",
    status: "completed",
    kind: workspace.type,
    result: JSON.stringify({
      title: workspace.name,
      content: workspace.content,
      id: workspace.id,
      workspaceLink: "workspace://" + workspace.type + "/" + workspace.id,
    }),
  };
  const index = parts.findIndex(part => part.type === "tool"
    && (part.id === workspaceTool.id || (match === "kind" && part.kind === workspace.type)));
  const previous = parts[index];
  if (previous?.type === "tool") {
    parts[index] = { ...previous, ...workspaceTool };
  } else {
    parts.push({ type: "tool", ...workspaceTool });
  }
  return { ...message, ...withSyncedFlat(parts) };
}

export function appendRunBoundary(message: Msg, boundary: RunControlPart | ProviderRetryPart): Msg {
  const parts = [...(message.parts ?? partsFromFlat(message))];
  const exists = boundary.type === "provider-retry"
    ? parts.some(part => part.type === "provider-retry" && part.id === boundary.id)
    : parts.some(part => (part.type === "model-switch" || part.type === "provider-wait") && part.id === boundary.id);
  if (!exists) parts.push(boundary);
  return { ...message, ...withSyncedFlat(parts, { streaming: false, thinkingDone: true }) };
}

export function finishRunMessage(message: Msg, errorMessage?: string): Msg {
  const parts = (message.parts ?? partsFromFlat(message)).map(part =>
    part.type === "thinking" ? { ...part, done: true } : part);
  return { ...message, ...withSyncedFlat(parts, {
    thinkingDone: true,
    streaming: false,
    ...(errorMessage !== undefined ? { errorMessage } : {}),
  }) };
}

// Browser-only render benchmark for a long chat with a live agent run.
// It mirrors the app shell's per-render prop creation and measures the
// synchronous React commit plus forced style/layout after each stream event.
import React, { createRef, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { TranscriptMessageList } from "../features/chat/transcript/transcript-message-list";
import { projectChatTranscript } from "../features/chat/run/chat-program-events";
import { projectQuestionTranscript } from "../features/chat/transcript/question-transcript";
import { researchTracks } from "../features/chat/transcript/research-progress";
import { useLiveMessageMotion } from "../features/chat/run/use-live-message-motion";
import { visibleTranscriptMessages } from "../features/chat/session/chat-scroll";
import { appendRunText, applyRunTool, readRunToolUpdate, updateAssistantMessage } from "../features/chat/run/run-transcript";
import { withSyncedFlat } from "../features/chat/transcript/message-projection";
import type { Msg, MsgPart } from "../shared/contracts/chat-client";
import { applyAppearanceTheme, createDefaultAppearanceState, getSelectedTheme } from "../shared/ui/appearance-storage";

applyAppearanceTheme(document.documentElement, getSelectedTheme(createDefaultAppearanceState()), "midnight");

const params = new URLSearchParams(location.search);
const TURNS = Number(params.get("turns") || 10);
const TOOLS_PER_TURN = Number(params.get("tools") || 100);
const GROUP = 5;
const LIVE_START_TOOLS = Number(params.get("live") || 120);

let toolSerial = 0;
function toolPart(i: number, status = "completed"): MsgPart {
  const kind = i % 3 === 0 ? "read" : "shell";
  return {
    type: "tool", id: "call-" + (toolSerial++), name: kind === "read" ? "read_file" : "execute_command", kind, status,
    input: JSON.stringify(kind === "read" ? { path: "/srv/synthetic/file-" + i + ".ts" } : { command: "grep -rn synthetic-" + i + " src | head -40", cwd: "/srv/synthetic" }),
    result: status === "completed" ? JSON.stringify({ stdout: "synthetic output line " + i + "\n".repeat(3), exit_code: 0 }) : undefined,
  } as MsgPart;
}
function assistantParts(tools: number): MsgPart[] {
  const parts: MsgPart[] = [];
  for (let i = 0; i < tools; i++) {
    if (i % GROUP === 0) parts.push({ type: "text", content: "Synthetic progress note **" + i + "** with `inline code` and a [link](https://example.invalid/" + i + ")." });
    parts.push(toolPart(i));
  }
  parts.push({ type: "text", content: "Synthetic summary.\n\n1. First point\n2. Second point\n\n| a | b |\n|---|---|\n| 1 | 2 |" });
  return parts;
}
function initialMessages(): Msg[] {
  const messages: Msg[] = [];
  for (let t = 0; t < TURNS; t++) {
    messages.push({ id: "u" + t, role: "user", content: "Synthetic request " + t });
    messages.push({ id: "a" + t, role: "assistant", ...withSyncedFlat(assistantParts(TOOLS_PER_TURN)) } as Msg);
  }
  messages.push({ id: "u-live", role: "user", content: "Synthetic live request" });
  const live = assistantParts(LIVE_START_TOOLS);
  live.pop();
  messages.push({ id: "a-live", role: "assistant", streaming: true, ...withSyncedFlat(live) } as Msg);
  return messages;
}

// The app shell keeps these as state; they keep their identity across renders.
const STABLE = { agents: {}, chats: [], members: [], workspaces: [], hostnames: {}, models: [], expanded: new Set<string>(), fullyExpanded: new Set<string>() };

const control: { setMessages?: React.Dispatch<React.SetStateAction<Msg[]>>; bump?: () => void } = {};

function Shell() {
  const [messages, setMessages] = useState<Msg[]>(initialMessages);
  const [tick, setTick] = useState(0);
  control.setMessages = setMessages;
  control.bump = () => setTick(value => value + 1);
  const projected = useMemo(() => projectChatTranscript(projectQuestionTranscript(messages)), [messages]);
  const transcriptMessages = useMemo(() => visibleTranscriptMessages(projected, true), [projected]);
  const researchTrackByTool = useMemo(() => researchTracks(messages), [messages]);
  const liveMessageMotion = useLiveMessageMotion("chat", messages, false);
  const noop = () => {};
  const asyncNoop = async () => {};
  const refs = useMemo(() => ({ activeChatIdRef: { current: "chat" }, editTextareaRef: createRef<HTMLTextAreaElement>(), textareaRef: createRef<HTMLTextAreaElement>() }), []);
  // Like the app shell, state/actions objects and functions are new on every render.
  return <div data-tick={tick} className="mx-auto max-w-3xl p-4"><TranscriptMessageList
    state={{
      transcriptMessages, projectChatAgents: STABLE.agents, chats: STABLE.chats, activeChatId: "chat", highlightedMessageId: null,
      messageProjectMembers: STABLE.members, editingMessageId: null, editValue: "", busy: true, reverting: false,
      expandedUserMessages: STABLE.expanded, fullyExpandedUserMessages: STABLE.fullyExpanded, researchTrackByTool, liveMessageMotion,
      workspaces: STABLE.workspaces, remoteHostnames: STABLE.hostnames, composerEditedMessage: undefined, canForkCurrentChat: true, input: "draft " + tick,
      replyModifierHeld: false, models: STABLE.models,
    } as never}
    actions={{
      loadChat: async () => true, setMessages, setEditValue: noop, cancelEditing: noop, submitEdit: asyncNoop,
      expandUserMessage: noop, jumpToChatQuote: noop, isResearchRunning: () => false, transcriptModelLabel: (id: string) => id,
      openTranscriptDiff: noop, setActiveSubagent: noop, setActiveRawTool: noop, openTranscriptWorkspace: noop,
      buildPlan: asyncNoop, setActiveAttachment: noop, requestFork: noop, setInput: noop, setComposerSyncNonce: noop,
      retryMessage: asyncNoop, startEditing: noop, setRevertTarget: noop,
    } as never}
    refs={refs as never}
  /></div>;
}

const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
const pct = (values: number[], p: number) => { const s = [...values].sort((a, b) => a - b); return +(s[Math.min(s.length - 1, Math.floor(s.length * p))] ?? 0).toFixed(2); };
const sum = (values: number[]) => +values.reduce((a, b) => a + b, 0).toFixed(1);

async function measure(label: string, count: number, step: (i: number) => void) {
  const render: number[] = [], layout: number[] = [];
  for (let i = 0; i < count; i++) {
    const t0 = performance.now();
    flushSync(() => step(i));
    const t1 = performance.now();
    void document.body.offsetHeight;
    const t2 = performance.now();
    render.push(t1 - t0); layout.push(t2 - t1);
    await frame();
  }
  return { label, count, renderMedian: pct(render, 0.5), renderP95: pct(render, 0.95), renderTotal: sum(render), layoutMedian: pct(layout, 0.5), layoutP95: pct(layout, 0.95) };
}

async function run() {
  await new Promise(resolve => setTimeout(resolve, 1500));
  const results: unknown[] = [];
  let liveTool = 0;
  // Warm-up so JIT state is comparable in both phases.
  await measure("warmup", 20, () => control.bump!());
  results.push(await measure("unrelated shell re-render (typing, polling)", 60, () => control.bump!()));
  results.push(await measure("stream events on live message (tool start, tool done, text)", 150, i => {
    control.setMessages!(messages => updateAssistantMessage(messages, "a-live", message => {
      const phase = i % 3;
      if (phase === 0) return applyRunTool(message, readRunToolUpdate({ callId: "live-" + liveTool, name: "execute_command", status: "running", input: JSON.stringify({ command: "synthetic live " + liveTool }) }));
      if (phase === 1) return applyRunTool(message, readRunToolUpdate({ callId: "live-" + liveTool++, name: "execute_command", status: "completed", result: JSON.stringify({ stdout: "ok", exit_code: 0 }) }));
      return appendRunText(message, " streamed words " + i, i);
    }));
  }));
  // A long stretch of tool calls without text forms one open, live group.
  flushSync(() => control.setMessages!(messages => updateAssistantMessage(messages, "a-live", message => {
    const parts: MsgPart[] = [];
    for (let i = 0; i < 300; i++) parts.push(toolPart(i));
    return { ...message, ...withSyncedFlat([...(message.parts ?? []), ...parts]) };
  })));
  await frame();
  results.push(await measure("stream events into one open group of 300 tools", 90, i => {
    control.setMessages!(messages => updateAssistantMessage(messages, "a-live", message => i % 2 === 0
      ? applyRunTool(message, readRunToolUpdate({ callId: "group-" + liveTool, name: "execute_command", status: "running", input: JSON.stringify({ command: "synthetic group " + liveTool }) }))
      : applyRunTool(message, readRunToolUpdate({ callId: "group-" + liveTool++, name: "execute_command", status: "completed", result: JSON.stringify({ stdout: "ok", exit_code: 0 }) }))));
  }));
  const report = {
    phase: params.get("phase") || "unknown", turns: TURNS, toolsPerTurn: TOOLS_PER_TURN, liveStart: LIVE_START_TOOLS,
    domNodes: document.getElementsByTagName("*").length, toolRows: document.querySelectorAll("[data-tool-call-row]").length,
    toolGroups: document.querySelectorAll("[data-tool-call-group]").length, ua: navigator.userAgent, results,
  };
  (window as unknown as { __perf: unknown }).__perf = report;
  await fetch("/report", { method: "POST", body: JSON.stringify(report) });
  document.title = "DONE " + JSON.stringify(results.map(r => (r as { renderMedian: number }).renderMedian));
  const pre = document.createElement("pre");
  pre.id = "perf-report"; pre.textContent = JSON.stringify(report, null, 2);
  document.body.prepend(pre);
}

createRoot(document.getElementById("root")!).render(<Shell />);
void run();

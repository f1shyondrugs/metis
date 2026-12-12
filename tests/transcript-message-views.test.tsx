import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";
import React, { createRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Msg } from "../shared/contracts/chat-client";
const require = createRequire(import.meta.url);
require.extensions[".css"] = () => {};
const { AssistantMessageBody } = require("../features/chat/transcript/assistant-message-body") as typeof import("../features/chat/transcript/assistant-message-body");
const { UserMessageBody } = require("../features/chat/transcript/user-message-body") as typeof import("../features/chat/transcript/user-message-body");
const { ErrorMessageCard } = require("../features/chat/transcript/transcript-surfaces") as typeof import("../features/chat/transcript/transcript-surfaces");
const { DesktopAssistantMessage } = require("../features/devices/desktop-assistant-message") as typeof import("../features/devices/desktop-assistant-message");

Object.assign(globalThis, { React });
const noop = () => {};

test("user message preserves quote, expansion and the inline edit controls", () => {
  const message: Msg = { id: "p", role: "user", referenceText: "Earlier quote", content: "A long prompt. ".repeat(120) };
  const common = {
    message, activeChatId: "chat", messageProjectMembers: [], jumpToChatQuote: noop, onExpand: noop,
  };
  const collapsed = renderToStaticMarkup(<UserMessageBody {...common} expanded={false} fullyExpanded={false} />);
  assert.match(collapsed, /Jump to quoted text/);
  assert.match(collapsed, /Earlier quote/);
  assert.match(collapsed, /max-h-56/);
  assert.match(collapsed, />Expand</);

  const intermediate = renderToStaticMarkup(<UserMessageBody {...common} expanded fullyExpanded={false} />);
  assert.match(intermediate, /max-h-\[28rem\]/);
  assert.match(intermediate, />Show full message</);

  const edit = renderToStaticMarkup(<UserMessageBody {...common} expanded={false} fullyExpanded={false} editor={{
    ref: createRef<HTMLTextAreaElement>(), value: "Replacement", onChange: noop, onCancel: noop,
    onSubmit: noop, disabled: true, saving: true,
  }} />);
  assert.match(edit, /aria-label="Edit message"[^>]*disabled|disabled[^>]*aria-label="Edit message"/);
  assert.match(edit, /Replacement/);
  assert.match(edit, /Saving…/);
});

function renderAssistant(message: Msg) {
  return renderToStaticMarkup(<AssistantMessageBody
    message={message} activeChatId="chat" researchTrackByTool={new Map()}
    isResearchRunning={() => false} modelLabel={id => id} toolBirths={new Map()}
    workspaces={[]} hostnames={{}} editedFilesStreaming={false} buildDisabled={false}
    onOpenDiff={noop} onOpenSubagent={noop} onOpenRaw={noop} onOpenWorkspace={noop}
    onBuildPlan={noop} onOpenAttachment={noop}
  />);
}

test("two /btw rows split one growing text part through reload, replay, and a later answer", async () => {
  const { projectQuestionTranscript } = await import("../shared/domain/chat/question-transcript");
  const { mapApiMessages, mergeMessages } = await import("../features/chat/transcript/message-projection");
  const source = (content:string):Msg => ({ id:"working",role:"assistant",content,parts:[{type:"text",content}] });
  const note = (id:string,textOffset:number):Msg => ({ id,role:"user",content:"/btw "+id,btwReplyId:"working",btwCursor:{partIndex:0,textOffset} });
  const tool={type:"tool",id:"tool",name:"list_files",status:"completed"} as const;
  const mixed:Msg={...source("BeforeAfter"),parts:[{type:"text",content:"Before"},tool,{type:"text",content:"After"}]};
  const boundary={...note("tool-note",0),btwCursor:{partIndex:2}};
  const segments=projectQuestionTranscript([mixed,boundary]);
  assert.deepEqual(segments.map(m=>m.content),["Before",boundary.content,"After"]);
  assert.deepEqual(segments.flatMap(m=>m.parts??[]).filter(p=>p.type==="tool").map(p=>p.id),["tool"]);
  const a=note("first-note",6), b=note("second-note",12);
  const later={...source("Later answer"),id:"later"};
  const live=[source("Alpha Bravo"),a];
  assert.deepEqual(projectQuestionTranscript(live).map(m=>m.content),["Alpha ","/btw first-note","Bravo"]);
  const rows=[source("Alpha Bravo Charlie"),a,b,later];
  const loaded=mapApiMessages(JSON.parse(JSON.stringify(rows)));
  for (const state of [rows,loaded,mergeMessages(loaded,loaded)]) {
    const view=projectQuestionTranscript(state);
    assert.deepEqual(view.map(m=>m.id),["working",a.id,"working:after:"+a.id,b.id,"working:after:"+b.id,"later"]);
    const html=view.map(m=>m.role==="assistant"?renderAssistant(m):renderToStaticMarkup(<UserMessageBody
      message={m} activeChatId="chat" messageProjectMembers={[]} expanded={false} fullyExpanded={false}
      jumpToChatQuote={noop} onExpand={noop}/>)).join("");
    assert.match(html,/Alpha[\s\S]*first-note[\s\S]*Bravo[\s\S]*second-note[\s\S]*Charlie[\s\S]*Later answer/);
  }
});

test("Context Compaction is a single visible row outside tool groups in both transcript views", () => {
  const compaction = {
    type: "compaction", id: "compact", name: "context_compaction", kind: "compaction",
    systemTriggered: true, status: "completed", beforeTokens: 10_000, afterTokens: 5_000,
  } as const;
  const message = {
    id: "assistant", role: "assistant", content: "",
    parts: [
      { type: "tool", id: "compact", name: "context_compaction", kind: "compaction", status: "completed" },
      compaction,
      { type: "tool", id: "read", name: "read_file", status: "completed" },
      { type: "tool", id: "search", name: "grep_search", status: "completed" },
    ],
  } satisfies Msg;
  for (const html of [
    renderAssistant(message),
    renderToStaticMarkup(<DesktopAssistantMessage message={message} streaming={false} onOpenChat={noop} />),
  ]) {
    assert.equal((html.match(/data-context-compaction/g) || []).length, 1);
    assert.equal((html.match(/data-tool-call-group/g) || []).length, 1);
    assert.match(html, /Context compaction[\s\S]*10,000 before · 5,000 after[\s\S]*data-tool-call-group/);
    assert.doesNotMatch(html, /data-tool-kind="compaction"/);
  }
});

test("Note Brain save notice is linked once and only after an acknowledged durable write", () => {
  const result = JSON.stringify({scope:"project",status:"created",noteBrainPage:{id:"synthetic-fact",href:"https://untrusted.example.test/"}});
  const tool = {type:"tool",id:"durable",name:"add_memory",status:"completed",result} as const;
  const html = renderAssistant({id:"notice",role:"assistant",content:"",parts:[
    tool, tool,
    {type:"tool",id:"duplicate",name:"add_memory",status:"completed",result:JSON.stringify({scope:"project",status:"existing"})},
    {type:"tool",id:"error",name:"add_memory",status:"error",result},
    {type:"tool",id:"chat-fact",name:"add_memory",status:"completed",result:JSON.stringify({scope:"chat",noteBrainPage:{id:"chat-fact"}})},
  ]});
  assert.equal((html.match(/Note Brain updated/g)||[]).length, 1);
  assert.match(html, /href="\/\?c=notes#brain-synthetic-fact"/);
  assert.doesNotMatch(html, /href="https:\/\/untrusted\.example\.test/);
});

test("legacy tool-only compaction also stays visible without a tool group", () => {
  const html = renderAssistant({
    id: "legacy", role: "assistant", content: "",
    tools: [{ id: "old", name: "context_compaction", status: "error", detail: "Context was not shortened" }],
  });
  assert.match(html, /Context compaction failed[\s\S]*Context was not shortened/);
  assert.doesNotMatch(html, /data-tool-call-group/);
});

test("assistant body retains intermediate activity and the final answer in order", () => {
  const message: Msg = {
    id: "assistant", role: "assistant", content: "Working.\nFinal answer.",
    parts: [
      { type: "text", content: "Working." },
      { type: "tool", id: "inspect-a", name: "read_file", status: "completed", detail: "Read a file" },
      { type: "text", content: "Final answer." },
    ],
  };
  const html = renderToStaticMarkup(<AssistantMessageBody
    message={message} activeChatId="chat" researchTrackByTool={new Map()}
    isResearchRunning={() => false} modelLabel={id => id} toolBirths={new Map()}
    workspaces={[]} hostnames={{}} editedFilesStreaming={false} buildDisabled={false}
    onOpenDiff={noop} onOpenSubagent={noop} onOpenRaw={noop} onOpenWorkspace={noop}
    onBuildPlan={noop} onOpenAttachment={noop}
  />);
  assert.match(html, /assistant-message-text/);
  assert.match(html, /data-agent-quote-text/);
  assert.match(html, /Working\.[\s\S]*data-tool-call-group[\s\S]*Final answer\./);
});

test("a failed run offers View logs for its own chat, and only when there is an error", () => {
  const opened: string[] = [];
  const render = (message: Msg, activeChatId: string | null = "chat") => renderToStaticMarkup(<AssistantMessageBody
    message={message} activeChatId={activeChatId} researchTrackByTool={new Map()}
    isResearchRunning={() => false} modelLabel={id => id} toolBirths={new Map()}
    workspaces={[]} hostnames={{}} editedFilesStreaming={false} buildDisabled={false}
    onOpenDiff={noop} onOpenSubagent={noop} onOpenRaw={noop} onOpenWorkspace={noop}
    onBuildPlan={noop} onOpenAttachment={noop} onViewLogs={id => opened.push(id)}
  />);
  const failed: Msg = { id: "failed", role: "assistant", content: "", errorMessage: "Provider request failed" };
  assert.match(render(failed), /<button[^>]*type="button"[^>]*>.*View logs<\/button>/s);
  assert.doesNotMatch(render({ id: "ok", role: "assistant", content: "Done" }), /View logs/);
  assert.doesNotMatch(render(failed, null), /View logs/);

  const clicks: React.ReactElement<{ onClick?: () => void }>[] = [];
  const collect = (node: React.ReactNode) => React.Children.forEach(node, child => {
    if (!React.isValidElement<{ onClick?: () => void; children?: React.ReactNode }>(child)) return;
    if (child.props.onClick) clicks.push(child);
    collect(child.props.children);
  });
  collect(ErrorMessageCard({ message: "boom", onViewLogs: () => opened.push("chat") }));
  assert.equal(clicks.length, 1);
  clicks[0].props.onClick?.();
  assert.deepEqual(opened, ["chat"]);
});

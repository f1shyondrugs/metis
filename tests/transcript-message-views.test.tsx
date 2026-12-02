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

import assert from "node:assert/strict";
import test from "node:test";
import { subagentContinuationId, subagentMetadataFromTool } from "../shared/contracts/subagent-tool";

test("continuation is only offered after reading an owned, matching, non-incognito durable chat", () => {
  const child = { id: "child", ownerId: "owner", runStatus: "completed" as const };
  assert.equal(subagentContinuationId("child","owner",child),"child");
  assert.equal(subagentContinuationId("child","other",child),null);
  assert.equal(subagentContinuationId("other","owner",child),null);
  assert.equal(subagentContinuationId("child",undefined,child),null);
  assert.equal(subagentContinuationId("child","owner"),null);
  assert.equal(subagentContinuationId("child","owner",{...child,runStatus:"running"}),null);
  assert.equal(subagentContinuationId("child","owner",{...child,runStatus:"waiting_input"}),null);
  assert.equal(subagentContinuationId("child","owner",{...child,incognito:true}),null);
  assert.equal(subagentContinuationId("child","owner",{...child,archived:true}),null);
});

test("provider-neutral delegate result becomes durable subagent metadata", () => {
  const result = {
    content: [{
      type: "text",
      text: JSON.stringify({
        delegated: true,
        agentId: "job-child-1",
        chatId: "chat-child-1",
        title: "Inspect persistence",
        model: "compatible:glm-5.3",
        mode: "plan",
        prompt: "Inspect persistence without editing.",
        messages: [{ role: "assistant", text: "Found the cache path." }],
      }),
    }],
  };

  const subagent = subagentMetadataFromTool(
    "delegate_subagent",
    { title: "Inspect persistence", prompt: "Inspect persistence without editing." },
    result,
    "subagent",
  );

  assert.equal(subagent?.agentId, "job-child-1");
  assert.equal(subagent?.chatId, "chat-child-1");
  assert.equal(subagent?.title, "Inspect persistence");
  assert.equal(subagent?.model, "compatible:glm-5.3");
  assert.equal(subagent?.mode, "plan");
  assert.equal(subagent?.messages?.[0]?.text, "Found the cache path.");
});

test("non-subagent tools do not get delegation metadata", () => {
  assert.equal(
    subagentMetadataFromTool("read_file", { path: "/tmp/a" }, { content: "x" }, "read"),
    undefined,
  );
});

test("subagent_status does not become durable subagent metadata", () => {
  assert.equal(
    subagentMetadataFromTool(
      "subagent_status",
      { agentId: "job-child-1" },
      { agentId: "job-child-1", chatId: "chat-child-1", status: "running" },
      "subagent",
    ),
    undefined,
  );
});

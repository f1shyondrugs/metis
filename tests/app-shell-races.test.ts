import { readShellFixtureSource } from "./helpers/read-shell-implementation.mjs";
import { appendRunText, bindRunAssistantMessageId, finishRunMessage, updateAssistantMessage } from "../features/chat/run/run-transcript";
import { readRunStream } from "../features/chat/run/run-stream-client";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";
import { createStreamTextBatcher } from "../features/chat/run/stream-ui-batch";
import { mergeChatMessages } from "../shared/contracts/tool-call-display";
import { createWorkspaceDraftSaver } from "../features/workspace/workspace-drafts";

const source = ts.createSourceFile("app-shell.tsx", readShellFixtureSource() + readFileSync("features/chat/approvals/use-chat-approval.ts", "utf8"),
  ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
function find<T extends ts.Node>(predicate: (node: ts.Node) => node is T): T {
  function walk(node: ts.Node): T | undefined {
    return predicate(node) ? node : ts.forEachChild(node, walk);
  }
  const node = walk(source);
  assert.ok(node, "AppShell handler must exist");
  return node;
}
function fn(name: string) {
  return find((node): node is ts.FunctionDeclaration => ts.isFunctionDeclaration(node) && node.name?.text === name);
}
function initializer(name: string) {
  const declaration = find((node): node is ts.VariableDeclaration => ts.isVariableDeclaration(node) &&
    (ts.isIdentifier(node.name) ? node.name.text === name : node.name.getText(source) === "[" + name + "]"));
  assert.ok(declaration.initializer);
  return declaration.initializer.getText(source);
}
function evaluate<T>(code: string, context: object) {
  const compiled = ts.transpileModule(code, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  return vm.runInNewContext(compiled, context) as T;
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
const turn = () => new Promise<void>(resolve => setImmediate(resolve));

for (const type of ["plan", "canvas"] as const) {
  test(`${type} autosave keeps the original chat, ID, field and version after navigation`, async () => {
    const make = (content: string) => ({ id: "shared-id", name: "Original", content, version: 3, type });
    const first = make("old A");
    let visible = [first];
    const cache = new Map([["A", { workspaces: [first] }], ["B", { workspaces: [make("B")] }]]);
    const activeChatIdRef = { current: "A" };
    const timers = new Map<number, () => void>();
    let serial = 0;
    const requests: unknown[] = [];
    const reply = deferred<Response>();
    const ctx = {
      activeChatId: "A", activeChatIdRef, loadingChatId: null, createWorkspaceDraftSaver,
      chatCacheRef: { current: cache }, workspaces: visible,
      useCallback: (callback: unknown) => callback, useState: (init: () => unknown) => [init()],
      window: { setTimeout: (callback: () => void) => (timers.set(++serial, callback), serial),
        clearTimeout: (id: number) => timers.delete(id) },
      setWorkspaces: (updater: (items: typeof visible) => typeof visible) => { visible = updater(visible); },
      fetch: async (url: string, init: RequestInit) => {
        requests.push({ url, method: init.method, patch: JSON.parse(String(init.body)) });
        return reply.promise;
      },
      toast: { error: (error: unknown) => assert.fail(String(error)) },
      AbortController,
    };
    const edit = evaluate<(id: string, patch: { content: string }) => void>(
      `const applyWorkspaceSaveResult = ${initializer("applyWorkspaceSaveResult")};
       const [workspaceDraftSaver] = ${initializer("workspaceDraftSaver")};
       ${fn("updateWorkspaceDraft").getText(source)}
       updateWorkspaceDraft;`, ctx);
    edit(first.id, { content: "draft A" });
    assert.equal(visible[0].content, "draft A");
    activeChatIdRef.current = ctx.activeChatId = "B";
    visible = [make("B")];
    const task = Array.from(timers.values()).at(-1)!;
    task();
    assert.deepEqual(requests, [{ url: "/api/workspaces", method: "PATCH",
      patch: { chatId: "A", id: first.id, version: 3, content: "draft A" } }]);
    reply.resolve(Response.json({ workspace: { ...first, content: "draft A", version: 4 } }));
    await turn();
    assert.equal(visible[0].content, "B");
    assert.equal(cache.get("A")!.workspaces[0].version, 4);
    assert.equal(cache.get("A")!.workspaces[0].content, "draft A");
    assert.equal(cache.get("B")!.workspaces[0].version, 3);
  });
}

function approvalFixture() {
  const pending = (id: string) => ({ id });
  let visible: ReturnType<typeof pending> | null = pending("A1");
  let disabled: string[] = [];
  const requests: { body: unknown; reply: ReturnType<typeof deferred<Response>> }[] = [];
  const refreshes: string[] = [];
  const errors: string[] = [];
  const chatCache = new Map([["A", { pendingApproval: pending("A1") }], ["B", { pendingApproval: pending("B1") }]]);
  const context = {
    activeChatId: "A", activeChatIdRef: { current: "A" }, pendingApproval: visible,
    resolvingApprovalsRef: { current: new Set<string>() }, chatCacheRef: { current: chatCache },
    setResolvingApprovals: (keys: ReadonlySet<string>) => { disabled = [...keys]; },
    setPendingApproval: (update: (value: typeof visible) => typeof visible) => { visible = update(visible); },
    refreshActiveChatFromServer: async (chat: string) => { refreshes.push(chat); }, loadChats: async () => {},
    toast: { error: (text: string) => errors.push(text) },
    fetch: async (url: string, init: RequestInit) => {
      assert.equal(url, "/api/chat/approval"); assert.equal(init.method, "POST");
      const reply = deferred<Response>();
      requests.push({ body: JSON.parse(String(init.body)), reply });
      return reply.promise;
    },
  };
  return {
    requests, refreshes, errors, chatCache, read: () => ({ visible, disabled }),
    show(chatId: string, approvalId: string) {
      context.activeChatId = context.activeChatIdRef.current = chatId;
      visible = context.pendingApproval = pending(approvalId);
    },
    submit: evaluate<(decision: "allow" | "deny") => Promise<void>>(
      fn("submitApprovalDecision").getText(source) + "\nsubmitApprovalDecision;", context),
  };
}
test("a late approval for A cannot disable, clear or force-reload the approval in B", async () => {
  const f = approvalFixture();
  const a = f.submit("deny");
  await f.submit("allow"); // immediately repeated click on A1
  assert.deepEqual(f.requests.map(r => r.body), [{ approvalId: "A1", decision: "deny" }]);
  f.show("B", "B1");
  assert.ok(!f.read().disabled.includes("B1"));
  const b = f.submit("allow");
  assert.deepEqual(f.requests[1].body, { approvalId: "B1", decision: "allow" });
  f.requests[0].reply.resolve(Response.json({}));
  await a;
  assert.equal(f.read().visible?.id, "B1");
  assert.deepEqual(f.read().disabled, ["B1"]);
  assert.deepEqual(f.refreshes, []);
  assert.equal(f.chatCache.get("A")?.pendingApproval, undefined);
  f.requests[1].reply.resolve(Response.json({}));
  await b;
  assert.equal(f.read().visible, null);
  assert.deepEqual(f.refreshes, ["B"]);
});
test("an older success leaves a distinct approval in the same chat and a failure never toasts in B", async () => {
  const f = approvalFixture();
  const old = f.submit("allow");
  f.show("A", "A2");
  f.requests[0].reply.resolve(Response.json({}));
  await old;
  assert.equal(f.read().visible?.id, "A2");
  const failed = f.submit("deny");
  f.show("B", "B1");
  f.requests[1].reply.resolve(Response.json({ error: "Could not resolve" }, { status: 409 }));
  await failed;
  assert.equal(f.read().visible?.id, "B1");
  assert.deepEqual(f.errors, []);
});

const send = fn("sendInner");
const streamTry = send.body!.statements.find(ts.isTryStatement)!;
const startIndex = streamTry.tryBlock.statements.findIndex(statement =>
  ts.isVariableStatement(statement) && statement.declarationList.declarations.some(decl => decl.name.getText(source) === "retryAssistantPending"));
assert.ok(startIndex >= 0);
const streamHandler = `async function readStream() {
  let asstId = "a-local";
  let submissionAccepted = true;
  let flushStreamText;
  try { ${streamTry.tryBlock.statements.slice(startIndex).map(s => s.getText(source)).join("\n")} }
  ${streamTry.catchClause!.getText(source)}
  finally ${streamTry.finallyBlock!.getText(source)}
}`;
const checkpoint = `const applyChatMessageCheckpoint = ${initializer("applyChatMessageCheckpoint")};`;
const frame = (id: number, event: string, payload: object) => `id: ${id}\nevent: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
function reader(...chunks: string[]) {
  return { async read() {
    const chunk = chunks.shift();
    return chunk ? { done: false, value: new TextEncoder().encode(chunk) } : { done: true };
  } };
}

type Message = {
  id: string; role: string; content: string; streaming?: boolean; parts?: Array<{ type: string; content: string }>;
};
type Checkpoint = (chat: string, incoming: Message[], isCurrent: () => boolean, replaceIdle?: boolean) => void;
test("delayed ahead checkpoint and replay on reconnect preserve text order exactly once; final checkpoint fills a missing tail", async () => {
  const assistantId = "assistant-durable";
  const user = { id: "user", role: "user", content: "go" };
  const msg = (content: string) => ({ id: assistantId, role: "assistant", content, parts: [{ type: "text", content }] });
  let messages: Message[] = [user, { id: "a-local", role: "assistant", content: "", streaming: true, parts: [] }];
  const activeChatIdRef = { current: "A" };
  const runtimeRef = { current: new Map([["A", { generation: "run", assistantMessageId: "a-local" }]]) };
  const reads: string[] = [];
  const updates: string[] = [];
  const errors: string[] = [];
  const noop = () => {};
  const initialReader = reader(
    frame(9, "assistantId", { messageId: assistantId }) + frame(10, "text", { text: "Alpha" }) +
    frame(11, "suggestions", { suggestions: [] }),
  );
  const context = {
    res: { body: { getReader: () => initialReader } }, TextDecoder, URL, AbortController,
    chatId: "A", activeChatIdRef, runtimeRef, generation: "run", runJobId: "job",
    ac: new AbortController(), userMsg: user, document: { hidden: false },
    sleepModeRef: { current: true }, pendingQuestionIdRef: { current: null },
    window: { setTimeout: (resolve: () => void) => queueMicrotask(resolve) },
    getMetisDeviceId: () => "fixture", normalizeSuggestions: () => [],
    mergeMessages: mergeChatMessages, createStreamTextBatcher, readRunStream, appendRunText, bindRunAssistantMessageId, finishRunMessage, updateAssistantMessage, useCallback: (callback: unknown) => callback,
    startTransition: (callback: () => void) => callback(),
    setMessages: (update: (items: Message[]) => Message[]) => {
      messages = update(messages); updates.push(messages.at(-1)?.content || "");
    },
    withSyncedFlat: (parts: Array<{ type: string; content: string }>, fields: object) =>
      ({ content: parts.filter(p => p.type === "text").map(p => p.content).join(""), parts, ...fields }),
    fetch: async (url: string) => {
      reads.push(url);
      handlers.applyChatMessageCheckpoint("A", [user, msg("Alpha beta")], () => true);
      assert.equal(messages.at(-1)?.content, "Alpha");
      return { ok: true, body: { getReader: () => reader(
        frame(10, "text", { text: "Alpha" }) + frame(12, "text", { text: " beta" }) +
        frame(13, "text", { text: " gamma" }) + frame(14, "done", {}),
      ) } };
    },
    clearChatRunning: (chat: string) => runtimeRef.current.delete(chat),
    refreshActiveChatFromServer: (chat: string) => {
      assert.ok(!runtimeRef.current.has(chat), "reader ownership must be released before reconciliation");
      assert.equal(messages.at(-1)?.content, "Alpha beta gamma");
      handlers.applyChatMessageCheckpoint(chat, [user, msg("Alpha beta gamma!")], () => true);
    },
    setLiveStatus: noop, refreshPlanUsage: noop, clearUnread: noop, setPendingQuestion: noop,
    setAttentionChatIds: noop, setQuestionAnswers: noop, setQuestionCustom: noop, setQuestionCustomActive: noop,
    setBusySynced: noop, loadChats: noop, loadMemories: noop, sendQueuedNow: false,
    notifyClientError: (message: string) => errors.push(message), reportClientError: noop,
  };
  const handlers = evaluate<{ applyChatMessageCheckpoint: Checkpoint; readStream: () => Promise<void> }>(
    checkpoint + "\n" + streamHandler + "\n;({applyChatMessageCheckpoint, readStream})", context);
  await handlers.readStream();
  assert.deepEqual(errors, []);
  assert.equal(reads.length, 1);
  assert.equal(new URL(reads[0], "https://fixture.invalid").searchParams.get("after"), "11");
  assert.equal(messages.length, 2);
  assert.equal(messages[1].content, "Alpha beta gamma!");
  assert.ok(updates.includes("Alpha beta gamma"));
  assert.equal(messages[1].streaming, undefined);
});

test("checkpoint merge uses current render state and ignores a callback applied after navigation", () => {
  let update!: (current: Message[]) => Message[];
  let active = true;
  const runtimes = new Map([["a", { assistantMessageId: "assistant" }]]);
  const fn = evaluate<Checkpoint>(checkpoint + "\napplyChatMessageCheckpoint", {
    useCallback: (callback: unknown) => callback, runtimeRef: { current: runtimes },
    mergeMessages: mergeChatMessages, setMessages: (fn: typeof update) => { update = fn; },
  });
  const old = { id: "assistant", role: "assistant", content: "short" };
  const newest = { ...old, content: "longer streamed text", streaming: true };
  fn("a", [old], () => active, true);
  const completed = { ...newest, streaming: false };
  runtimes.clear(); // React has not applied the queued checkpoint yet.
  assert.equal(update([completed])[0], completed);
  active = false;
  const other = [{ id: "unrelated", role: "user", content: "B" }];
  assert.equal(update(other), other);
});

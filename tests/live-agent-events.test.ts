import { readShellSource } from "./helpers/read-shell-implementation.mjs";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import assert from "node:assert/strict";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("cursor worker forwards live tool and thinking updates from onDelta", () => {
  const source = readFileSync(path.join(root, "server", "runtime", "worker-runner.ts"), "utf8");
  assert.match(source, /handleDelta/);
  assert.match(source, /tool-call-started/);
  assert.match(source, /thinking-delta/);
  assert.match(source, /markSendProgress/);
  assert.match(source, /resolveMcpToolName/);
  assert.doesNotMatch(
    source,
    /if \(cancellationRequested \|\| update\.type !== "text-delta"\) return;/,
  );
});

test("cursor tool updates accept flat and nested SDK payload shapes", () => {
  const source =
    readFileSync(path.join(root, "server", "runtime", "worker-runner.ts"), "utf8") +
    readFileSync(path.join(root, "server", "runtime", "tool-events.ts"), "utf8");
  assert.match(source, /normalizedToolDelta/);
  assert.match(source, /toolCallId/);
  assert.match(source, /tool_input/);
  assert.match(source, /tool_result/);
  assert.match(source, /toolCall \\|\\| update\\.tool_call/);
});

test("tool responses finalize adapters that incorrectly keep a running status", () => {
  const source = readFileSync(path.join(root, "server", "runtime", "worker-runner.ts"), "utf8");
  assert.match(source, /toolResult !== undefined && isActiveToolStatus\(reportedToolStatus\)/);
  assert.match(source, /\? "completed"/);
  const chip = readFileSync(path.join(root, "features", "chat", "transcript", "tool-call-chip.tsx"), "utf8");
  assert.match(chip, /isToolRunning\(status\) && result === undefined/);
});

test("silent agent runs abort after the inactivity timeout instead of looping forever", () => {
  const source = readFileSync(path.join(root, "server", "runtime", "worker-runner.ts"), "utf8");
  assert.match(source, /No new output for 5 minutes; the run was aborted/);
  assert.match(source, /action: "abort"/);
  assert.match(source, /updateJob\(job\.id, \{ status: "cancelled", error: message \}\)/);
  assert.match(source, /void activeRun\?\.cancel\(\)\.catch/);
  assert.doesNotMatch(source, /continuing instead of aborting/);
});

test("xAI provider path exposes live web search tools", () => {
  const source = ["remote-tools.ts", "options.ts", "context.ts", "stream.ts"].map((file) => readFileSync(path.join(root, "server", "providers", "adapters", file), "utf8")).join("\n");
  assert.match(source, /tools\.webSearch|tools\.web_search/);
  assert.match(source, /\.responses\(modelId\)/);
  assert.match(source, /onThinking/);
  assert.match(source, /part\.type === "reasoning-delta"/);
});

test("runtime timeline transport is durable SSE, not a client-side process-local bus", () => {
  const hook = readFileSync(path.join(root, "features", "chat", "run", "use-timeline.ts"), "utf8");
  const route = readFileSync(path.join(root, "app", "api", "runtime", "events", "route.ts"), "utf8");
  assert.doesNotMatch(hook, /runtimeEventBus/);
  assert.match(hook, /new EventSource\(/);
  assert.match(route, /listRunEvents\(/);
  assert.match(route, /runtimeEventFromRunEvent/);
  assert.doesNotMatch(route, /runtimeEventBus/);
});

test("workspace creation schemas require real content and worker loads deploy overrides", () => {
  const gateway = readFileSync(path.join(root, "packages/mcp-gateway/src/tools/conversation/conversation-catalog.mjs"), "utf8");
  const workerUnit = readFileSync(path.join(root, "deploy", "systemd", "metis-ai-worker.service.template"), "utf8");
  const plan = gateway.slice(gateway.indexOf('name: "create_plan"'), gateway.indexOf('name: "create_canvas"'));
  const canvasStart = gateway.indexOf('name: "create_canvas"');
  const canvas = gateway.slice(canvasStart, gateway.indexOf('name: "edit_plan"', canvasStart));
  assert.match(plan, /content: \{ type: "string", minLength: 1 \}/);
  assert.match(plan, /required: \["content"\]/);
  assert.match(canvas, /content: \{ type: "string", minLength: 1 \}/);
  assert.match(canvas, /required: \["content"\]/);
  assert.match(workerUnit, /EnvironmentFile=-YOUR_INSTALL_DIR\/.deploy\.env/);
});

test("completed runs hand the durable queue back to the server scheduler", () => {
  const jobs = readFileSync(path.join(root, "server", "db", "db-jobs.ts"), "utf8");
  const cursorWorker = readFileSync(path.join(root, "server", "runtime", "worker-runner.ts"), "utf8");
  const worker = readFileSync(path.join(root, "worker.ts"), "utf8");
  const provider = readFileSync(path.join(root, "server", "providers", "runner.ts"), "utf8");
  const chatRoute = readFileSync(path.join(root, "app", "api", "chats", "[id]", "route.ts"), "utf8")
    + readFileSync(path.join(root, "server", "chats", "chat-update.ts"), "utf8");
  const store = readFileSync(path.join(root, "server", "db", "db-store.ts"), "utf8");
  const shell = readShellSource();
  assert.match(jobs, /export function drainNextQueuedMessage/);
  assert.match(jobs, /claimQueuedMessageInTransaction/);
  assert.match(jobs, /export function getActiveParentJob/);
  assert.match(jobs, /json_extract\(data, '\$\.parentJobId'\) IS NULL/);
  assert.doesNotMatch(cursorWorker, /drainNextQueuedMessage\(/);
  assert.match(worker, /drainNextQueuedMessage\(chatId, userId\)/);
  // Sub-chats are ordinary chats (d16ddb2c): a chat is busy while it has ANY active job of its own, not only a parent job.
  assert.match(worker, /if \(getActiveJob\(chatId\)\) return null;/);
  assert.doesNotMatch(worker, /getActiveParentJob\(chatId\)/);
  assert.match(worker, /drainPersistedChatQueues\(\);/);
  assert.doesNotMatch(provider, /drainNextQueuedMessage\(/);
  assert.doesNotMatch(chatRoute, /drainNextQueuedMessage\(/);
  assert.match(store, /consumedIds\.has\(item\.id\)/);
  assert.match(shell, /consumed.has\(item.id\)/);
  assert.match(shell, /removedIdsFor\(/);
  assert.match(shell, /removedIds: removedIdsFor\(chatId\)/);
  assert.match(shell, /removedIds: removedQueueIdsRef\.current\.get\(id\)/);
});

test("live snapshots keep the optimistic model and merge queue tombstones", () => {
  const shell = readShellSource();
  assert.match(shell, /if \(!runtimeRef\.current\.has\(id\)\) \{[\s\S]*?setModelId\(next\.modelId\)/);
  assert.match(shell, /const liveRun = runtimeRef\.current\.has\(chatId\);\s*const modelSnapshotAccepted = !liveRun && settings\.acceptsSnapshot\(chatId, modelReadRevision\);\s*if \(data\.chat\.modelId && modelSnapshotAccepted\)/);
  assert.doesNotMatch(shell, /if \(data\.chat\.modelId\) setModelId\(data\.chat\.modelId\)/);
});

test("chat changes use durable SSE and keep snapshot sync running during a live send", () => {
  const shell = readShellSource();
  const route = readFileSync(path.join(root, "app", "api", "chats", "events", "route.ts"), "utf8");
  const sync = readFileSync(path.join(root, "server", "chats", "chat-sync.ts"), "utf8");
  const store = readFileSync(path.join(root, "server", "db", "db-store.ts"), "utf8");
  assert.match(shell, /new EventSource\("\/api\/chats\/events"\)/);
  assert.match(shell, /markChatRunning\(chatId, \{[\s\S]*?void refreshActiveChatFromServer\(chatId\)/);
  assert.match(shell, /if \(chatSyncConnectedRef\.current && !liveSnapshot\) return/);
  assert.match(shell, /if \(document\.visibilityState === "hidden"\) return/);
  assert.doesNotMatch(shell, /document\.visibilityState === "hidden" \|\| runtimeRef\.current\.has\(chatId\)/);
  assert.match(shell, /applyChatMessageCheckpoint\(chatId, mapApiMessages\(data\.chat\.messages, data\.chat\.runStatus\), isCurrent\)/);
  assert.match(route, /Last-Event-ID/);
  assert.match(route, /subscribeToDatabaseChanges/);
  assert.match(route, /listChatSyncEvents/);
  assert.match(sync, /watch\(directory/);
  assert.match(sync, /chat_sync_events/);
  assert.match(store, /function persistAssistantMessage[\s\S]*?recordChatSyncEvent\(/);
});

test("terminal stream events reconcile the durable chat without reloading the view", () => {
  const shell = readShellSource();
  const start = shell.indexOf("if (stillCurrentRun) clearChatRunning(chatId);");
  assert.notEqual(start, -1);
  const terminalReconcile = shell.slice(start, shell.indexOf("void loadChats()", start));
  assert.match(terminalReconcile, /refreshActiveChatFromServer\(chatId\)/);
  assert.doesNotMatch(terminalReconcile, /loadChat\(/);
  assert.doesNotMatch(terminalReconcile, /forceReload/);
});

test("the new-chat greeting uses the authenticated session username", () => {
  const shell = readShellSource();
  const statusRoute = readFileSync(path.join(root, "app", "api", "status", "route.ts"), "utf8");
  assert.match(statusRoute, /const user = await getAuthenticatedUser\(req\)/);
  assert.match(statusRoute, /username: user\?\.username/);
  assert.match(shell, /type StatusPayload = \{[\s\S]*?username\?: string/);
  assert.match(shell, /data\.authenticated && data\.username\?\.trim\(\)[\s\S]*?setUsername\(data\.username\.trim\(\)\)/);
});

test("terminal events and chat state commit before the worker lease is released", () => {
  const provider = readFileSync(path.join(root, "server", "providers", "runner.ts"), "utf8");
  const providerStart = provider.indexOf("const completedChat = updateChat(");
  const providerEnd = provider.indexOf("completionCommitted = true", providerStart);
  assert.ok(providerStart >= 0 && providerEnd > providerStart);
  const providerTerminal = provider.slice(providerStart, providerEnd);
  assert.ok(providerTerminal.indexOf('emit("done"') > providerTerminal.indexOf("updateChat("));
  assert.ok(providerTerminal.indexOf('status: "completed"') > providerTerminal.indexOf('emit("done"'));

  const cursor = readFileSync(path.join(root, "server", "runtime", "worker-runner.ts"), "utf8");
  const cursorStart = cursor.indexOf("updateProviderSessionBinding({", cursor.indexOf("const completedAt"));
  const cursorEnd = cursor.indexOf("if (!job.incognito", cursorStart);
  assert.ok(cursorStart >= 0 && cursorEnd > cursorStart);
  const cursorTerminal = cursor.slice(cursorStart, cursorEnd);
  assert.ok(cursorTerminal.indexOf("updateChat(job.chatId") >= 0);
  const cursorEmit = Math.min(
    ...['emit("done"', 'emit("error"'].map((needle) => {
      const index = cursorTerminal.indexOf(needle);
      return index < 0 ? Number.POSITIVE_INFINITY : index;
    }),
  );
  assert.ok(Number.isFinite(cursorEmit));
  assert.ok(cursorEmit > cursorTerminal.indexOf("updateChat(job.chatId"));
  assert.ok(cursorTerminal.indexOf("updateJob(job.id") > cursorEmit);
});

test("alternative-provider checkpoints persist a complete ordered message projection", () => {
  const provider = readFileSync(path.join(root, "server", "providers", "runner.ts"), "utf8");
  assert.match(provider, /const durableMessageProjection = \(\) =>/);
  assert.match(provider, /reconcileMessageParts\(\{/);
  assert.match(provider, /appendTextMessagePart\(parts, value\)/);
  assert.match(provider, /upsertToolMessagePart\(parts, normalizedTool\)/);
  assert.match(provider, /updateThinkingMessagePart\(parts, data\)/);
  assert.match(provider, /compactMessagePartsForPersistence\(durableParts\)/);
});

test("canonical timeline keeps durable tool kinds for correct visualization", () => {
  const converter = readFileSync(path.join(root, "server", "runtime", "from-run-event.ts"), "utf8");
  const reducer = readFileSync(path.join(root, "features", "chat", "run", "state", "reducer.ts"), "utf8");
  const card = readFileSync(path.join(root, "features", "chat", "run", "ToolRunCard.tsx"), "utf8");
  assert.match(converter, /kind: text\(data\.kind\)/);
  assert.match(reducer, /toolKind\?: string/);
  assert.match(reducer, /tool\.toolKind = toolEvent\.payload\.kind/);
  assert.doesNotMatch(card, /TOOL_ICONS\["edit"\]/);
  assert.doesNotMatch(card, /includes\("edit"\)/);
});

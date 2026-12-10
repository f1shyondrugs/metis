import { readShellSource } from "./helpers/read-shell-implementation.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import test, { after, before } from "node:test";

const dataDir = path.join(os.tmpdir(), `metis-shared-context-${randomUUID()}`);
process.env.CHAT_DATA_DIR = dataDir;
process.env.CHAT_DB_PATH = path.join(dataDir, "chat.sqlite");
process.env.MCP_BEARER_TOKEN = "shared-context-test-token";
// Off-thread search workers resolve from AI_CHAT_SERVER_SOURCE_DIR before AI_CHAT_INSTALL_DIR. Pin this checkout and
// point the install root at a directory without workers so an inherited live install can never be loaded.
process.env.AI_CHAT_SERVER_SOURCE_DIR = path.resolve(import.meta.dirname, "..");
process.env.AI_CHAT_INSTALL_DIR = path.join(dataDir, "legacy-install-without-workers");

const modulesPromise = Promise.all([
  import("../server/db/db-store"),
  import("../server/agents/shared-context"),
  import("../server/db/db-questions"),
  import("../server/devices/remote-clients"),
  import("../app/api/internal/mcp-workspace/route"),
  import("../app/api/internal/mcp-chat/route"),
  import("../server/db/sqlite"),
]);
let modules!: Awaited<typeof modulesPromise>;

let chatId = "";

function leaseHeaders(jobId: string, targetChatId = chatId, userId?: string) {
  const workerId = `test-worker-${jobId}`;
  const leaseToken = randomUUID();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 60_000).toISOString();
  const db = modules[6].getDatabase();
  db.prepare(
    `INSERT OR IGNORE INTO jobs (id, chat_id, user_id, data, status, updated_at) VALUES (?, ?, ?, ?, 'running', ?)`,
  ).run(
    jobId,
    targetChatId,
    userId ?? null,
    JSON.stringify({ id: jobId, chatId: targetChatId, userId, message: "test lease", status: "running", attempts: 1, revision: 1, createdAt: now.toISOString(), updatedAt: now.toISOString() }),
    now.toISOString(),
  );
  db.prepare(
    `INSERT OR REPLACE INTO job_leases (job_id, worker_id, lease_token, expires_at, updated_at) VALUES (?, ?, ?, ?, ?)`,
  ).run(jobId, workerId, leaseToken, expiresAt, now.toISOString());
  return {
    ...(userId ? { "X-AI-Chat-User-Id": userId } : {}),
    "X-AI-Chat-Worker-Id": workerId,
    "X-AI-Chat-Lease-Token": leaseToken,
  };
}

before(() => {
  return modulesPromise.then((resolved) => {
    modules = resolved;
    chatId = modules[0].createChat("Shared context test").id;
  });
});

after(async () => {
  await rm(dataDir, { recursive: true, force: true });
});

test("note creation is idempotent and optimistic conflicts are explicit", () => {
  const { createNote, listNotes, NoteConflictError, updateNote } = modules[1];
  const first = createNote({
    chatId,
    scope: "chat",
    title: "Context",
    content: "first",
    idempotencyKey: "same-note",
  });
  const retry = createNote({
    chatId,
    scope: "chat",
    title: "Context",
    content: "changed retry must not duplicate",
    idempotencyKey: "same-note",
  });
  assert.equal(retry.id, first.id);
  assert.equal(listNotes({ chatId }).length, 1);
  const updated = updateNote(first.id, { content: "second", expectedVersion: 1 });
  assert.equal(updated?.version, 2);
  assert.throws(
    () => updateNote(first.id, { content: "stale", expectedVersion: 1 }),
    (error) => error instanceof NoteConflictError,
  );
});

test("chat reverts restore chat notes without touching global notes", async () => {
  const { createNote, getNote, revertChatNotes, updateNote } = modules[1];
  const revertChatId = modules[0].createChat("Note revert test").id;
  const chatNote = createNote({
    chatId: revertChatId,
    scope: "chat",
    title: "Chat note",
    content: "before",
  });
  const globalNote = createNote({
    scope: "global",
    title: "Global note",
    content: "keep",
  });
  await new Promise((resolve) => setTimeout(resolve, 5));
  const cutoff = new Date().toISOString();
  await new Promise((resolve) => setTimeout(resolve, 5));
  updateNote(chatNote.id, { content: "after" });
  createNote({
    chatId: revertChatId,
    scope: "chat",
    title: "Created after cutoff",
    content: "remove",
  });

  const reverted = revertChatNotes(revertChatId, undefined, cutoff);
  assert.equal(reverted.length, 2);
  assert.equal(getNote(chatNote.id)?.content, "before");
  assert.equal(getNote(globalNote.id)?.content, "keep");
});

test("snapshots survive through the latest-valid record path", () => {
  const { createSnapshot, getLatestSnapshot } = modules[1];
  const snapshot = createSnapshot({
    chatId,
    checkpoint: "important",
    runStatus: "interrupted",
    resumeMarker: { safe: false, reason: "test" },
    availability: "needs_attention",
  });
  assert.equal(getLatestSnapshot(chatId)?.id, snapshot.id);
  assert.equal(getLatestSnapshot(chatId)?.availability, "needs_attention");
});

test("remote client enrollment is one-time and credentials are account-scoped", () => {
  const remote = modules[3];
  const ownerId = randomUUID();
  modules[6].getDatabase().prepare(
    "INSERT INTO users (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)",
  ).run(ownerId, `remote-${ownerId}`, "test", new Date().toISOString());
  const token = remote.createEnrollmentToken(ownerId);
  const enrolled = remote.registerRemoteClient(token.token, {
    name: "Test client",
    os: "linux",
    capabilities: ["get_info"],
  });
  assert.ok(enrolled?.client);
  assert.ok(enrolled?.credential);
  assert.equal(remote.registerRemoteClient(token.token, { name: "Replay" }), null);
  assert.equal(remote.authenticateRemoteClient(enrolled!.client!.id, enrolled!.credential!)?.ownerId, ownerId);
  assert.equal(remote.getRemoteClient(enrolled!.client!.id, randomUUID()), null);
});

test("ask_user answers exactly once and rejects stale versions", async () => {
  const { createPendingQuestion, resolveQuestion } = modules[2];
  const pending = createPendingQuestion(
    [{ question: "Continue?", options: ["Yes", "No"] }],
    chatId,
    undefined,
    { jobId: "job-test", runId: "run-test" },
  );
  const resolved = resolveQuestion(pending.questionId, ["Yes"], undefined, pending.version);
  assert.ok(resolved);
  assert.equal(resolved?.status, "answered");
  assert.equal(resolved?.answers[0], "Yes");
  const retry = resolveQuestion(pending.questionId, ["No"], undefined, pending.version);
  assert.ok(retry);
  assert.equal(retry?.status, "answered");
  assert.deepEqual(retry?.answers, ["Yes"]);
  assert.deepEqual(await pending.promise, ["Yes"]);
});

test("voice jobs enforce the hard duration limit", () => {
  const { createVoiceJob } = modules[1];
  assert.throws(
    () => createVoiceJob({
      mimeType: "audio/webm",
      durationSeconds: 3_601,
      sizeBytes: 100,
    }),
    /duration/,
  );
  const job = createVoiceJob({
    chatId,
    mimeType: "audio/webm",
    durationSeconds: 4,
    sizeBytes: 100,
    idempotencyKey: "voice-test",
  });
  assert.equal(job.status, "queued");
});

test("voice settings normalize provider defaults without retaining secrets", () => {
  const { normalizeVoiceSettings } = modules[1];
  const settings = normalizeVoiceSettings({
    provider: "custom",
    realtime: true,
    modelId: "  local-model  ",
    endpoint: " http://127.0.0.1:9000 ",
    maxDurationSeconds: 999999,
  });
  assert.equal(settings.provider, "custom");
  assert.equal(settings.modelId, "local-model");
  assert.equal(settings.realtime, true);
  assert.equal(settings.maxDurationSeconds, 3600);
  assert.equal("apiKey" in settings, false);
});

test("workspace creation is persisted, addressable, and idempotent", async () => {
  const { POST } = modules[4];
  const beforePage = modules[0].getChatPage(chatId, undefined, 100, 0);
  assert.equal(beforePage?.chat.workspaces?.length || 0, 0);
  const headers = {
    "Content-Type": "application/json",
    Authorization: "Bearer shared-context-test-token",
    "X-AI-Chat-Id": chatId,
    "X-AI-Chat-User-Id": "",
    "X-AI-Chat-Job-Id": "workspace-job",
    ...leaseHeaders("workspace-job"),
    "Idempotency-Key": "workspace-retry",
  };
  const create = () => POST(new Request("http://localhost/api/internal/mcp-workspace", {
    method: "POST",
    headers,
    body: JSON.stringify({ type: "plan", title: "Durable plan", content: "# Plan" }),
  }));
  const first = await create();
  const firstBody = await first.json() as { id?: string; workspaceLink?: string };
  const retry = await create();
  const retryBody = await retry.json() as { id?: string };
  assert.equal(first.status, 200);
  assert.equal(retry.status, 200);
  assert.equal(retryBody.id, firstBody.id);
  const list = await POST(new Request("http://localhost/api/internal/mcp-workspace", {
    method: "POST",
    headers: { ...headers, "Idempotency-Key": "" },
    body: JSON.stringify({ action: "list", type: "plan" }),
  }));
  const listBody = await list.json() as { workspaces?: Array<{ id: string }> };
  assert.equal(listBody.workspaces?.filter((item) => item.id === firstBody.id).length, 1);
  const afterPage = modules[0].getChatPage(chatId, undefined, 100, 0);
  assert.equal(afterPage?.chat.workspaces?.some((item) => item.id === firstBody.id), true);
  const open = await POST(new Request("http://localhost/api/internal/mcp-workspace", {
    method: "POST",
    headers: { ...headers, "Idempotency-Key": "" },
    body: JSON.stringify({ action: "open", id: firstBody.id }),
  }));
  const openBody = await open.json() as { workspaceLink?: string };
  assert.equal(openBody.workspaceLink, firstBody.workspaceLink);
});

test("chat keywords are normalized, persisted, and searchable through MCP", async () => {
  const { POST } = modules[5];
  const headers = {
    "Content-Type": "application/json",
    Authorization: "Bearer shared-context-test-token",
    "X-AI-Chat-Id": chatId,
    "X-AI-Chat-User-Id": "",
    "X-AI-Chat-Job-Id": "keyword-job",
    ...leaseHeaders("keyword-job"),
  };
  const update = await POST(new Request("http://localhost/api/internal/mcp-chat", {
    method: "POST",
    headers,
    body: JSON.stringify({
      keywords: [" React ", "react", "Canvas"],
    }),
  }));
  assert.equal(update.status, 200);
  const updateBody = await update.json() as { keywords?: string[] };
  assert.deepEqual(updateBody.keywords, ["React", "Canvas"]);
  assert.deepEqual(modules[0].getChat(chatId)?.keywords, ["React", "Canvas"]);

  const search = await POST(new Request("http://localhost/api/internal/mcp-chat", {
    method: "POST",
    headers,
    body: JSON.stringify({ action: "search", query: "canvas" }),
  }));
  assert.equal(search.status, 200);
  const searchBody = await search.json() as {
    results?: Array<{ chatId: string; matchedKeywords?: string[] }>;
  };
  assert.equal(searchBody.results?.some((result) =>
    result.chatId === chatId && result.matchedKeywords?.includes("Canvas"),
  ), true);
});

test("agent chat titles respect the per-chat rename lock", async () => {
  const { POST } = modules[5];
  const { createChat, getChat, updateChat, normalizeChatTitle } = modules[0];
  const titled = createChat("New chat");
  const headers = {
    "Content-Type": "application/json",
    Authorization: "Bearer shared-context-test-token",
    "X-AI-Chat-Id": titled.id,
    "X-AI-Chat-User-Id": "",
    "X-AI-Chat-Job-Id": "title-job",
    ...leaseHeaders("title-job", titled.id),
  };

  const normalized = normalizeChatTitle("  Memory only on explicit remember please keep this very long fallback prompt  ");
  assert.ok(normalized.length <= 49);
  assert.match(normalized, /^Memory only on explicit/);
  assert.match(normalized, /…$/);

  const update = await POST(new Request("http://localhost/api/internal/mcp-chat", {
    method: "POST",
    headers,
    body: JSON.stringify({
      action: "title",
      title: "  Agent chat titles  ",
    }),
  }));
  assert.equal(update.status, 200);
  const updateBody = await update.json() as { title?: string; titleSource?: string; updated?: boolean };
  assert.equal(updateBody.title, "Agent chat titles");
  assert.equal(updateBody.titleSource, "agent");
  assert.equal(updateBody.updated, true);
  assert.equal(getChat(titled.id)?.title, "Agent chat titles");
  assert.equal(getChat(titled.id)?.titleSource, "agent");

  const longTitle = await POST(new Request("http://localhost/api/internal/mcp-chat", {
    method: "POST",
    headers,
    body: JSON.stringify({
      action: "title",
      title: "This is an extremely long chat title that must be shortened for the sidebar",
    }),
  }));
  const longBody = await longTitle.json() as { title?: string };
  assert.ok((longBody.title || "").length <= 49);
  assert.match(longBody.title || "", /…$/);

  updateChat(titled.id, { title: "Pinned by user", titleSource: "user" });
  const skipped = await POST(new Request("http://localhost/api/internal/mcp-chat", {
    method: "POST",
    headers,
    body: JSON.stringify({
      action: "title",
      title: "Agent should not overwrite this",
    }),
  }));
  const skippedBody = await skipped.json() as { title?: string; titleSource?: string; updated?: boolean; skipped?: string };
  assert.equal(skipped.status, 200);
  assert.equal(skippedBody.updated, false);
  assert.equal(skippedBody.skipped, "agent-title-locked");
  assert.equal(skippedBody.title, "Pinned by user");
  assert.equal(getChat(titled.id)?.title, "Pinned by user");
  assert.equal(getChat(titled.id)?.titleSource, "user");

  updateChat(titled.id, { agentTitleLocked: false });
  const unlocked = await POST(new Request("http://localhost/api/internal/mcp-chat", {
    method: "POST",
    headers,
    body: JSON.stringify({
      action: "title",
      title: "Agent can rename again",
    }),
  }));
  const unlockedBody = await unlocked.json() as { title?: string; updated?: boolean };
  assert.equal(unlocked.status, 200);
  assert.equal(unlockedBody.updated, true);
  assert.equal(unlockedBody.title, "Agent can rename again");

  updateChat(titled.id, {
    title: "Explicitly locked",
    titleSource: "user",
    agentTitleLocked: true,
  });
  const explicitlyLocked = await POST(new Request("http://localhost/api/internal/mcp-chat", {
    method: "POST",
    headers,
    body: JSON.stringify({
      action: "title",
      title: "Blocked agent rename",
    }),
  }));
  const explicitlyLockedBody = await explicitlyLocked.json() as { title?: string; updated?: boolean; skipped?: string };
  assert.equal(explicitlyLocked.status, 200);
  assert.equal(explicitlyLockedBody.updated, false);
  assert.equal(explicitlyLockedBody.skipped, "agent-title-locked");
  assert.equal(explicitlyLockedBody.title, "Explicitly locked");
  assert.equal(getChat(titled.id)?.agentTitleLocked, true);
  assert.equal(modules[0].listChatsForUser().find((chat) => chat.id === titled.id)?.agentTitleLocked, true);
});

test("chat goal keeps selected @ context across turns and clears it with the goal", async () => {
  const { createChat, getChat, updateChat } = modules[0];
  const { formatChatGoal } = await import("../server/chats/chat-goal");
  const chat = createChat("Goal context test");
  updateChat(chat.id, {
    sessionState: {
      goal: "Use @Motion spec for the animation",
      goalReferences: [{ kind: "canvas", id: "motion-spec", label: "Motion spec", content: "Duration: 180ms" }],
    },
  });
  const saved = getChat(chat.id);
  assert.equal(saved?.sessionState?.goalReferences?.[0]?.label, "Motion spec");
  assert.match(formatChatGoal(saved?.sessionState, saved?.ownerId, chat.id), /Duration: 180ms/);

  updateChat(chat.id, { sessionState: { goal: null, goalReferences: [] } });
  const cleared = getChat(chat.id);
  assert.equal(cleared?.sessionState?.goalReferences, undefined);
  assert.equal(formatChatGoal(cleared?.sessionState, cleared?.ownerId, chat.id), "");
});

test("subagents inherit the chat goal and parent-scoped goal references", async () => {
  const { createChat, getChat, updateChat } = modules[0];
  const { createNote } = modules[1];
  const { formatChatGoal } = await import("../server/chats/chat-goal");
  const { POST } = await import("../app/api/internal/mcp-subagent/route");
  const { createUser } = await import("../server/auth/auth");
  const ownerId = createUser("goal-parent-owner", "synthetic-password").id;
  const providers = await import("../server/providers/provider-connections");
  (await import("../server/providers/model-access")).ensureAllModelAccess(ownerId);
  const connection = providers.upsertProviderConnection(ownerId, {
    providerKey: "ollama", slug: "goal-fixture", label: "Goal fixture", authType: "local", baseUrl: "http://127.0.0.1:1",
  });
  assert.ok(connection);
  providers.saveProviderModels(connection.id, [{ id: "fixture-chat-model", displayName: "Fixture model" }]);
  const parent = createChat("Goal parent", undefined, ownerId, { id: `ollama:${connection.id}:fixture-chat-model` });
  const note = createNote({ ownerId, chatId: parent.id, scope: "chat", title: "Goal source", content: "Use the compact layout" });
  updateChat(parent.id, { sessionState: {
    goal: "Follow @Goal source",
    goalReferences: [{ kind: "note", id: note.id, label: note.title }],
  } }, ownerId);
  const parentJobId = randomUUID();
  const response = await POST(new Request("http://localhost/api/internal/mcp-subagent", {
    method: "POST",
    headers: {
      Authorization: "Bearer shared-context-test-token",
      "Content-Type": "application/json",
      "X-AI-Chat-Id": parent.id,
      "X-AI-Chat-Job-Id": parentJobId,
      ...leaseHeaders(parentJobId, parent.id, ownerId),
    },
    body: JSON.stringify({ prompt: "Inspect the layout", title: "Goal child", wait: false }),
  }));
  assert.equal(response.status, 200);
  const result = await response.json() as { chatId: string };
  const child = getChat(result.chatId, ownerId);
  assert.equal(child?.sessionState?.goal, "Follow @Goal source");
  assert.equal(child?.sessionState?.goalOriginChatId, parent.id);
  assert.match(formatChatGoal(child?.sessionState, child?.ownerId, child!.id), /Use the compact layout/);
});

test("agent prompt tells the model to set a short chat title", async () => {
  const { chatMetadataPrompt } = await import("../server/chats/chat-metadata-prompt");
  const source = readFileSync(new URL("../server/runtime/worker-runner.ts", import.meta.url), "utf8");
  assert.match(source, /chatMetadataPrompt/);
  assert.match(chatMetadataPrompt({}), /update_chat_title with a 2-6 word label/);
  assert.match(chatMetadataPrompt({}), /not the first prompt/);
  assert.match(chatMetadataPrompt({ agentTitleLocked: true }), /The user locked this chat title. Do not call update_chat_title/);
});

test("rename modal exposes the agent title lock", () => {
  const source = readShellSource();
  assert.match(source, /Lock renaming for agent/);
  assert.match(source, /type="checkbox"/);
  assert.match(source, /agentTitleLocked: renameAgentTitleLocked/);
});

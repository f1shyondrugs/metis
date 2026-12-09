import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { ProviderContext } from "../server/providers/adapters/provider-support";

const root = mkdtempSync(path.join(os.tmpdir(), "metis-stable-assistant-"));
Object.assign(process.env, {
  CHAT_DATA_DIR: root, CHAT_DB_PATH: path.join(root, "chat.sqlite"),
  AI_CHAT_ROOT: root, AGENT_CWD: root, AI_CHAT_INSTALL_DIR: root,
  AI_CHAT_SERVER_SOURCE_DIR: path.resolve(import.meta.dirname, ".."),
  AI_CHAT_SECRETS_KEY: "00".repeat(32),
});
delete process.env.AI_CHAT_JOB_ID;
delete process.env.AI_CHAT_WORKER_ID;
delete process.env.AI_CHAT_JOB_LEASE_TOKEN;

test("only the client's optimistic assistant id shape is accepted", async () => {
  const { clientAssistantMessageId, runAssistantMessageId } = await import("../server/chats/run-assistant-id");
  const id = `a-${randomUUID()}`;
  assert.equal(clientAssistantMessageId(id), id);
  assert.equal(clientAssistantMessageId(` ${id} `), id);
  for (const bad of [randomUUID(), "a-short", "a-../../x", `a-${"x".repeat(200)}`, 42, null, undefined]) {
    assert.equal(clientAssistantMessageId(bad), undefined, String(bad));
  }
  // First attempt uses the requested id; a retry or continuation never
  // writes into an already stored message.
  assert.equal(runAssistantMessageId({ assistantMessageId: id }, () => false, () => "fresh"), id);
  assert.equal(runAssistantMessageId({ assistantMessageId: id }, () => true, () => "fresh"), "fresh");
  assert.equal(runAssistantMessageId({}, () => false, () => "fresh"), "fresh");
  assert.equal(runAssistantMessageId({ assistantMessageId: "u-evil-id" }, () => false, () => "fresh"), "fresh");
});

test("a checkpoint that arrives before the assistantId event does not duplicate the live answer", async () => {
  const { mergeChatMessages } = await import("../shared/contracts/tool-call-display");
  const { bindRunAssistantMessageId } = await import("../features/chat/run/run-transcript");
  type M = { id: string; role: "user" | "assistant"; content?: string; streaming?: boolean; parts?: Array<{ type?: string; content?: string }>; tools?: unknown[] };
  const user: M = { id: "u-1", role: "user", content: "hi" };
  const optimistic = `a-${randomUUID()}`;
  const live: M[] = [user, { id: optimistic, role: "assistant", content: "Hello wor", streaming: true, parts: [{ type: "text", content: "Hello wor" }] }];

  // Stable id: the stored answer shares the placeholder id.
  const checkpoint: M[] = [user, { id: optimistic, role: "assistant", content: "Hello", tools: [{ id: "t1" }] }];
  const merged = mergeChatMessages(live, checkpoint, optimistic);
  assert.equal(merged.filter(m => m.role === "assistant").length, 1);
  assert.equal(merged.find(m => m.role === "assistant")?.content, "Hello wor", "the SSE-owned body stays authoritative");
  assert.equal(bindRunAssistantMessageId(merged as never, optimistic, optimistic), merged as never, "the later assistantId event is a no-op");

  // The reader already holds the server id while the list still has the
  // placeholder (e.g. a retry attempt with a fresh id): adopt exactly that id.
  const serverId = randomUUID();
  const bound = mergeChatMessages(live, [user, { id: serverId, role: "assistant", content: "Hello" }], serverId);
  assert.deepEqual(bound.map(m => m.id), ["u-1", serverId]);
  assert.equal(bound[1].content, "Hello wor");
  // An unrelated assistant message (automation) is never adopted by position.
  const unrelated = mergeChatMessages(live, [user, { id: "automation", role: "assistant", content: "Auto" }], serverId);
  assert.deepEqual(unrelated.map(m => m.id).sort(), ["u-1", optimistic, "automation"].sort());
  assert.equal(unrelated.find(m => m.id === optimistic)?.content, "Hello wor");
  assert.equal(unrelated.find(m => m.id === "automation")?.content, "Auto");

  // The previous behaviour: a different random server id renders twice until
  // the assistantId event arrives. Documented here so the regression stays visible.
  const legacy = mergeChatMessages(live, [user, { id: randomUUID(), role: "assistant", content: "Hello" }], optimistic);
  assert.equal(legacy.filter(m => m.role === "assistant").length, 2);
});

test("the real runner stores the answer under the client's placeholder id once, never twice", async t => {
  const sqlite = await import("../server/db/sqlite");
  const connections = await import("../server/providers/provider-connections");
  const store = await import("../server/db/db-store");
  const jobs = await import("../server/db/db-jobs");
  const { aiSdkAdapter } = await import("../server/providers/adapters/ai-sdk");
  const { runAlternativeProviderJob } = await import("../server/providers/runner");
  const userId = randomUUID();
  sqlite.getDatabase().prepare("INSERT INTO users (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)").run(userId, userId, "unused", new Date().toISOString());
  const connection = connections.upsertProviderConnection(userId, { providerKey: "openai", slug: "stable-id-fixture", label: "Stable id fixture", authType: "api_key", secret: "unused", enabled: true })!;
  const modelId = `openai:${connection.id}:fixture-model`;
  const chat = store.createChat("Stable runner", undefined, userId, { id: modelId });
  let reply = "Erledigt.";
  t.mock.method(aiSdkAdapter, "runTurn", async (context: ProviderContext) => {
    context.onText(reply);
    return {};
  });
  const clientId = `a-${randomUUID()}`;
  const first = jobs.enqueueJob({ chatId: chat.id, userId, modelId, message: "Los", assistantMessageId: clientId });
  const claimed = jobs.claimNextJob()!;
  assert.equal(claimed.id, first.id);
  await runAlternativeProviderJob(claimed, store.getChat(chat.id, userId)!);
  assert.equal(jobs.getJob(first.id)?.status, "completed", String(jobs.getJob(first.id)?.error));
  const assistants = store.getChat(chat.id, userId)!.messages.filter(message => message.role === "assistant");
  assert.deepEqual(assistants.map(message => message.id), [clientId]);
  assert.equal(assistants[0].content, "Erledigt.");
  const events = jobs.listRunEvents(chat.id, userId, 0, first.id) as unknown as Array<{ event: string; data: unknown }>;
  assert.deepEqual(events.find(event => event.event === "assistantId")?.data, { messageId: clientId });

  // A later run that requests an id already stored keeps the earlier answer intact.
  reply = "Zweite Antwort.";
  const second = jobs.enqueueJob({ chatId: chat.id, userId, modelId, message: "Noch einmal", assistantMessageId: clientId });
  const next = jobs.claimNextJob()!;
  assert.equal(next.id, second.id);
  await runAlternativeProviderJob(next, store.getChat(chat.id, userId)!);
  const after = store.getChat(chat.id, userId)!.messages.filter(message => message.role === "assistant");
  assert.equal(after.length, 2);
  assert.equal(after[0].id, clientId);
  assert.equal(after[0].content, "Erledigt.");
  assert.notEqual(after[1].id, clientId);
  assert.equal(after[1].content, "Zweite Antwort.");
});

test("POST /api/chat stores the client assistant id on the job, and only valid ids", { timeout: 30000 }, async t => {
  const [{ getDatabase }, store, jobs, { POST }] = await Promise.all([
    import("../server/db/sqlite"), import("../server/db/db-store"), import("../server/db/db-jobs"),
    import("../app/api/chat/route"),
  ]);
  const db = getDatabase();
  const owner = randomUUID(), token = randomUUID();
  db.prepare("INSERT INTO users(id,username,password_hash,created_at) VALUES(?,?,?,?)")
    .run(owner, owner, "unused", new Date().toISOString());
  db.prepare("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)")
    .run(createHash("sha256").update(token).digest("hex"), owner, "2099-01-01T00:00:00.000Z");
  db.prepare("INSERT OR IGNORE INTO notification_observer(key,cursor) VALUES ('runs',0)").run();
  t.after(async () => {
    await new Promise(resolve => setTimeout(resolve, 500));
    db.close(); rmSync(root, { recursive: true, force: true });
  });
  const submit = async (body: Record<string, unknown>) => POST(new Request("http://fixture/api/chat", {
    method: "POST", headers: { cookie: "ai_chat_auth=" + token },
    body: JSON.stringify(body),
  }));

  const chat = store.createChat("Stable id", undefined, owner);
  const assistantMessageId = `a-${randomUUID()}`;
  const accepted = await submit({ chatId: chat.id, message: "synthetic", messageId: randomUUID(), assistantMessageId });
  assert.equal(accepted.status, 202, await accepted.clone().text());
  const { jobId } = await accepted.json() as { jobId: string };
  assert.equal(jobs.getJob(jobId)?.assistantMessageId, assistantMessageId);

  const other = store.createChat("Invalid id", undefined, owner);
  const rejected = await submit({ chatId: other.id, message: "synthetic", messageId: randomUUID(), assistantMessageId: "not-a-client-id" });
  assert.equal(rejected.status, 202);
  const rejectedJob = jobs.getJob((await rejected.json() as { jobId: string }).jobId);
  assert.equal(rejectedJob?.assistantMessageId, undefined);
});

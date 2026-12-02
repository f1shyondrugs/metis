import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

const root = mkdtempSync(path.join(tmpdir(), "metis-revert-route-"));
const bearer = randomUUID();
Object.assign(process.env, {
  CHAT_DATA_DIR: root,
  CHAT_DB_PATH: path.join(root, "chat.sqlite"),
  AI_CHAT_ROOT: root,
  AGENT_CWD: root,
  CHAT_PASSWORD: "",
  METIS_AI_BOOTSTRAP_PASSWORD: "",
  CHAT_LEGACY_HEADER_AUTH: "false",
  MCP_BEARER_TOKEN: bearer,
});
for (const key of ["AI_CHAT_JOB_ID", "AI_CHAT_WORKER_ID", "AI_CHAT_JOB_LEASE_TOKEN", "AI_CHAT_TEST_BYPASS_LEASE"]) {
  delete process.env[key];
}

const modules = Promise.all([
  import("../server/auth/auth"),
  import("../server/db/db-store"),
  import("../server/db/db-jobs"),
  import("../server/db/sqlite"),
  import("../server/agents/shared-context"),
  import("../app/api/internal/mcp-chat/route"),
  import("../app/api/chats/[id]/revert/route"),
]);
test.after(async () => {
  (await modules)[3].getDatabase().close();
  rmSync(root, { recursive: true, force: true });
});

test("MET80: real title and revert routes preserve the correct turn boundary in SQLite", async t => {
  const [auth, store, jobs, sqlite, notes, metadata, revert] = await modules;
  assert.equal(sqlite.getDatabase().prepare("PRAGMA database_list").get()?.file, process.env.CHAT_DB_PATH);
  const password = randomUUID();
  const owner = auth.createUser("revert-route-owner", password);
  const session = auth.authenticateUser(owner.username, password);
  assert.ok(session?.token);

  function fixture() {
    const { id } = store.createChat("Initial title", undefined, owner.id);
    const append = (message: Parameters<typeof store.appendMessage>[1]) => store.appendMessage(id, message, owner.id);
    const read = () => store.getChat(id, owner.id)!;
    const rewind = (body: unknown) => revert.POST(new Request("http://fixture/revert", {
      method: "POST",
      headers: { cookie: "ai_chat_auth=" + session!.token, "content-type": "application/json" },
      body: JSON.stringify(body),
    }), { params: Promise.resolve({ id }) });
    return { id, append, read, rewind };
  }

  function begin(chat: ReturnType<typeof fixture>, messageId: string) {
    chat.append({ id: messageId, role: "user", content: "Synthetic prompt", createdAt: "2020-01-01T00:00:00.000Z" });
    const job = jobs.enqueueJob({ chatId: chat.id, userId: owner.id, messageId, message: "Synthetic prompt" });
    const lease = jobs.claimNextJob({ workerId: "revert-fixture" });
    assert.ok(lease?.leaseToken);
    assert.equal(lease.id, job.id);
    const rename = (title: string, chatId = chat.id) => metadata.POST(new Request("http://fixture/mcp-chat", {
      method: "POST",
      headers: {
        authorization: "Bearer " + bearer,
        "x-ai-chat-id": chatId,
        "x-ai-chat-user-id": owner.id,
        "x-ai-chat-job-id": job.id,
        "x-ai-chat-worker-id": "revert-fixture",
        "x-ai-chat-lease-token": lease.leaseToken!,
      },
      body: JSON.stringify({ action: "title", title }),
    }));
    return { job, rename, finish: () => jobs.updateJob(job.id, { status: "completed" }) };
  }

  await t.test("MET80_TITLE_CHAIN_AND_REVERT_SCOPE", async () => {
    const chat = fixture();
    const kept = begin(chat, "first");
    assert.equal((await kept.rename("Retained agent title")).status, 200);
    kept.finish();

    const changed = begin(chat, "second");
    assert.equal((await changed.rename("Intermediate agent title")).status, 200);
    assert.equal((await changed.rename("Discarded agent title")).status, 200);
    const note = notes.createNote({ ownerId: owner.id, chatId: chat.id, scope: "chat", content: "Discard" });
    const global = notes.createNote({ ownerId: owner.id, scope: "global", content: "Keep" });
    const file = path.join(root, "revert-fixture.txt");
    const conflictFile = path.join(root, "revert-fixture-conflict.txt");
    const nonFile = path.join(root, "revert-fixture-directory");
    mkdirSync(nonFile);
    writeFileSync(file, "final");
    writeFileSync(conflictFile, "independent change");
    chat.append({ id: "reply", role: "assistant", content: "```canvas", tools: [
      { id: "edit-1", name: "edit_file", kind: "edit", status: "completed", path: file, diff: { before: "original", after: "middle" } },
      { id: "edit-2", name: "edit_file", kind: "edit", status: "completed", path: file, diff: { before: "middle", after: "final" } },
      { id: "edit-3", name: "edit_file", kind: "edit", status: "completed", path: conflictFile, diff: { before: "before", after: "after" } },
      { id: "edit-4", name: "edit_file", kind: "edit", status: "completed", path: nonFile, diff: { before: "deleted file" } },
      { id: "external", name: "example_external_action", status: "completed" },
    ] });
    store.updateChat(chat.id, {
      agentId: "stale-cursor",
      queuedMessages: [{ id: "queued", text: "Discard" }],
      pendingApproval: { id: "approval", title: "Discard", createdAt: new Date().toISOString() },
      canvas: "Discard",
      keywords: ["keep"],
      sessionState: { input: "Independent draft", providerSessions: {
        fixture: { execution: "codex-sdk", connectionId: "fixture", contextOwner: "native",
          lastKnownGoodCursor: "stale-native-cursor", updatedAt: new Date().toISOString() },
      } },
    }, owner.id);

    assert.equal((await chat.rewind(null)).status, 400);
    assert.equal((await chat.rewind({ messageId: "missing" })).status, 404);
    assert.equal(jobs.getJob(changed.job.id)?.status, "running");
    const response = await chat.rewind({ messageId: "second", keepMessage: true });
    assert.equal(response.status, 200);
    const payload = await response.json();
    const saved = chat.read();
    assert.equal(saved.title, "Retained agent title");
    assert.equal(payload.chat.title, saved.title);
    assert.equal(saved.titleSource, "agent");
    assert.deepEqual(saved.messages.map(m => m.id), ["first", "second"]);
    assert.equal(saved.agentId, undefined);
    assert.equal(saved.queuedMessages, undefined);
    assert.equal(saved.pendingApproval, undefined);
    assert.equal(saved.canvas, undefined);
    assert.equal(saved.sessionState?.providerSessions, undefined);
    assert.equal(saved.sessionState?.input, "Independent draft");
    assert.deepEqual(saved.keywords, ["keep"]);
    assert.deepEqual(payload.revertedNotes, [note.id]);
    assert.equal(notes.getNote(note.id, owner.id), null);
    assert.equal(notes.getNote(global.id, owner.id)?.content, "Keep");
    assert.equal(readFileSync(file, "utf8"), "original");
    assert.equal(readFileSync(conflictFile, "utf8"), "independent change");
    assert.ok(statSync(nonFile).isDirectory());
    assert.deepEqual(payload.conflicts.map((entry: { path: string }) => entry.path), [nonFile, conflictFile]);
    assert.match(payload.warnings.join(" "), /Canvas content was cleared/);
    assert.deepEqual(payload.nonReversible.names, ["example_external_action"]);
    assert.equal(jobs.getJob(changed.job.id)?.status, "cancelled");
    assert.equal((await changed.rename("Late stale write")).status, 409);
    assert.equal((await chat.rewind({ messageId: "first" })).status, 200);
    assert.equal(chat.read().title, "Initial title");
    assert.equal(chat.read().titleSource, "default");
    assert.deepEqual(chat.read().messages, []);
  });

  await t.test("MET80_MANUAL_TITLE_AND_LEASE_SCOPE", async () => {
    const chat = fixture();
    const run = begin(chat, "prompt");
    assert.equal((await run.rename("Foreign lease attempt", fixture().id)).status, 403);
    assert.equal((await run.rename("Agent title")).status, 200);
    store.updateChat(chat.id, { title: "Manual rename", titleSource: "user", agentTitleLocked: false }, owner.id);
    assert.equal((await run.rename("Later agent title")).status, 200);
    chat.append({ id: "reply", role: "assistant", content: "Synthetic reply" });
    assert.equal((await chat.rewind({ messageId: "reply", keepMessage: true })).status, 200);
    assert.equal(chat.read().title, "Later agent title");
    assert.equal((await chat.rewind({ messageId: "reply" })).status, 200);
    assert.equal(chat.read().title, "Manual rename");
    assert.equal(chat.read().titleSource, "user");
    assert.equal(chat.read().agentTitleLocked, false);
    assert.deepEqual(chat.read().messages.map(m => m.id), ["prompt"]);
    assert.equal((await chat.rewind({ messageId: "prompt" })).status, 200);
    assert.equal(chat.read().title, "Manual rename");
  });

  await t.test("MET80_LEGACY_TITLES_ARE_NOT_GUESSED", async () => {
    const chat = fixture();
    const legacy = chat.read();
    delete legacy.titleSource;
    store.saveChat(legacy);
    const run = begin(chat, "first");
    assert.equal((await run.rename("Agent title")).status, 200);
    assert.equal((await chat.rewind({ messageId: "first" })).status, 200);
    assert.equal(chat.read().title, "Initial title");
    assert.equal(chat.read().titleSource, undefined);

    chat.append({ id: "legacy", role: "user", content: "Historical prompt" });
    store.saveChat({ ...chat.read(), title: "Untracked title", titleSource: "agent" });
    assert.equal((await chat.rewind({ messageId: "legacy" })).status, 200);
    assert.equal(chat.read().title, "Untracked title");
  });
});

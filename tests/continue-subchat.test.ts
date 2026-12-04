import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";

const root = mkdtempSync(path.join(os.tmpdir(), "metis-continue-subchat-"));
Object.assign(process.env, { CHAT_DATA_DIR: root, CHAT_DB_PATH: path.join(root, "chat.sqlite"), AI_CHAT_ROOT: root, AGENT_CWD: root, CHAT_PASSWORD: "", METIS_AI_BOOTSTRAP_PASSWORD: "" });
for (const key of ["AI_CHAT_JOB_ID", "AI_CHAT_WORKER_ID", "AI_CHAT_JOB_LEASE_TOKEN"]) delete process.env[key];
after(() => rmSync(root, { recursive: true, force: true }));

test("finished delegated chats reopen on their existing id; unrelated or active chats stay unchanged", async () => {
  const [auth, chats, jobs, route, sqlite, submit, models] = await Promise.all([
    import("../server/auth/auth"), import("../server/db/db-store"), import("../server/db/db-jobs"),
    import("../app/api/chats/[id]/continue-subchat/route"), import("../server/db/sqlite"),
    import("../server/chats/chat-submit"), import("../shared/model-picker/types"),
  ]);
  const owner = auth.createUser("subchat-test-owner", "synthetic-password");
  const other = auth.createUser("subchat-test-other", "synthetic-password");
  const cookie = (user: typeof owner) => "ai_chat_auth=" + auth.authenticateUser(user.username, "synthetic-password")!.token;
  const ownerCookie = cookie(owner);
  const request = (id: string, credential = ownerCookie, origin = "http://fixture") => route.POST(
    new Request("http://fixture/api/chats/" + id + "/continue-subchat", { method:"POST", headers: {cookie: credential, origin} }),
    { params: Promise.resolve({ id }) },
  );
  const connection = "subchat-model-connection";
  sqlite.getDatabase().prepare("INSERT INTO provider_connections(id,owner_id,provider_key,slug,label,auth_type,config,enabled,created_at,updated_at) VALUES (?, ?, 'openai', 'subchat-fixture', 'Fixture', 'api_key', '{}', 1, datetime('now'), datetime('now'))").run(connection, owner.id);
  sqlite.getDatabase().prepare("INSERT INTO provider_models(connection_id,canonical_id,display_name,capabilities,discovered_at) VALUES (?, 'fixture-reply', 'Fixture reply', '{}', datetime('now'))").run(connection);
  const modelId = models.modelKey("openai", "fixture-reply", connection);
  const parent = chats.createChat("Parent", undefined, owner.id);
  const unrelated = chats.createChat("Unrelated", undefined, owner.id);
  const child = chats.createChat("Sub-chat", undefined, owner.id, {id: modelId});
  chats.updateChat(child.id, { archived: true, runStatus: "running" }, owner.id);
  chats.updateChat(unrelated.id, { archived: true, runStatus: "completed" }, owner.id);
  chats.appendMessage(child.id, { id: "original-user", role: "user", content: "Initial assignment" }, owner.id);
  const job = jobs.enqueueJob({ chatId: child.id, userId: owner.id, message: "Initial assignment", messageId: "original-user", parentChatId: parent.id, parentJobId: "parent-fixture", subagentDedupeId: "delegate-fixture", modelId });
  assert.equal((await request(child.id, cookie(other))).status, 404);
  assert.equal((await request(child.id, ownerCookie, "https://unrelated.example")).status, 403);
  assert.equal((await request(unrelated.id)).status, 404);
  assert.equal((await request(child.id)).status, 409);
  assert.equal(chats.getChatMetadata(child.id, owner.id)?.archived, true);

  jobs.updateJob(job.id, { status: "completed" }, { control: true });
  chats.updateChat(child.id, { runStatus: "completed" }, owner.id);
  chats.appendMessage(child.id, { id: "original-answer", role: "assistant", content: "Completed assignment" }, owner.id);
  const reopened = await request(child.id);
  assert.equal(reopened.status, 200);
  assert.deepEqual(await reopened.json(), { chatId: child.id });
  assert.equal(Boolean(chats.getChatMetadata(child.id, owner.id)?.archived), false);
  assert.equal((await request(child.id)).status, 200);
  assert.equal(chats.getChatMetadata(unrelated.id, owner.id)?.archived, true);

  const reply = await submit.submitChat(new Request("http://fixture/api/chat", {
    method: "POST", headers: { cookie: ownerCookie, "Content-Type": "application/json" },
    body: JSON.stringify({ chatId: child.id, message: "Follow-up in the same chat", modelId, messageId: "follow-up" }),
  }));
  assert.equal(reply.status, 202);
  assert.equal(jobs.getJobForMessageId(child.id, "follow-up")?.chatId, child.id);
  const history = chats.getChat(child.id, owner.id)!.messages;
  assert.equal(history[0]?.id, "original-user");
  assert(history.some(message => message.id === "original-answer"));
  assert(history.some(message => message.content === "Follow-up in the same chat"));
  assert.deepEqual(chats.getChat(parent.id, owner.id)?.messages, []);
});

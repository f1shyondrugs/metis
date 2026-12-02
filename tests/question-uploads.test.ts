import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const root = mkdtempSync(path.join(os.tmpdir(), "metis-question-uploads-"));
Object.assign(process.env, { CHAT_DATA_DIR: root, CHAT_DB_PATH: path.join(root, "chat.sqlite"), AGENT_CWD: root, AI_CHAT_ROOT: root });
test.after(() => rmSync(root, { recursive: true, force: true }));

test("question uploads require completed references bound to the exact pending question, chat and owner", async t => {
  const [auth, store, questions, uploads, scoped, { MAX_ATTACHMENTS }] = await Promise.all([
    import("../server/auth/auth"), import("../server/db/db-store"), import("../server/db/db-questions"),
    import("../server/workspaces/file-upload-store"), import("../server/agents/question-uploads"), import("../shared/attachments/upload-limits"),
  ]);
  const owner = auth.createUser("question-owner", "fixture-password").id;
  const peer = auth.createUser("question-peer", "fixture-password").id;
  const chat = store.createChat("Question", undefined, owner).id;
  const otherChat = store.createChat("Another question", undefined, owner).id;
  function pending(chatId: string, opts: Parameters<typeof questions.createPendingQuestion>[3] = { ordinaryUploads: true }) {
    const p = questions.createPendingQuestion([{ question: "Add supporting material" }], chatId, owner, opts);
    p.stop();
    return { chatId, questionId: p.questionId };
  }
  const scope = pending(chat), wrongQuestion = pending(chat), wrongChat = pending(otherChat);
  const control = pending(chat, {});
  const protectedScope = pending(chat, { ordinaryUploads: true, secureBrowserInput: {
    requestId: "protected-fixture", origin: "https://example.test", expiresAt: "2099-01-01T00:00:00Z",
  } });
  const file = { name: "evidence.txt", mimeType: "text/plain", size: 4 };
  const scopedFile = scoped.createQuestionUpload(owner, scope, file);
  const generic = uploads.createUpload(owner, file);
  const elsewhere = scoped.createQuestionUpload(owner, wrongChat, file);

  await t.test("protected, control, wrong-owner and wrong-chat issuance are denied", () => {
    for (const target of [protectedScope, control, { ...scope, chatId: otherChat }]) {
      assert.throws(() => scoped.createQuestionUpload(owner, target, file), /not available/);
    }
    assert.throws(() => scoped.createQuestionUpload(peer, scope, file), /not available/);
    assert.throws(() => scoped.resolveQuestionUploads("", scope, []), /not available/);
  });

  await t.test("incomplete and malformed references do not resolve", () => {
    assert.throws(() => scoped.resolveQuestionUploads(owner, scope, [scopedFile.id]), /not complete/);
    for (const refs of ["/tmp/evidence", ["/tmp/evidence"], [{ path: "/tmp/evidence" }], [scopedFile.id, scopedFile.id],
      Array(MAX_ATTACHMENTS + 1).fill(scopedFile.id), Array(1), ["------------------------------------"]]) {
      assert.throws(() => scoped.resolveQuestionUploads(owner, scope, refs), /Invalid question upload references/);
    }
  });

  for (const upload of [scopedFile, generic, elsewhere]) {
    await uploads.appendUpload(owner, upload.id, 0, new Response("test").body);
    uploads.completeUpload(owner, upload.id);
  }

  await t.test("completed uploads cannot cross scopes or enter the ordinary chat upload path", () => {
    assert.deepEqual(scoped.resolveQuestionUploads(owner, scope, [scopedFile.id]), [
      { ...file, id: scopedFile.id, kind: "file", storedName: scopedFile.id + "-evidence.txt" },
    ]);
    assert.throws(() => scoped.resolveQuestionUploads(owner, scope, [generic.id]), /Upload not found/);
    assert.throws(() => scoped.resolveQuestionUploads(owner, scope, [elsewhere.id]), /Upload not found/);
    assert.throws(() => scoped.resolveQuestionUploads(owner, wrongQuestion, [scopedFile.id]), /Upload not found/);
    assert.throws(() => scoped.resolveQuestionUploads(peer, scope, [scopedFile.id]), /not available/);
    assert.throws(() => uploads.materializeUploads(chat, [scopedFile.id], owner), /Upload not found/);
    assert.throws(() => uploads.uploadedFileResponse(owner, scopedFile.id), /Upload not found/);
    assert.equal(uploads.getCompletedUpload(owner, generic.id).id, generic.id);
  });

  await t.test("account size limit applies and cancelled questions stop resolving", () => {
    store.saveGlobalModelSettings({ attachmentMaxBytes: 3 }, owner);
    assert.throws(() => scoped.createQuestionUpload(owner, scope, file), /attachment limit/);
    assert.throws(() => scoped.resolveQuestionUploads(owner, scope, [scopedFile.id]), /attachment limit/);
    assert.ok(questions.cancelQuestion(scope.questionId, owner));
    assert.throws(() => scoped.resolveQuestionUploads(owner, scope, [scopedFile.id]), /not available/);
    assert.throws(() => scoped.createQuestionUpload(owner, scope, file), /not available/);
  });
});

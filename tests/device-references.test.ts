import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

test("device references search, submit and rehydrate only the actor's current devices without passing access", async (t) => {
  const root = mkdtempSync(path.join(os.tmpdir(), "metis-device-refs-"));
  Object.assign(process.env, {
    AI_CHAT_ROOT: root, CHAT_DATA_DIR: root, CHAT_DB_PATH: path.join(root, "chat.sqlite"), AGENT_CWD: root,
    AI_CHAT_SERVER_SOURCE_DIR: fileURLToPath(new URL("../", import.meta.url)),
    CHAT_PASSWORD: "", METIS_AI_BOOTSTRAP_PASSWORD: "", CHAT_LEGACY_HEADER_AUTH: "false",
  });
  const [auth, chats, sqlite, api, context, prompt, { submitChat }, jobs] = await Promise.all([
    import("../server/auth/auth"), import("../server/db/db-store"), import("../server/db/sqlite"),
    import("../app/api/references/route"), import("../server/agents/context"), import("../server/agents/context-scope"),
    import("../server/chats/chat-submit"), import("../server/db/db-jobs"),
  ]);
  const db = sqlite.getDatabase();
  t.after(() => { db.close(); rmSync(root, { recursive: true, force: true }); });
  const owner = auth.createUser("device-owner", "synthetic-password").id;
  const other = auth.createUser("device-other", "synthetic-password").id;
  const token = auth.createUserSession(owner).token;
  const chat = chats.createChat("Device reference fixture", undefined, owner);
  const ownPrivate = chats.createChat("Incognito fixture", undefined, owner, undefined, { incognito: true });
  const foreignDevice = "device-foreign", ownDevice = "device-own";
  const now = new Date().toISOString();
  const insert = db.prepare("INSERT INTO remote_clients(id,owner_id,name,status,os,hostname,address,policy,created_at,updated_at,revoked_at) VALUES (?,?,?,?,'linux',?,'do-not-expose-address',?,?,?,?)");
  const policy = JSON.stringify({ mode: "restricted", allowlist: ["do-not-expose-policy"], permissions: [] });
  insert.run(ownDevice, owner, "Studio Laptop", "offline", "studio-host-fixture", policy, now, now, null);
  insert.run(foreignDevice, other, "Other Laptop", "offline", "other-host-fixture", policy, now, now, null);
  insert.run("device-revoked", owner, "Revoked Laptop", "revoked", "revoked-host-fixture", policy, now, now, now);
  const query = (q: string, chatId = chat.id, session = token, kinds = "kind=device") =>
    api.GET(new Request("http://fixture/api/references?" + kinds + "&" + new URLSearchParams({ q, chatId }),
      { headers: session ? { cookie: auth.CHAT_COOKIE + "=" + session } : {} }));
  assert.equal((await query("laptop", chat.id, "")).status, 401);
  const response = await query("laptop");
  assert.equal(response.status, 200);
  assert.match(response.headers.get("cache-control") || "", /no-store/);
  const item = { kind: "device", id: ownDevice, label: "Studio Laptop", detail: "Linux · Offline", source: "explicit" };
  const expected = { ...item, kind: "device" as const, source: "explicit" as const };
  assert.deepEqual((await response.json()).results, [expected]);
  assert.deepEqual((await (await query("studio-host-fixture")).json()).results, [expected]);
  assert.deepEqual((await (await query("laptop", ownPrivate.id)).json()).results, []);
  assert.deepEqual((await (await query("laptop", chat.id, token, "kinds=plan")).json()).results, []);

  const injected = { ...expected, label: "Spoofed name", detail: "Injected access", path: "untrusted target", content: "foreign clipboard" };
  assert.deepEqual(context.resolveReferences(owner, chat.id, [injected, { ...injected, id: foreignDevice }]), [expected]);
  assert.deepEqual(context.resolveReferences(owner, ownPrivate.id, [injected]), []);
  assert.deepEqual(prompt.resolveScopeReferences(other, chat.id, [injected]), []);
  assert.deepEqual(prompt.resolveScopeReferences(owner, ownPrivate.id, [injected], true), []);
  db.prepare("UPDATE remote_clients SET name='Renamed Laptop' WHERE id=?").run(ownDevice);
  assert.deepEqual(prompt.resolveScopeReferences(owner, chat.id, [injected]),
    [{ ...expected, label: "Renamed Laptop", detail: "Linux · Offline; target client:device-own (subject to normal device permissions)" }]);
  assert.equal(db.prepare("SELECT policy FROM remote_clients WHERE id=?").get(ownDevice)?.policy, policy);

  const submit = (chatId: string, messageId: string, references: unknown[]) =>
    submitChat(new Request("http://fixture/api/chat", {
      method: "POST",
      headers: { cookie: auth.CHAT_COOKIE + "=" + token, "Content-Type": "application/json" },
      body: JSON.stringify({ chatId, messageId, message: "Use the selected reference", references }),
    }));
  const submissionChat = chats.createChat("Submit fixture", undefined, owner);
  for (const id of [foreignDevice, "device-revoked", "device-missing"]) {
    const response = await submit(submissionChat.id, id, [injected, { ...injected, id }]);
    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(), {
      error: "A selected device is no longer available. Remove it or select it again.",
    });
    assert.equal(jobs.getJobForMessageId(submissionChat.id, id), null);
  }
  assert.equal(chats.getChat(submissionChat.id, owner)?.messages.length, 0);
  const privateResponse = await submit(ownPrivate.id, "private-submit", [injected]);
  assert.equal(privateResponse.status, 202);
  assert.equal(jobs.getJob((await privateResponse.json()).jobId)?.references, undefined);

  const accepted = await submit(submissionChat.id, "device-submit", [injected]);
  assert.equal(accepted.status, 202);
  const { jobId } = await accepted.json();
  assert.deepEqual(jobs.getJob(jobId)?.references, [{ ...expected, label: "Renamed Laptop" }]);

  const queuedChat = chats.createChat("Queued fixture", undefined, owner);
  const otherReference = { kind: "file" as const, id: "fixture-file", label: "Keep me" };
  chats.updateChat(queuedChat.id, { queuedMessages: [{
    id: "device-queued", text: "Queued with a device", references: [injected, otherReference],
  }] }, owner);
  const queued = jobs.drainNextQueuedMessage(queuedChat.id, owner);
  assert.ok(queued?.references);
  const currentDevice = {
    ...expected, label: "Renamed Laptop",
    detail: "Linux · Offline; target client:device-own (subject to normal device permissions)",
  };
  assert.deepEqual(context.refreshRunDeviceReferences(queued.references, owner, false), [currentDevice, otherReference]);
  assert.deepEqual(context.refreshRunDeviceReferences(queued.references, other, false), [otherReference]);
  assert.deepEqual(context.refreshRunDeviceReferences(queued.references, owner, true), [otherReference]);

  chats.appendMessage(chat.id, { role: "user", content: "@devices Studio Laptop", references: [expected] }, owner);
  const sharedId = chats.updateChatShare(chat.id, { active: true }, owner)?.share?.id;
  assert.ok(sharedId);
  const link = chats.getChatByShareId(sharedId);
  assert.equal(link.status, "ok");
  if (link.status !== "ok") throw new Error("Missing shared fixture");
  assert.deepEqual(link.chat.messages.at(-1)?.references, []);
  assert.equal(link.chat.messages.at(-1)?.content, "@devices Studio Laptop");

  db.prepare("UPDATE remote_clients SET status='revoked', revoked_at=? WHERE id=?").run(now, ownDevice);
  insert.run("device-repaired", owner, "Renamed Laptop", "offline", "studio-host-fixture", policy, now, now, null);
  assert.deepEqual(prompt.resolveScopeReferences(owner, chat.id, [injected]), []);
  assert.deepEqual(context.refreshRunDeviceReferences(queued.references, owner, false), [otherReference]);
  const retry = await submit(submissionChat.id, "device-submit", [injected]);
  assert.equal(retry.status, 202);
  assert.equal((await retry.json()).jobId, jobId);
  jobs.updateJob(jobId, { status: "completed" });
  const finishedRetry = await submit(submissionChat.id, "device-submit", [injected]);
  assert.equal(finishedRetry.status, 202);
  assert.equal((await finishedRetry.json()).jobId, jobId);
});

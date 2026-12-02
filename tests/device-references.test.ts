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
  const [auth, chats, sqlite, api, context, prompt] = await Promise.all([
    import("../server/auth/auth"), import("../server/db/db-store"), import("../server/db/sqlite"),
    import("../app/api/references/route"), import("../server/agents/context"), import("../server/agents/context-scope"),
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

  chats.appendMessage(chat.id, { role: "user", content: "@devices Studio Laptop", references: [expected] }, owner);
  const sharedId = chats.updateChatShare(chat.id, { active: true }, owner)?.share?.id;
  assert.ok(sharedId);
  const link = chats.getChatByShareId(sharedId);
  assert.equal(link.status, "ok");
  if (link.status !== "ok") throw new Error("Missing shared fixture");
  assert.deepEqual(link.chat.messages.at(-1)?.references, []);
  assert.equal(link.chat.messages.at(-1)?.content, "@devices Studio Laptop");

  db.prepare("UPDATE remote_clients SET status='revoked', revoked_at=? WHERE id=?").run(now, ownDevice);
  assert.deepEqual(prompt.resolveScopeReferences(owner, chat.id, [injected]), []);
});

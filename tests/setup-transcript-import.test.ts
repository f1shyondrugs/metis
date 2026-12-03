import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";

const root = mkdtempSync(path.join(os.tmpdir(), "metis-setup-transcript-"));
Object.assign(process.env, {
  CHAT_DATA_DIR: root, CHAT_DB_PATH: path.join(root, "chat.sqlite"), AI_CHAT_ROOT: root, AGENT_CWD: root,
  CHAT_PASSWORD: "", CHAT_LEGACY_HEADER_AUTH: "false", METIS_AI_BOOTSTRAP_PASSWORD: "",
  AI_CHAT_SETUP_TOKEN: "synthetic-operator-only-setup-token-example", AI_CHAT_ALLOW_ROOT_AGENTS: "true",
});
after(async () => { (await import("../server/db/sqlite")).getDatabase().close(); rmSync(root, { recursive: true, force: true }); });

test("first founder issues a rotating expiring code; only one private atomic upload may redeem it", async () => {
  const auth = await import("../server/auth/auth");
  const setup = await import("../server/auth/setup");
  const tokens = await import("../server/chats/setup-transcript-import");
  const { getChat } = await import("../server/db/db-store");
  const { getDatabase } = await import("../server/db/sqlite");
  const { POST: setupPost, GET: getSetup } = await import("../app/api/setup/route");
  const { POST: issue } = await import("../app/api/setup/chat-import-code/route");
  const { POST: upload } = await import("../app/api/setup/chat-import/route");
  const origin = "https://fixture.example";
  const request = (suffix: string, method: string, headers: Record<string, string>, body?: unknown, base = origin) =>
    new Request(base + "/api/setup" + suffix, { method, headers: { "content-type": "application/json", ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
  const register = await setupPost(request("", "POST", { origin }, {
    action: "bootstrap", username: "setup-founder", password: "synthetic-admin-password",
    setupToken: "synthetic-operator-only-setup-token-example", osUsername: os.userInfo().username,
  }));
  assert.equal(register.status, 201);
  const founder = (await register.json()).user as { id: string };
  const cookie = (id: string) => auth.CHAT_COOKIE + "=" + auth.createUserSession(id).token;
  const adminCookie = cookie(founder.id);
  const db = getDatabase();
  const other = auth.createUser("other-setup-admin", "synthetic-other-password");
  db.prepare("UPDATE users SET is_admin=1 WHERE id=?").run(other.id);
  const canImport = async (value: string) => (await (await getSetup(request("", "GET", { cookie: value }))).json()).canImportTranscripts;
  assert.equal(await canImport(adminCookie), true);
  assert.equal(await canImport(cookie(other.id)), false);

  const getCode = (value: string, host = origin, base = origin) => issue(request("/chat-import-code", "POST", { cookie: value, origin: host }, undefined, base));
  assert.equal((await getCode("")).status, 403);
  assert.equal((await getCode(cookie(other.id))).status, 403);
  assert.equal((await getCode(adminCookie, "https://other.example")).status, 403);
  assert.equal((await getCode(adminCookie, "http://fixture.example", "http://fixture.example")).status, 403);
  const one = await (await getCode(adminCookie)).json();
  assert.match(one.code, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(tokens.eligibleSetupTranscriptOwner(one.code, one.expiresAt), null);
  const twoResponse = await getCode(adminCookie);
  assert.match(twoResponse.headers.get("cache-control")!, /no-store/);
  const two = await twoResponse.json();
  const persisted = db.prepare("SELECT value FROM meta WHERE key=?").get(setup.SETUP_IMPORT_CODE_KEY)?.value;
  assert.equal(typeof persisted, "string");
  assert.doesNotMatch(String(persisted), new RegExp(two.code));

  const transcript = { format: "metis-chat-text-v1", title: "Synthetic history", messages: [{ role: "user", text: "One <tag>" }] };
  const submit = (code: string, body: unknown = { chats: [transcript] }, base = origin) =>
    upload(request("/chat-import", "POST", { authorization: "Bearer " + code }, body, base));
  assert.equal((await submit(one.code)).status, 403);
  assert.equal((await submit(two.code, { chats: [transcript] }, "http://fixture.example")).status, 403);
  assert.equal((await submit(two.code, { chats: [transcript, { ...transcript, ownerId: other.id }] })).status, 400);
  assert.equal(db.prepare("SELECT count(*) n FROM chats").get()?.n, 0);
  const [a, b] = await Promise.all([submit(two.code, { chats: [transcript, { ...transcript, title: "Second" }] }), submit(two.code)]);
  assert.deepEqual([a.status, b.status].sort(), [201, 403]);
  const { chatIds } = await (a.status === 201 ? a : b).json();
  assert.ok(chatIds.length >= 1);
  assert.equal(db.prepare("SELECT count(*) n FROM chats").get()?.n, chatIds.length);
  for (const id of chatIds) {
    const saved = getChat(id, founder.id)!;
    assert.equal(saved.ownerId, founder.id);
    assert.equal(saved.runStatus, "idle");
    assert.equal(saved.share, undefined);
    assert.match(saved.messages[0].content, /%3Ctag%3E/);
    assert.equal(getChat(id, other.id), null);
  }
  assert.equal(db.prepare("SELECT count(*) n FROM jobs").get()?.n, 0);
  assert.equal((await submit(two.code)).status, 403);
  const openCode = (await (await getCode(adminCookie)).json()).code;
  assert.equal((await setupPost(request("", "POST", { cookie: adminCookie, origin }, { action: "complete" }))).status, 200);
  assert.equal(await canImport(adminCookie), false);
  assert.equal((await getCode(adminCookie)).status, 403);
  assert.equal((await submit(openCode)).status, 403);
  assert.equal(db.prepare("SELECT value FROM meta WHERE key=?").get(setup.SETUP_IMPORT_CODE_KEY), undefined);
});

import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const root = mkdtempSync(path.join(os.tmpdir(), "metis-submit-failure-"));
const stubSource = path.join(root, "source");
mkdirSync(path.join(stubSource, "server/chats"), { recursive: true });
// Stub submission worker: the message text selects the failure.
writeFileSync(path.join(stubSource, "server/chats/chat-page-worker.mjs"), `
import { parentPort } from "node:worker_threads";
parentPort.on("message", ({ id, request }) => {
  const { message } = JSON.parse(request.body);
  const reply = () => parentPort.postMessage({ id, value: { status: 202, statusText: "Accepted", headers: [], body: "{}" } });
  if (message.startsWith("hold")) return void setTimeout(reply, 500);
  if (message.startsWith("ok")) return reply();
  if (message.startsWith("crash")) throw Object.assign(new Error("synthetic crash"), { code: "ERR_SYNTHETIC_CRASH" });
  parentPort.postMessage({ id, errorName: "TypeError", error: "rejected '" + message + "' with Authorization: Bearer abcdefghijklmnop1234567890" });
});
`);
Object.assign(process.env, {
  CHAT_DATA_DIR: root, CHAT_DB_PATH: path.join(root, "chat.sqlite"),
  AI_CHAT_ROOT: root, AGENT_CWD: root, AI_CHAT_INSTALL_DIR: root,
  AI_CHAT_SERVER_SOURCE_DIR: stubSource,
});
delete process.env.AI_CHAT_JOB_ID;
delete process.env.AI_CHAT_WORKER_ID;
delete process.env.AI_CHAT_JOB_LEASE_TOKEN;

test("submission failures report their real cause; busy is only the full queue", { timeout: 30000 }, async (t) => {
  const [{ getDatabase }, { POST }] = await Promise.all([import("../server/db/sqlite"), import("../app/api/chat/route")]);
  const db = getDatabase();
  const owner = randomUUID(), token = randomUUID(), chatId = randomUUID();
  db.prepare("INSERT INTO users(id,username,password_hash,created_at) VALUES(?,?,?,?)").run(owner, owner, "unused", new Date().toISOString());
  db.prepare("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)")
    .run(createHash("sha256").update(token).digest("hex"), owner, "2099-01-01T00:00:00.000Z");
  const consoleLines: string[] = [];
  for (const level of ["warn", "error"] as const) t.mock.method(console, level, (...args: unknown[]) => { consoleLines.push(args.join(" ")); });
  t.after(() => { db.close(); rmSync(root, { recursive: true, force: true }); });

  const submit = (message: string) => POST(new Request("http://fixture/api/chat", {
    method: "POST", headers: { cookie: "ai_chat_auth=" + token }, body: JSON.stringify({ chatId, message }),
  }));
  const rows = () => db.prepare("SELECT * FROM error_logs WHERE message LIKE 'Could not send message%' ORDER BY id").all() as Record<string, unknown>[];
  const private_ = "private-prompt-text-7731";

  for (const [message, code] of [[`fail ${private_}`, "CHAT_SUBMIT_FAILED"], [`crash ${private_}`, "ERR_SYNTHETIC_CRASH"]]) {
    const response = await submit(message);
    assert.equal(response.status, 500);
    assert.equal(response.headers.get("retry-after"), null);
    const body = await response.json() as { error: string; code: string; correlationId: string };
    assert.equal(body.code, code);
    assert.equal(body.error, `Could not send message (${code}, reference ${body.correlationId})`);
    const row = rows().at(-1)!;
    assert.equal(row.level, "error");
    assert.equal(row.user_id, owner, "visible in the account log view");
    assert.equal(row.chat_id, chatId);
    assert.ok(String(row.context_json ?? row.context).includes(body.correlationId));
  }

  const held = Array.from({ length: 16 }, (_, i) => submit(`hold ${i}`));
  // Every held request must reach the queue before the overflow request.
  await new Promise((resolve) => setTimeout(resolve, 100));
  const overflow = await submit(`ok ${private_}`);
  assert.equal(overflow.status, 503);
  assert.equal(overflow.headers.get("retry-after"), "1");
  const busy = await overflow.json() as { error: string; code: string };
  assert.equal(busy.error, "Message submission is busy. Retry shortly.");
  assert.equal(busy.code, "CHAT_SUBMIT_QUEUE_FULL");
  assert.ok((await Promise.all(held)).every((response) => response.status === 202));
  const last = rows().at(-1)!;
  assert.equal(last.level, "warn", "the deferred busy entry is written once the worker answers");
  assert.match(String(last.message), /CHAT_SUBMIT_QUEUE_FULL/);

  const logged = JSON.stringify(rows()) + consoleLines.join("\n");
  assert.match(logged, /chat\.submit\.failed/);
  assert.doesNotMatch(logged, /private-prompt-text-7731/);
  assert.doesNotMatch(logged, /abcdefghijklmnop1234567890/);
});

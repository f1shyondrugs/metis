import assert from "node:assert/strict";
import test, { after } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const root = mkdtempSync(path.join(tmpdir(), "metis-title-note-"));
Object.assign(process.env, { AI_CHAT_ROOT: root, CHAT_DATA_DIR: root, CHAT_DB_PATH: path.join(root, "chat.sqlite"), AGENT_CWD: root });
after(async () => { (await import("../server/db/sqlite")).getDatabase().close(); rmSync(root, { recursive: true, force: true }); });

const turns = (count: number) => Array.from({ length: count }, (_, i) => ({ id: `m${i}`, role: "user", content: `turn ${i}` }));

test("the provider's turn prompt carries the title note after the user's message, and only when it is due", async () => {
  const { providerCurrentTurnPrompt } = await import("../server/providers/adapters/provider-support");
  const context = (chat: Record<string, unknown>) => ({ job: { message: "Fix the cache", chatId: "c1" }, chat: { id: "c1", messages: turns(1), ...chat } }) as never;

  const fresh = providerCurrentTurnPrompt(context({ title: "Fork: Something", titleSource: "default" }));
  assert.ok(fresh.startsWith("Fix the cache\n\n[Metis chat note, not from the user]"), fresh);
  assert.match(fresh, /"Fork: Something"/);

  const named = { title: "Cache sharing", titleSource: "agent" };
  assert.equal(providerCurrentTurnPrompt(context({ ...named, messages: turns(5) })), "Fix the cache");
  assert.match(providerCurrentTurnPrompt(context({ ...named, messages: turns(6) })), /Current chat title: "Cache sharing"/);
  assert.equal(providerCurrentTurnPrompt(context({ title: "Mine", titleSource: "user" })), "Fix the cache");
  assert.equal(providerCurrentTurnPrompt({ ...(context({ title: "Hi", titleSource: "default" }) as object), job: { message: "Fix the cache", incognito: true } } as never), "Fix the cache");
});

test("a delegated sub-chat is recognised from its stored edge and is not nagged", async () => {
  const [auth, store, sqlite, edges, support] = await Promise.all([
    import("../server/auth/auth"), import("../server/db/db-store"), import("../server/db/sqlite"),
    import("../server/db/subchat-edges"), import("../server/providers/adapters/provider-support"),
  ]);
  const owner = auth.createUser("title-note-owner", "synthetic-password-1").id;
  const parent = store.createChat("Parent", undefined, owner);
  const child = store.createChat("Usage-Test A", undefined, owner);
  edges.ensureSubchatEdges(sqlite.getDatabase());
  sqlite.getDatabase().prepare("INSERT INTO metis_subchat_edges(child_id,parent_id,creator_id) VALUES(?,?,?)").run(child.id, parent.id, owner);
  const turn = (id: string) => support.providerCurrentTurnPrompt({ job: { message: "Task", chatId: id }, chat: { id, title: "T", titleSource: "default", messages: turns(1) } } as never);
  assert.equal(turn(child.id), "Task");
  assert.match(turn(parent.id), /\[Metis chat note/);
});

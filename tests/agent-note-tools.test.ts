import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const root = mkdtempSync(path.join(tmpdir(), "metis-agent-notes-"));
Object.assign(process.env, {
  AI_CHAT_ROOT: root, CHAT_DATA_DIR: root, CHAT_DB_PATH: path.join(root, "chat.sqlite"), AGENT_CWD: root,
  MCP_BEARER_TOKEN: "synthetic-notes-token", AI_CHAT_TEST_BYPASS_LEASE: "1", NODE_ENV: "test",
});

const imports = Promise.all([
  import("../server/auth/auth"),
  import("../server/db/db-store"),
  import("../server/agents/shared-context"),
  import("../server/projects/projects"),
  import("../server/projects/project-sharing"),
  import("../app/api/internal/mcp-notes/route"),
  import("../server/db/sqlite"),
]);
let m: Awaited<typeof imports>;
let owner: string, stranger: string, member: string, sharedProject: string;
let chatA: string, chatB: string, sharedChat: string, strangerChat: string;

before(async () => {
  m = await imports;
  const [auth, store, notes, projects, sharing] = m;
  owner = auth.createUser("notes-owner", "synthetic-password-1").id;
  stranger = auth.createUser("notes-stranger", "synthetic-password-1").id;
  member = auth.createUser("notes-member", "synthetic-password-1").id;
  sharedProject = projects.createProject({ ownerId: owner, name: "Shared notes project" }).id;
  const invitation = sharing.inviteProjectMember(sharedProject, owner, "notes-member");
  sharing.respondProjectInvitation(invitation.id, member, "accept");
  chatA = store.createChat("Chat A", undefined, owner).id;
  chatB = store.createChat("Chat B", undefined, owner).id;
  sharedChat = store.createChat("Shared chat", undefined, owner, undefined, { projectId: sharedProject }).id;
  strangerChat = store.createChat("Stranger chat", undefined, stranger).id;
  // Created by an agent in chat A: chat scope, yet shown in Notebooks as a No Project page.
  notes.createNote({ ownerId: owner, chatId: chatA, scope: "chat", author: "agent", title: "Marktplätze und Keyshops",
    content: "23 Shops.\n\n## Keys\n\n- Kinguin https://www.kinguin.net/\n- GAMIVO\n\n```metis-block\n{\"type\":\"paragraph\",\"noise\":\"Kinguin\"}\n```" });
  notes.createNote({ ownerId: owner, chatId: chatA, scope: "chat", author: "agent", title: "Working memory", kind: "learned_fact" as never, content: "Kinguin secret task fact" });
  notes.createNote({ ownerId: stranger, chatId: strangerChat, scope: "chat", author: "agent", title: "Stranger page", content: "Kinguin of someone else" });
  notes.createNote({ ownerId: owner, chatId: chatA, scope: "chat", author: "agent", projectId: sharedProject, title: "Project page", content: "Kinguin project roadmap" });
});
after(() => { m?.[6].getDatabase().close(); rmSync(root, { recursive: true, force: true }); });

function call(chatId: string, userId: string, body: Record<string, unknown>) {
  return m[5].POST(new Request("http://localhost/api/internal/mcp-notes", {
    method: "POST",
    headers: {
      Authorization: "Bearer synthetic-notes-token", "Content-Type": "application/json",
      "x-ai-chat-id": chatId, "x-ai-chat-user-id": userId, "x-ai-chat-job-id": "job-1",
    },
    body: JSON.stringify(body),
  }));
}
const json = async (response: Response) => { assert.equal(response.status, 200); return response.json() as Promise<any>; };

test("search finds a page another chat created, but not working memory or another account's pages", async () => {
  const found = await json(await call(chatB, owner, { action: "search", query: "Kinguin" }));
  const titles = found.notes.map((note: { title: string }) => note.title).sort();
  assert.deepEqual(titles, ["Marktplätze und Keyshops", "Project page"]);
  assert.equal(titles.includes("Working memory"), false, "chat working memory stays with its chat");
  assert.equal(titles.includes("Stranger page"), false);
  // An explicit scope keeps the old, narrower meaning.
  assert.equal((await json(await call(chatB, owner, { action: "search", query: "Kinguin", scope: "chat" }))).notes.length, 0);
  // The chat that owns the working memory still sees it.
  const own = await json(await call(chatA, owner, { action: "search", query: "Kinguin", scope: "chat" }));
  assert.ok(own.notes.some((note: { title: string }) => note.title === "Working memory"));
  // Other account: only its own page.
  const other = await json(await call(strangerChat, stranger, { action: "search", query: "Kinguin" }));
  assert.deepEqual(other.notes.map((note: { title: string }) => note.title), ["Stranger page"]);
});

test("in a shared project only that project's pages cross chats", async () => {
  const found = await json(await call(sharedChat, owner, { action: "search", query: "Kinguin" }));
  assert.deepEqual(found.notes.map((note: { title: string }) => note.title), ["Project page"]);
  const asMember = await json(await call(sharedChat, member, { action: "search", query: "Kinguin" }));
  assert.deepEqual(asMember.notes.map((note: { title: string }) => note.title), ["Project page"]);
  // The No Project page is not exposed to a shared project's chat, not even by ID.
  const hidden = found.notes.length && (await json(await call(sharedChat, owner, { action: "list", id: (await json(await call(chatB, owner, { action: "search", query: "Keyshops" }))).notes[0].id })));
  assert.equal(hidden.notes.length, 0);
});

test("search returns short snippets without editor noise and reports what it left out", async () => {
  const [, , notes] = m;
  for (let i = 0; i < 30; i += 1) {
    notes.createNote({ ownerId: owner, chatId: chatA, scope: "chat", author: "agent", title: `Bulk ${i}`, content: `${"filler text ".repeat(1500)}needle-word ${i}` });
  }
  const response = await call(chatB, owner, { action: "search", query: "needle-word", limit: 5 });
  const text = await response.text();
  const body = JSON.parse(text);
  assert.equal(body.returned, 5);
  assert.equal(body.total, 30);
  assert.equal(body.truncated, true);
  assert.ok(text.length < 8_000, `compact answer, got ${text.length} bytes`);
  assert.match(body.notes[0].snippets[0], /needle-word/);
  assert.ok(body.notes[0].contentLength > 15_000);
  assert.equal("content" in body.notes[0], false);

  const keyshops = (await json(await call(chatB, owner, { action: "search", query: "Kinguin" }))).notes.find((note: { title: string }) => note.title === "Marktplätze und Keyshops");
  assert.ok(keyshops.snippets.every((snippet: string) => !snippet.includes("metis-block") && !snippet.includes("noise")));
  assert.match(keyshops.snippets[0], /Kinguin/);
  // A title match ranks before newer pages that only match in the content.
  const ranked = await json(await call(chatB, owner, { action: "search", query: "Bulk 7" }));
  assert.equal(ranked.notes[0].title, "Bulk 7");
  // Out-of-range limits are clamped instead of failing.
  assert.equal((await json(await call(chatB, owner, { action: "search", query: "needle-word", limit: 9999 }))).returned, 30);
});

test("list bounds each page's content, and one page can be read in full by its ID", async () => {
  const listed = await json(await call(chatB, owner, { action: "list", limit: 10 }));
  assert.equal(listed.returned, 10);
  assert.equal(listed.total, 32);
  assert.ok(listed.truncated);
  const bulk = (await json(await call(chatB, owner, { action: "list", limit: 200 }))).notes.find((note: { title: string }) => note.title.startsWith("Bulk"));
  assert.equal(bulk.contentTruncated, true);
  assert.equal(bulk.content.length, 500);
  assert.ok(bulk.contentLength > 15_000);
  const full = await json(await call(chatB, owner, { action: "list", id: bulk.id }));
  assert.equal(full.notes.length, 1);
  assert.equal(full.notes[0].content.length, bulk.contentLength);
  assert.equal(full.notes[0].contentTruncated, undefined);
  // Another account cannot read it by ID.
  assert.equal((await json(await call(strangerChat, stranger, { action: "list", id: bulk.id }))).notes.length, 0);
});

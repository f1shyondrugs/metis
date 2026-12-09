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

test("a hit is the title plus a few numbered matching lines, never the page", async () => {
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
  assert.ok(text.length < 3_000, `compact answer, got ${text.length} bytes`);
  assert.match(body.notes[0].matches[0], /^1: .*needle-word/);
  assert.ok(body.notes[0].matches[0].length <= 150, "a long line is clipped around the match");
  assert.equal("content" in body.notes[0], false);
  assert.equal("scope" in body.notes[0], false);
  assert.match(body.notes[0].noteLink, /^note:\/\//);

  // Real line numbers; the editor's block copy is neither shown nor counted.
  const keyshops = (await json(await call(chatB, owner, { action: "search", query: "Kinguin" }))).notes.find((note: { title: string }) => note.title === "Marktplätze und Keyshops");
  assert.deepEqual(keyshops.matches, ["5: - Kinguin https://www.kinguin.net/"]);
  assert.equal(keyshops.matchCount, 1);
  assert.equal(keyshops.lines, 10);
  assert.deepEqual(keyshops.matchedIn, ["content"]);

  // Every word must appear; title-only search lists pages by name without lines.
  assert.equal((await json(await call(chatB, owner, { action: "search", query: "Kinguin GAMIVO" }))).notes.some((note: { id: string }) => note.id === keyshops.id), true);
  assert.equal((await json(await call(chatB, owner, { action: "search", query: "Kinguin zzzz" }))).notes.length, 0);
  const byTitle = await json(await call(chatB, owner, { action: "search", query: "keyshops", in: "title" }));
  assert.deepEqual(byTitle.notes.map((note: { title: string }) => note.title), ["Marktplätze und Keyshops"]);
  assert.deepEqual(byTitle.notes[0].matches, []);
  assert.equal((await json(await call(chatB, owner, { action: "search", query: "Kinguin", in: "title" }))).notes.length, 0);
  assert.equal((await json(await call(chatB, owner, { action: "search", query: "Keyshops", in: "content" }))).notes.length, 0);

  // A title match ranks before newer pages that only match in the content.
  notes.createNote({ ownerId: owner, chatId: chatA, scope: "chat", author: "agent", title: "Zebra guide", content: "stripes" });
  notes.createNote({ ownerId: owner, chatId: chatA, scope: "chat", author: "agent", title: "Savanna notes", content: "a zebra crossing" });
  const ranked = await json(await call(chatB, owner, { action: "search", query: "zebra" }));
  assert.deepEqual(ranked.notes.map((note: { title: string }) => note.title), ["Zebra guide", "Savanna notes"]);
  // Out-of-range limits are clamped instead of failing.
  assert.equal((await json(await call(chatB, owner, { action: "search", query: "needle-word", limit: 9999 }))).returned, 30);
});

test("list shows page metadata and a preview, and a page is read by line range", async () => {
  const [, , notes] = m;
  const long = notes.createNote({ ownerId: owner, chatId: chatA, scope: "chat", author: "agent", title: "Long page",
    content: Array.from({ length: 500 }, (_, i) => `line ${i + 1}`).join("\n") });
  const listed = await json(await call(chatB, owner, { action: "list", limit: 10 }));
  assert.equal(listed.returned, 10);
  assert.ok(listed.total > 10);
  assert.equal(listed.truncated, true);
  assert.ok(listed.notes.every((note: Record<string, unknown>) => !("content" in note) && typeof note.preview === "string" && typeof note.lines === "number"));
  assert.ok(JSON.stringify(listed).length < 6_000);

  const slice = (await json(await call(chatB, owner, { action: "list", id: long.id, fromLine: 100, lineCount: 5 }))).notes[0];
  assert.equal(slice.content, "line 100\nline 101\nline 102\nline 103\nline 104");
  assert.deepEqual([slice.fromLine, slice.toLine, slice.truncated, slice.nextFromLine, slice.lines], [100, 104, true, 105, 500]);
  const first = (await json(await call(chatB, owner, { action: "list", id: long.id }))).notes[0];
  assert.deepEqual([first.fromLine, first.toLine, first.nextFromLine], [1, 300, 301]);
  const last = (await json(await call(chatB, owner, { action: "list", id: long.id, fromLine: 301, lineCount: 1000 }))).notes[0];
  assert.deepEqual([last.toLine, last.truncated, last.nextFromLine], [500, false, undefined]);
  // Search and read agree on line numbers.
  const hit = (await json(await call(chatB, owner, { action: "search", query: "line 321" }))).notes[0];
  assert.deepEqual(hit.matches, ["321: line 321"]);
  const around = (await json(await call(chatB, owner, { action: "list", id: long.id, fromLine: 321, lineCount: 1 }))).notes[0];
  assert.equal(around.content, "line 321");
  // Another account cannot read it by ID.
  assert.equal((await json(await call(strangerChat, stranger, { action: "list", id: long.id }))).notes.length, 0);
});

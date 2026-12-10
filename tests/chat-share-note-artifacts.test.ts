import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createHash } from "node:crypto";
import type { SharedNote } from "../server/db/types";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";

const root = mkdtempSync(path.join(os.tmpdir(), "metis-chat-note-share-"));
Object.assign(process.env, {
  CHAT_DATA_DIR: root, CHAT_DB_PATH: path.join(root, "chat.sqlite"), AI_CHAT_ROOT: root, AGENT_CWD: root,
  CHAT_PASSWORD: "", METIS_AI_BOOTSTRAP_PASSWORD: "", CHAT_LEGACY_HEADER_AUTH: "false",
});
after(() => rmSync(root, { recursive: true, force: true }));
const revisionOf = (note: SharedNote) => createHash("sha256").update(JSON.stringify([note.id, note.version, note.updatedAt, note.title, note.content])).digest("hex");

const loaded = Promise.all([
  import("../server/auth/auth"), import("../server/db/db-store"), import("../server/agents/shared-context"),
  import("../app/api/chats/[id]/share/route"), import("../app/api/share/route"),
]);

async function setup(label: string) {
  const [auth, db, notes, ownerRoute, visitorRoute] = await loaded;
  const owner = auth.createUser(label + "-publisher", "synthetic-password");
  const foreign = auth.createUser(label + "-other", "synthetic-password");
  const cookie = (id: string) => auth.CHAT_COOKIE + "=" + auth.createUserSession(id).token;
  const chat = db.createChat("Private fixture", undefined, owner.id);
  const params = { params: Promise.resolve({ id: chat.id }) };
  const request = (method: string, body?: unknown, actor = owner.id) => new Request("http://fixture/api/chats/" + chat.id + "/share", {
    method, headers: { "Content-Type": "application/json", cookie: cookie(actor) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const patch = (body: unknown, actor = owner.id) => ownerRoute.PATCH(request("PATCH", body, actor), params);
  const settings = async () => (await (await ownerRoute.GET(request("GET"), params)).json()).share;
  const get = (id: string) => visitorRoute.GET(new Request("http://fixture/api/share?id=" + encodeURIComponent(id)));
  const unlock = (id: string, password: string) => visitorRoute.POST(new Request("http://fixture/api/share", {
    method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify({id, password}),
  }));
  const create = (title: string, content: string, extras: Partial<Parameters<typeof notes.createNote>[0]> = {}) =>
    notes.createNote({ title, content, scope: "global", ownerId: owner.id, ...extras });
  const pin = (...ids: string[]) => db.updateChat(chat.id, { sessionState: { pinnedNoteIds: ids } }, owner.id);
  const publish = async (shareId: string, id: string, on: boolean, actor = owner.id) => {
    const selections = on && (await settings())?.noteArtifacts;
    const expectedRevision = on ? selections?.find((item: { id: string }) => item.id === id)?.revision || "0".repeat(64) : undefined;
    return patch({noteArtifact: {shareId, id, publish: on, expectedRevision}}, actor);
  };
  const draft = (actor = owner.id) => ownerRoute.GET(request("GET", undefined, actor), params);
  return { owner, foreign, db, notes, chat, create, pin, patch, get, unlock, publish, settings, draft };
}

test("a new share preselects only eligible pins and commits the reviewed choices atomically", async () => {
  const { owner, foreign, db, chat, notes, create, pin, patch, get, draft } = await setup("defaults");
  const include = create("Default included note", "Included text");
  const exclude = create("Opt out note", "Excluded text");
  const unpinned = create("Unpinned private note", "Never listed");
  const foreignNote = create("Foreign pin", "Never listed", { ownerId: foreign.id });
  pin(include.id, exclude.id, foreignNote.id);
  const forForeign = await draft(foreign.id);
  assert.equal(forForeign.status, 404);
  const initial = await (await draft()).json();
  assert.equal(initial.share, null);
  assert.equal(db.getChat(chat.id, owner.id)?.share, undefined);
  assert.deepEqual(Object.values(initial.draft.content), [true, true, true, true, true, true]);
  assert.deepEqual(initial.draft.notes.map((n: { title: string }) => n.title), [include.title, exclude.title]);
  assert.doesNotMatch(JSON.stringify(initial), /Included text|Excluded text|Unpinned private note|Foreign pin/);
  const [first, second] = initial.draft.notes.map(({ id, revision }: { id: string; revision: string }) => ({ id, revision }));
  assert.equal((await patch({ active: true, initialNotes: [first, first] })).status, 404);
  assert.equal((await patch({ active: true, initialNotes: [{ id: unpinned.id, revision: first.revision }] })).status, 404);
  notes.updateNote(exclude.id, { ownerId: owner.id, content: "New unreviewed revision" });
  assert.equal((await patch({ active: true, initialNotes: [first, second] })).status, 404, "a stale note aborts the entire publication");
  assert.equal(db.getChat(chat.id, owner.id)?.share, undefined);
  const result = await patch({ active: true, content: { ...initial.draft.content, workspaces: false }, initialNotes: [first] });
  assert.equal(result.status, 200);
  const { share } = await result.json();
  assert.equal(share.content.workspaces, false);
  assert.equal(share.content.attachments, true);
  assert.deepEqual((await (await get(share.id)).json()).noteArtifacts, [{ title: include.title, text: "Included text" }]);
  assert.equal((await patch({ active: true, initialNotes: [] })).status, 404, "a stale draft cannot replace an existing share");
  assert.equal((await (await draft()).json()).draft, undefined);
  assert.equal((await patch({ active: false })).status, 200);
  assert.equal((await patch({ active: true })).status, 200);
  assert.deepEqual((await (await get(share.id)).json()).noteArtifacts, [{ title: include.title, text: "Included text" }]);
});

test("chat note artifacts require an owned eligible pin and exact share, and expose only the selected page", async () => {
  const { foreign, create, pin, patch, get, publish, settings } = await setup("shape");
  const body = "Reviewed text only. [Example](https://example.invalid/example).";
  const first = create("Selected note", body);
  const child = create("Child not shared", "Child body", { parentId: first.id });
  const other = create("Owned unpinned", "Do not publish");
  const foreignNote = create("Foreign note", "Foreign body", { ownerId: foreign.id });
  const archived = create("Archived note", "Archived body", { archived: true });
  const memory = create("Memory", "Memory body", { kind: "learned_fact" });
  const big = create("Too long", "z".repeat(16_001));
  pin(first.id, foreignNote.id, archived.id, memory.id, big.id);
  assert.equal((await publish("placeholder", first.id, true)).status, 404);
  assert.equal(await settings(), null, "publishing a note cannot create a new chat link");
  const share = (await (await patch({ active: true })).json()).share;
  assert.deepEqual(share.noteArtifacts.map(({ revision: _revision, ...note }: { revision: string }) => note),
    [{ id: first.id, title: first.title, state: "not-shared" }]);
  assert.match(share.noteArtifacts[0].revision, /^[0-9a-f]{64}$/);
  assert.equal((await patch({ noteArtifact: { shareId: share.id, id: first.id, publish: true } })).status, 400);
  assert.equal((await (await get(share.id)).json()).noteArtifacts, undefined, "pinning alone is private");
  for (const blocked of [other, foreignNote, archived, memory, big, child])
    assert.equal((await patch({ noteArtifact: { shareId: share.id, id: blocked.id, publish: true, expectedRevision: revisionOf(blocked) } })).status, 404, blocked.title);
  assert.equal((await publish(share.id, first.id, true, foreign.id)).status, 404);
  assert.equal((await publish("another-link", first.id, true)).status, 404);
  assert.equal((await patch({ noteArtifact: { shareId: share.id, id: first.id, publish: true, expectedRevision: share.noteArtifacts[0].revision, text: "injected" } })).status, 400);
  assert.equal((await publish(share.id, first.id, true)).status, 200);
  const result = await get(share.id);
  assert.match(result.headers.get("cache-control")!, /private.*no-store/);
  const guest = await result.json();
  assert.deepEqual(guest.noteArtifacts, [{ title: first.title, text: body }]);
  assert.equal(guest.chat.share.noteArtifacts, undefined, "private IDs/revisions are not in public settings");
  assert.doesNotMatch(JSON.stringify(guest), /Foreign body|Child body|Archived body|Memory body|Do not publish/);
  assert.equal(JSON.stringify(guest).includes(first.id), false);
});

test("notes require the current approved revision and respect password, link, deletion and clone boundaries", async () => {
  const { owner, foreign, create, pin, patch, get, unlock, publish, settings, notes, db } = await setup("lifecycle");
  const note = create("Reviewed note", "Published before edit");
  pin(note.id);
  const { share } = await (await patch({ active: true })).json();
  assert.equal((await publish(share.id, note.id, true)).status, 200);
  const cloned = db.cloneChatByShareId(share.id, undefined, foreign.id);
  assert.equal(cloned.status, "ok");
  assert.doesNotMatch(JSON.stringify(cloned), /Published before edit|noteArtifacts/);

  notes.updateNote(note.id, { ownerId: owner.id, content: "New private revision" });
  assert.equal((await (await get(share.id)).json()).noteArtifacts, undefined);
  assert.equal((await settings()).noteArtifacts[0].state, "changed");
  assert.equal((await patch({ noteArtifact: { shareId: share.id, id: note.id, publish: true, expectedRevision: share.noteArtifacts[0].revision } })).status, 404,
    "an old owner dialog cannot publish a newer note revision");
  assert.equal((await patch({ content: { workspaces: true, attachments: true } })).status, 200);
  assert.equal((await (await get(share.id)).json()).noteArtifacts, undefined, "changing another share field must not republish");
  assert.equal((await publish(share.id, note.id, true)).status, 200);
  assert.deepEqual((await (await get(share.id)).json()).noteArtifacts, [{ title: note.title, text: "New private revision" }]);

  await patch({ password: "synthetic-link-password" });
  for (const locked of [await get(share.id), await unlock(share.id, "incorrect")]) {
    assert.equal(locked.status, 401);
    assert.doesNotMatch(await locked.text(), /New private revision|Reviewed note|noteArtifacts/);
  }
  const unlocked = await unlock(share.id, "synthetic-link-password");
  assert.equal(unlocked.status, 200);
  assert.deepEqual((await unlocked.json()).noteArtifacts, [{ title: note.title, text: "New private revision" }]);

  await patch({ active: false });
  assert.equal((await get(share.id)).status, 404);
  await patch({ active: true, password: null });
  assert.equal((await publish(share.id, note.id, false)).status, 200);
  const stillShared = await get(share.id);
  assert.equal(stillShared.status, 200);
  assert.equal((await stillShared.json()).noteArtifacts, undefined);
  assert.equal((await settings()).noteArtifacts[0].state, "not-shared");

  assert.equal((await publish(share.id, note.id, true)).status, 200);
  notes.deleteNote(note.id, owner.id);
  assert.equal((await (await get(share.id)).json()).noteArtifacts, undefined);
  assert.equal((await settings()).noteArtifacts[0].state, "unavailable");
  assert.equal((await publish(share.id, note.id, false)).status, 200, "a missing source can still be removed");
});

test("a share is bounded to six selected notes without truncating the others", async () => {
  const { create, pin, patch, get, publish } = await setup("bound");
  const items = Array.from({ length: 7 }, (_, i) => create("Note "+i, "Body "+i));
  pin(...items.map(note => note.id));
  const { share } = await (await patch({ active: true })).json();
  for (const note of items.slice(0, 6)) assert.equal((await publish(share.id, note.id, true)).status, 200);
  const last = items[6];
  assert.equal((await publish(share.id, last.id, true)).status, 404);
  assert.deepEqual((await (await get(share.id)).json()).noteArtifacts.map((note: { title: string }) => note.title),
    items.slice(0, 6).map(note => note.title));
  assert.equal((await publish(share.id, items[0].id, false)).status, 200);
  assert.equal((await publish(share.id, last.id, true)).status, 200);
});

test("project notes and project chat publication are not added to the personal-note allowlist", async () => {
  const { owner, create, pin, patch, db, get } = await setup("projects");
  const { createProject } = await import("../server/projects/projects");
  const project = createProject({ ownerId: owner.id, name: "Synthetic team" });
  const teamNote = create("Project page", "Never public", { projectId: project.id });
  const personal = create("Personal page", "Never shared by project chat");
  pin(teamNote.id);
  const { share } = await (await patch({ active: true })).json();
  assert.deepEqual(share.noteArtifacts, []);
  assert.equal((await patch({ noteArtifact: { shareId: share.id, id: teamNote.id, publish: true, expectedRevision: revisionOf(teamNote) } })).status, 404);
  assert.equal((await (await get(share.id)).json()).noteArtifacts, undefined);

  const teamChat = db.createChat("Team chat", undefined, owner.id, undefined, { projectId: project.id });
  db.updateChat(teamChat.id, { sessionState: { pinnedNoteIds: [personal.id] } }, owner.id);
  const configured = db.updateChatShare(teamChat.id, { active: true }, owner.id)?.share;
  assert.ok(configured);
  assert.equal(db.updateChatShare(teamChat.id, { noteArtifact: { shareId: configured.id, id: personal.id, publish: true, expectedRevision: revisionOf(personal) } }, owner.id), null);
  assert.doesNotMatch(await (await get(configured.id)).text(), /Never shared by project chat|noteArtifacts/);
});

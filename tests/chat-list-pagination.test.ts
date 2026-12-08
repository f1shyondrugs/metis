import assert from "node:assert/strict";
import test, { after } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const root = mkdtempSync(path.join(os.tmpdir(), "metis-chat-list-"));
Object.assign(process.env, { AI_CHAT_ROOT: root, CHAT_DATA_DIR: root, CHAT_DB_PATH: path.join(root, "chat.sqlite"), AGENT_CWD: root, CHAT_PASSWORD: "", METIS_AI_BOOTSTRAP_PASSWORD: "" });
const modules = Promise.all([import("../server/auth/auth"), import("../server/db/db-store"), import("../server/db/sqlite"), import("../app/api/chats/route")]);
after(async () => { (await modules)[2].getDatabase().close(); rmSync(root, { recursive: true, force: true }); });
let sequence = 0;
async function user() {
  const [auth] = await modules;
  const username = "page-user-" + (++sequence);
  const result = auth.createUser(username, "fixture-password");
  return { ...result, token: auth.authenticateUser(username, "fixture-password")!.token };
}
function req(token?: string, params = new URLSearchParams()) {
  return new Request("http://localhost/api/chats?" + params, { headers: token ? { cookie: "ai_chat_auth=" + token } : {} });
}

test("API defaults to 30, walks deterministic pinned/timestamp ties without gaps and excludes private rows", async () => {
  const [, store, sqlite, route] = await modules;
  const owner = await user(), other = await user();
  const expected = [];
  for (let i = 0; i < 76; i++) {
    const chat = store.createChat("Chat " + i, undefined, owner.id);
    sqlite.getDatabase().prepare("UPDATE chat_list SET pinned=?, last_message_sent=? WHERE id=?").run(i < 34 ? 1 : 0, "2026-01-01T00:00:00.000Z", chat.id);
    expected.push(chat.id);
  }
  store.createChat("Other owner", undefined, other.id);
  store.createChat("Incognito", undefined, owner.id, undefined, { incognito: true });
  const archived = store.createChat("Archived", undefined, owner.id);
  store.updateChat(archived.id, { archived: true }, owner.id);
  const automated = store.createChat("Automated", undefined, owner.id);
  sqlite.getDatabase().prepare("UPDATE chat_list SET automation_run_id=? WHERE id=?").run("run", automated.id);
  store.clearStoreCaches();
  const seen: string[] = [];
  let cursor: string | null = null;
  let pages = 0;
  do {
    const params = new URLSearchParams();
    if (cursor) params.set("cursor", cursor);
    const response = await route.GET(req(owner.token, params));
    assert.equal(response.status, 200);
    const page = await response.json();
    if (pages === 0) assert.equal(page.chats.length, 30);
    assert.ok(page.chats.length <= 30);
    seen.push(...page.chats.map((chat: {id: string}) => chat.id));
    cursor = page.nextCursor;
    pages++;
  } while (cursor);
  assert.equal(pages, 3);
  assert.equal(new Set(seen).size, 76);
  assert.deepEqual([...seen].sort(), expected.sort());
  assert.deepEqual(seen, store.listChatsForUser(owner.id).map(chat => chat.id));
});

test("cursor survives insertion/deletion above the boundary; API input and authentication are bounded", async () => {
  const [, store,, route] = await modules, owner = await user();
  for (let i = 0; i < 7; i++) store.createChat("Cursor " + i, undefined, owner.id);
  const first = await (await route.GET(req(owner.token, new URLSearchParams({limit:"3"})))).json();
  store.deleteChat(first.chats[0].id, owner.id);
  store.createChat("Inserted newer chat", undefined, owner.id);
  const next = await (await route.GET(req(owner.token, new URLSearchParams({limit:"3", cursor:first.nextCursor})))).json();
  assert.equal(next.chats.length, 3);
  assert.ok(next.chats.every((chat: {id:string}) => !first.chats.some((entry: {id:string}) => entry.id === chat.id)));
  assert.equal((await route.GET(req())).status, 401);
  for (const limit of ["0", "-1", "101", "NaN", "1.5", ""]) {
    assert.equal((await route.GET(req(owner.token, new URLSearchParams({limit})))).status, 400);
  }
  for (const cursor of ["", "broken", "x".repeat(2049), Buffer.from('{"pinned":2}').toString("base64url")]) {
    assert.equal((await route.GET(req(owner.token, new URLSearchParams({cursor})))).status, 400);
  }
});

test("sidebar reports activity of all visible projects without returning their chats or leaking other projects", async () => {
  const [, store, sqlite, route] = await modules, owner = await user(), peer = await user(), outsider = await user();
  const projects = await import("../server/projects/projects"), sharing = await import("../server/projects/project-sharing");
  const here = projects.createProject({ ownerId: owner.id, name: "Selected project" });
  const hidden = projects.createProject({ ownerId: owner.id, name: "Hidden from All" });
  const memberProject = projects.createProject({ ownerId: peer.id, name: "Joined project" });
  const secret = projects.createProject({ ownerId: outsider.id, name: "Private project" });
  projects.updateProject(hidden.id, { hideChatsFromAll: true }, owner.id);
  const invitation = sharing.inviteProjectMember(memberProject.id, peer.id, owner.username);
  sharing.respondProjectInvitation(invitation.id, owner.id, "accept");
  const create = (projectId: string, ownerId: string) => store.createChat("Fixture chat", undefined, ownerId, undefined, { projectId });
  const selected = create(here.id, owner.id);
  const running = create(hidden.id, owner.id);
  const failure = create(hidden.id, owner.id);
  const waiting = create(memberProject.id, peer.id);
  const ignored = create(memberProject.id, peer.id);
  const forbidden = create(secret.id, outsider.id);
  const db = sqlite.getDatabase();
  db.prepare("UPDATE chat_list SET run_status='running' WHERE id=?").run(running.id);
  db.prepare("UPDATE chat_list SET run_status='error', badge='red' WHERE id=?").run(failure.id);
  db.prepare("UPDATE chat_list SET run_status='waiting_input' WHERE id IN (?,?)").run(waiting.id, forbidden.id);
  db.prepare("UPDATE chat_list SET archived=1, run_status='waiting_input' WHERE id=?").run(ignored.id);
  const params = new URLSearchParams({ sidebar:"true", projectId:here.id, limit:"1" });
  const get = async () => (await route.GET(req(owner.token, params))).json();
  const result = await get();
  assert.deepEqual(result.chats.map((chat: {id:string}) => chat.id), [selected.id]);
  assert.deepEqual(result.projectActivity, { [hidden.id]:"error", [memberProject.id]:"question" });
  assert.ok(!JSON.stringify(result.projectActivity).includes(secret.id));
  db.prepare("UPDATE chat_list SET archived=1 WHERE id=?").run(failure.id);
  db.prepare("DELETE FROM project_members WHERE project_id=? AND user_id=?").run(memberProject.id, owner.id);
  assert.deepEqual((await get()).projectActivity, { [hidden.id]:"running" });
  db.prepare("UPDATE chat_list SET run_status='completed' WHERE id=?").run(running.id);
  db.prepare("INSERT INTO chat_activity (chat_id,revision,read_revision) VALUES (?,2,1) ON CONFLICT(chat_id) DO UPDATE SET revision=2,read_revision=1").run(running.id);
  assert.deepEqual((await get()).projectActivity, { [hidden.id]:"unread" });
  db.prepare("UPDATE chat_activity SET read_revision=revision WHERE chat_id=?").run(running.id);
  assert.deepEqual((await get()).projectActivity, {});
  assert.equal((await (await route.GET(req(owner.token))).json()).projectActivity, undefined);
});

test("sidebar pages roots, siblings and grandchildren independently; accepted project members can open inherited branches", async () => {
  const [, store, sqlite, route] = await modules;
  const { enqueueJob } = await import("../server/db/db-jobs");
  const { ChatListClient } = await import("../features/chat/session/chat-list-client");
  const { createProject } = await import("../server/projects/projects");
  const sharing = await import("../server/projects/project-sharing");
  const owner = await user(), peer = await user();
  const project = createProject({ ownerId: owner.id, name: "Paging" });
  sharing.respondProjectInvitation(sharing.inviteProjectMember(project.id, owner.id, peer.username).id, peer.id, "accept");
  const roots = Array.from({length:24}, (_,i) => store.createChat("Root "+i, undefined, owner.id, undefined, { projectId: project.id }).id);
  const children = (parent: string) => Array.from({length:8}, (_,i) => {
    const child = store.createChat("Private "+i, undefined, owner.id);
    enqueueJob({chatId:child.id, userId:owner.id, parentChatId:parent, parentJobId:"parent-job", subagentDedupeId:child.id, message:"fixture"});
    return child.id;
  });
  const root = roots[0], kids = children(root), active = kids[0], grandchildren = children(active);
  const db = sqlite.getDatabase();
  for (const id of [...roots,...kids,...grandchildren]) db.prepare("UPDATE chat_list SET last_message_sent=?,pinned=? WHERE id=?")
    .run(id === root || id === active ? "2023" : "2025", id === roots[4] ? 1 : 0,id);
  const get = async (extra: Record<string,string>, token=owner.token) => (await route.GET(req(token,new URLSearchParams({sidebar:"true",projectId:project.id,...extra})))).json();
  const first = await get({});
  assert.equal(first.chats.length,20);
  assert.equal(first.chats[0].id,roots[4]);
  assert.ok(!first.chats.some((c:{id:string})=>c.id===root));
  assert.deepEqual((await get({activeChatId:grandchildren[1]})).ancestry.map((c:{id:string})=>c.id),[root,active,grandchildren[1]]);
  for (const [parent,expected] of [[root,kids],[active,grandchildren]] as const) {
    const page = await get({parentChatId:parent});
    assert.equal(page.chats.length,5);
    const rest = await get({parentChatId:parent,cursor:page.nextCursor});
    assert.equal(rest.nextCursor,null);
    assert.deepEqual([...page.chats,...rest.chats].map(c=>c.id).sort(),[...expected].sort());
  }
  assert.deepEqual((await get({parentChatId:root},peer.token)).chats.map((c:{id:string})=>c.id),(await get({parentChatId:root})).chats.map((c:{id:string})=>c.id));
  assert.deepEqual((await get({activeChatId:active},peer.token)).ancestry.map((c:{id:string})=>c.id),[root,active]);
  assert.deepEqual(await get({parentChatId:active,projectId:"outside"}),{chats:[],nextCursor:null});
  const requests: URLSearchParams[] = [];
  const client = new ChatListClient(input => {
    const params = new URL(String(input),"http://fixture").searchParams;
    requests.push(params);
    return route.GET(req(peer.token,params));
  });
  client.configure(true,project.id,active);
  while (client.getSnapshot().loading) await new Promise(resolve=>setTimeout(resolve,1));
  assert.equal(client.getSnapshot().error,"");
  const before = client.getSnapshot();
  assert.equal(before.chats.filter(c=>c.parentChatId===root).length,5);
  assert.equal(before.chats.filter(c=>c.parentChatId===active).length,5);
  assert.ok(before.childCursors[root] && before.childCursors[active]);
  await client.loadChildren(active);
  assert.equal(client.getSnapshot().childCursors[root],before.childCursors[root]);
  assert.equal(client.getSnapshot().nextCursor,before.nextCursor);
  const sibling = before.chats.find(c=>c.parentChatId===root && c.id!==active)!.id;
  requests.length = 0;
  const snapshots: boolean[] = [];
  const unsubscribe = client.subscribe(() => snapshots.push(client.getSnapshot().loaded));
  const select = (id: string) => client.configure(true,project.id,id);
  select(sibling); select(active); select(sibling);
  while (client.getSnapshot().loading) await new Promise(resolve=>setTimeout(resolve,1));
  assert.deepEqual(requests.map(p=>[p.get("parentChatId"),p.get("cursor")]),[[sibling,null]]);
  assert.ok(snapshots.every(Boolean));
  for (let i=0;i<5;i++) { select(active); select(sibling); }
  select(active);
  assert.equal(client.getSnapshot().loading,false);
  assert.equal(requests.length,1,"repeated warm switches issue no index, ancestry or child requests");
  assert.equal(client.getSnapshot().childCursors[active],null);
  assert.equal(client.getSnapshot().childCursors[root],before.childCursors[root]);
  unsubscribe();
  const missing = kids.find(id=>!client.getSnapshot().chats.some(row=>row.id===id))!;
  requests.length = 0;
  select(missing);
  while (client.getSnapshot().loading) await new Promise(resolve=>setTimeout(resolve,1));
  assert.deepEqual(requests.map(p=>[p.get("activeChatId"),p.get("parentChatId")]),[[missing,null],[null,missing]]);
  select(active);
  await client.loadChildren(root);
  assert.equal(requests.at(-1)?.get("cursor"),before.childCursors[root]);
  await client.loadMore();
  assert.equal(requests.at(-1)?.get("cursor"),before.nextCursor);
  await client.refresh();
  assert.deepEqual(client.getSnapshot().chats.map(c=>c.id).sort(),[...roots,...kids,...grandchildren].sort());
  db.prepare("DELETE FROM project_members WHERE project_id=? AND user_id=?").run(project.id,peer.id);
  store.clearStoreCaches();
  await client.refresh();
  assert.deepEqual(client.getSnapshot().chats,[]);
  assert.deepEqual(client.getSnapshot().childCursors,{});
  client.dispose();
});

test("existing and new shared descendants follow accepted membership on actual reads, message submissions, moves and revocation", async()=>{
 const [,store,sqlite]=await modules, owner=await user(), peer=await user(), outsider=await user();
 const projects=await import("../server/projects/projects"), share=await import("../server/projects/project-sharing"), jobs=await import("../server/db/db-jobs");
 const {submitChat}=await import("../server/chats/chat-submit"), details=await import("../app/api/chats/[id]/route");
 const sync=await import("../server/chats/chat-sync");
 const project=projects.createProject({ownerId:owner.id,name:"Membership"}), root=store.createChat("root",undefined,owner.id,undefined,{projectId:project.id});
 function child(parent:string,actor=owner.id,parentJobId="synthetic") {
  const c=store.createChat("child",undefined,actor);
  const j=jobs.enqueueJob({chatId:c.id,userId:actor,parentChatId:parent,parentJobId,subagentDedupeId:c.id,message:"fixture"});
  jobs.updateJob(j.id,{status:"completed"},{control:true});return c;
 }
 const old=child(root.id), grand=child(old.id);
 store.updateChat(grand.id,{modelId:"private-owner-model",approvedPatterns:["owner-only"]},owner.id);
 const inv=share.inviteProjectMember(project.id,owner.id,peer.username);
 const get=(token:string)=>details.GET(new Request("http://fixture/api/chats/"+grand.id,{headers:{cookie:"ai_chat_auth="+token}}),{params:Promise.resolve({id:grand.id})});
 const send=(token:string,id:string)=>submitChat(new Request("http://fixture/api/chat",{method:"POST",headers:{cookie:"ai_chat_auth="+token,"content-type":"application/json"},body:JSON.stringify({chatId:grand.id,message:"synthetic project reply",messageId:id})}));
 assert.equal((await get(peer.token)).status,404);
 share.respondProjectInvitation(inv.id,peer.id,"accept");
 assert.equal((await get(peer.token)).status,200);
 assert.equal(store.getChatMetadata(grand.id,peer.id)?.modelId,undefined);
 assert.equal(store.getChatMetadata(grand.id,peer.id)?.approvedPatterns,undefined);
 const prev=sync.recordChatSyncEvent({ownerId:owner.id,chatId:grand.id})!;
 assert.ok(sync.listChatSyncEvents(peer.id,prev-1).some(e=>e.chatId===grand.id));
 assert.ok(!sync.listChatSyncEvents(outsider.id,prev-1).some(e=>e.chatId===grand.id));
 const msg="peer-descendant-message";assert.equal((await send(peer.token,msg)).status,202);
 const sj=jobs.getJobForMessageId(grand.id,msg)!;
 assert.equal(sj.userId,peer.id);assert.equal(store.getChat(grand.id)?.messages.find(m=>m.id===msg)?.authorId,peer.id);
 const {recentSubchatMessageEvents}=await import("../server/db/db-subchat-inbox");
 assert.ok(recentSubchatMessageEvents(owner.id,old.id,"2000").some(e=>e.chatId===grand.id));
 assert.deepEqual(recentSubchatMessageEvents(outsider.id,old.id,"2000"),[]);
 const mixed=child(grand.id,peer.id,sj.id);
 assert.equal(store.getChatMetadata(mixed.id,owner.id)?.projectId,project.id);
 assert.equal(store.getChatMetadata(mixed.id,peer.id)?.projectId,project.id);
 assert.equal(store.getChatMetadata(mixed.id)?.projectId,undefined);
 const forged=child(root.id,outsider.id,"unbound");
 assert.equal(store.getChatMetadata(forged.id,owner.id),null);
 const {moveChatToProject}=await import("../server/chats/chat-projects");
 moveChatToProject(root.id,null,owner.id);
 assert.equal((await get(peer.token)).status,404);
 store.updateChat(root.id,{projectId:project.id},owner.id);
 assert.equal((await get(peer.token)).status,200);
 sqlite.getDatabase().prepare("DELETE FROM project_members WHERE project_id=? AND user_id=?").run(project.id,peer.id);
 assert.equal((await get(peer.token)).status,404);
 assert.ok([403,404].includes((await send(peer.token,"revoked")).status));
 assert.ok(!sync.listChatSyncEvents(peer.id,prev-1).some(e=>e.chatId===grand.id));
 assert.equal(store.getChatMetadata(mixed.id,peer.id),null);
});

test("project filtering happens before pagination, honors hidden projects and revoked membership", async () => {
  const [, store,, route] = await modules, owner = await user(), member = await user(), other = await user();
  const projects = await import("../server/projects/projects"), sharing = await import("../server/projects/project-sharing");
  const project = projects.createProject({ownerId:owner.id,name:"Hidden pages"});
  projects.updateProject(project.id, {hideChatsFromAll:true}, owner.id);
  const invitation = sharing.inviteProjectMember(project.id, owner.id, member.username);
  sharing.respondProjectInvitation(invitation.id, member.id, "accept");
  const shared = store.createChat("Shared", undefined, member.id, undefined, {projectId:project.id});
  const own = store.createChat("Own", undefined, owner.id);
  const all = await (await route.GET(req(owner.token,new URLSearchParams({sidebar:"true"})))).json();
  assert.deepEqual(all.chats.map((c:{id:string})=>c.id),[own.id]);
  const filtered = await (await route.GET(req(owner.token,new URLSearchParams({sidebar:"true",projectId:project.id,limit:"1"})))).json();
  assert.deepEqual(filtered.chats.map((c:{id:string})=>c.id),[shared.id]);
  assert.equal((await (await route.GET(req(other.token,new URLSearchParams({projectId:project.id})))).json()).chats.length,0);
  const sqlite = (await modules)[2];
  sqlite.getDatabase().prepare("DELETE FROM project_members WHERE project_id=? AND user_id=?").run(project.id, member.id);
  store.clearStoreCaches();
  assert.equal((await (await route.GET(req(member.token,new URLSearchParams({projectId:project.id})))).json()).chats.length,0);
  // Archived/settings requests still enumerate all pages through the same bounded API.
  store.updateChat(own.id,{archived:true},owner.id);
  const archived = await (await route.GET(req(owner.token,new URLSearchParams({includeArchived:"true"})))).json();
  assert.ok(archived.chats.some((c:{id:string;archived?:boolean})=>c.id===own.id && c.archived));
});

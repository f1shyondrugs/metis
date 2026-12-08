
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";

const dir = mkdtempSync(path.join(os.tmpdir(), "metis-memory-access-"));
process.env.CHAT_DATA_DIR = dir;
process.env.CHAT_DB_PATH = path.join(dir, "chat.sqlite");
process.env.AI_CHAT_MCP_STATE_DIR = dir;
process.env.MCP_BEARER_TOKEN = "memory-policy-test";
process.env.AI_CHAT_INTERNAL_ORIGIN = "http://memory-policy.invalid";
const modules = Promise.all([
 import("../server/db/db-store"), import("../server/projects/projects"),
 import("../app/api/internal/mcp-memory/route"), import("../server/agents/context-scope"),
 import("../server/auth/auth"), import("../server/db/db-jobs"), import("../server/db/sqlite"),
]);
let m: Awaited<typeof modules>;
let owner: string;
before(async () => { m = await modules; owner = m[4].createUser("memory-owner", "test-password").id; });
after(async () => { await rm(dir, {recursive:true,force:true}); });
async function call(chatId: string, body: Record<string,unknown>, userId = owner, jobId?: string) {
 const leasedChat = m[0].getChat(chatId,owner) ?? m[0].createChat("Lease fallback",undefined,owner);
 jobId ??= m[5].getActiveJob(leasedChat.id,owner)?.id ?? m[5].enqueueJob({chatId:leasedChat.id,userId:owner,message:"Memory call"}).id;
 const workerId = "memory-test-worker";
 const token = "lease-" + jobId;
 m[6].getDatabase().prepare("INSERT OR REPLACE INTO job_leases (job_id,worker_id,lease_token,expires_at,updated_at) VALUES (?,?,?,?,?)")
  .run(jobId,workerId,token,new Date(Date.now()+60000).toISOString(),new Date().toISOString());
 const response = await m[2].POST(new Request("http://localhost/api/internal/mcp-memory", {
  method:"POST",
  headers:{"Authorization":"Bearer memory-policy-test","Content-Type":"application/json",
   "X-AI-Chat-Worker-Id":workerId,"X-AI-Chat-Lease-Token":token,
   "X-AI-Chat-Id":chatId,"X-AI-Chat-User-Id":userId,...(jobId?{"X-AI-Chat-Job-Id":jobId}:{})},
  body:JSON.stringify(body),
 }));
 return {status:response.status, body:await response.json()};
}
function fixture(mode: "default"|"project_only" = "default") {
 const project = m[1].createProject({name:"Scoped memories",memoryMode:mode,ownerId:owner});
 const chat = m[0].createChat("Project chat",undefined,owner,undefined,{projectId:project.id});
 return {project,chat};
}
test("project chats default to project memory and can explicitly choose global", async () => {
 const {project,chat} = fixture();
 const local = await call(chat.id,{action:"add",content:"Project fact"});
 assert.equal(local.status,200); assert.equal(local.body.scope,"project");
 assert.equal(m[1].listProjectMemories(project.id,owner).length,1);
 const global = await call(chat.id,{action:"add",scope:"global",content:"Account preference"});
 assert.equal(global.status,200); assert.equal(global.body.scope,"global");
 const list = await call(chat.id,{action:"list"});
 assert.deepEqual(list.body.memories.map((x:{id:string})=>x.id),[local.body.memory.id]);
 assert.deepEqual(list.body.availableScopes,["chat","project","global"]);
 assert((await call(chat.id,{action:"list",scope:"global"})).body.memories.some((x:{id:string})=>x.id===global.body.memory.id));
 assert.equal((await call(chat.id,{action:"edit",scope:"global",id:global.body.memory.id,content:"Updated preference"})).status,200);
 assert.equal((await call(chat.id,{action:"delete",scope:"global",id:global.body.memory.id})).status,200);
});
test("durable owner facts cross chats while task state stays local and corrections preserve identity", async () => {
 const {project,chat} = fixture();
 const otherChat = m[0].createChat("Unrelated future chat",undefined,owner);
 const fact = await call(chat.id,{action:"add",scope:"global",content:"The owner normally develops with Cursor"});
 const task = await call(chat.id,{action:"add",scope:"chat",content:"Current task is waiting for a preview build"});
 assert.equal(fact.status,200);
 assert.equal(task.status,200);
 const future = await call(otherChat.id,{action:"list",scope:"global"});
 assert.equal(future.status,200);
 assert(future.body.memories.some((x:{id:string})=>x.id===fact.body.memory.id));
 assert(!future.body.memories.some((x:{content:string})=>x.content===task.body.memory.content));
 const otherLocal = await call(otherChat.id,{action:"list",scope:"chat"});
 assert.equal(otherLocal.status,200);
 assert(!otherLocal.body.memories.some((x:{id:string})=>x.id===task.body.memory.id));
 const corrected = await call(otherChat.id,{action:"edit",scope:"global",id:fact.body.memory.id,content:"The owner normally develops with Cursor and uses VS Code for reviews"});
 assert.equal(corrected.status,200);
 const originalView = await call(chat.id,{action:"list",scope:"global"});
 const matches = originalView.body.memories.filter((x:{id:string})=>x.id===fact.body.memory.id);
 assert.equal(matches.length,1);
 assert.equal(matches[0].content,corrected.body.memory.content);
 assert.deepEqual(m[1].listProjectMemories(project.id,owner),[]);
});

test("fresh installs skip exact repeats and require review for corrections in every scope", async () => {
 const {project, chat} = fixture();
 const unrelatedChat = m[0].createChat("Another task", undefined, owner);
 for (const scope of ["chat", "project", "global"] as const) {
  const subject = { chat: "Notebook", project: "Workspace", global: "Transcription" }[scope];
  const initial = `${subject} project output uses dedicated amber folders.`;
  const revised = `${subject} project output uses dedicated violet folders.`;
  const attempts = await Promise.all([0, 1].map(() => call(chat.id, {action:"add", scope, content:initial, tags:["verified"]})));
  assert.deepEqual(attempts.map(result => result.body.status).sort(), ["created", "existing"]);
  const created = attempts.find(result => result.body.status === "created")!;
  assert.equal(attempts[0].body.memory.id, attempts[1].body.memory.id);
  const baseline = (await call(chat.id, {action:"list", scope, id:created.body.memory.id})).body.memory;
  const [same, repeat] = await Promise.all([0, 1].map(() => call(chat.id, {
   action:"add", scope, content:`  ${initial}\n`, tags:["do not replace"], distinct_from:[baseline.id],
  })));
  for (const result of [same, repeat]) {
   assert.equal(result.body.status, "existing");
   assert.equal(result.body.memory.id, baseline.id);
  }
  const review = await call(chat.id, {action:"add", scope, content:revised, distinct_from:["unrelated-id"]});
  assert.equal(review.body.status, "review_required");
  assert.equal(review.body.memory, undefined);
  assert.deepEqual(review.body.candidates.map((candidate:{id:string}) => candidate.id), [baseline.id]);
  assert.deepEqual((await call(chat.id, {action:"list", scope, id:baseline.id})).body.memory, baseline);
  assert(!(await call(chat.id, {action:"list", scope})).body.memories.some((entry:{content:string}) => entry.content === revised));

  const matches = (await call(chat.id, {action:"list", scope, query:`${subject} dedicated folders`})).body.memories;
  assert.equal(matches[0].id, baseline.id);
  assert.equal(matches[0].truncated, false);
  assert.deepEqual((await call(chat.id, {action:"list", scope, query:"zznomatch"})).body.memories, []);
  assert.equal((await call(chat.id, {action:"edit", scope, id:baseline.id, content:revised})).body.memory.id, baseline.id);
  assert.equal((await call(chat.id, {action:"add", scope, content:revised})).body.status, "existing");
  assert.equal((await call(chat.id, {action:"list", scope, id:baseline.id})).body.memory.content, revised);
  if (scope === "chat") assert.equal((await call(unrelatedChat.id, {action:"list", scope, id:baseline.id})).status, 404);
 }
 assert.equal(m[1].listProjectMemories(project.id, owner).length, 1);
});

test("bounded previews preserve full entries and distinct facts require candidate-specific review", async () => {
 const {project, chat} = fixture();
 const prefix = "Deployment review uses dedicated synthetic canary checks";
 const entries = ["Amber", "Blue", "Coral", "Gray"].map(color =>
  m[1].createProjectMemory(project.id, `${prefix} for ${color}. ${"metadata ".repeat(120)}`, [], owner)!,
 );
 const baseline = m[1].listProjectMemories(project.id, owner);
 const search = await call(chat.id, {action:"list", scope:"project", query:prefix});
 assert.equal(search.body.memories.length, 3);
 assert(search.body.memories.every((item:{content:string;truncated:boolean}) => item.content.length === 800 && item.truncated));
 const exact = await call(chat.id, {action:"list", scope:"project", id:entries[0].id, query:"ignored"});
 assert.equal(exact.body.memory.content, entries[0].content);

 const add = {action:"add", scope:"project", content:`${prefix} for Green. ${"metadata ".repeat(120)}`};
 const review = await call(chat.id, add);
 assert.equal(review.body.status, "review_required");
 assert.equal(review.body.candidates.length, 3);
 const distinct_from = review.body.candidates.map((item:{id:string}) => item.id);
 assert.equal((await call(chat.id, {...add, distinct_from:distinct_from.slice(0, 2)})).body.status, "review_required");
 assert.deepEqual(m[1].listProjectMemories(project.id, owner), baseline);
 assert.equal((await call(chat.id, {...add, distinct_from})).body.status, "created");
 assert.deepEqual(m[1].listProjectMemories(project.id, owner).slice(0, 4), baseline);
});

test("archived and superseded global memories are not resurrected by a new save", async () => {
 const {chat} = fixture();
 const original = [
  {...m[0].createMemory("Archived observability uses a lilac console", [], owner), state:"archived" as const},
  {...m[0].createMemory("Superseded observability uses a jade console", [], owner), state:"superseded" as const},
 ];
 const historyIds = new Set(original.map(memory => memory.id));
 m[0].saveMemories([...m[0].listMemories(owner).filter(memory => !historyIds.has(memory.id)), ...original], owner);
 const storedHistory = m[0].listMemories(owner).filter(memory => historyIds.has(memory.id));
 assert.deepEqual((await call(chat.id, {action:"list", scope:"global", query:"observability console"})).body.memories, []);
 const saved = await call(chat.id, {action:"add", scope:"global", content:original[0].content});
 assert.equal(saved.body.status, "created");
 assert(!historyIds.has(saved.body.memory.id));
 assert.deepEqual(m[0].listMemories(owner).filter(memory => historyIds.has(memory.id)), storedHistory);
});

test("search and duplicate review cannot cross an account, project, or Incognito boundary", async () => {
 const {project, chat} = fixture();
 const sibling = fixture();
 const other = m[4].createUser("candidate-other-owner", "test-password").id;
 const hidden = m[0].createMemory("Guarded family remembers private lavender notebooks", [], other);
 const projectFact = m[1].createProjectMemory(project.id, hidden.content, [], owner)!;
 assert.equal((await call(sibling.chat.id, {action:"list", scope:"project", id:projectFact.id})).status, 404);
 assert.deepEqual((await call(sibling.chat.id, {action:"list", scope:"project", query:"lavender notebooks"})).body.memories, []);
 assert.equal((await call(sibling.chat.id, {action:"add", scope:"project", content:hidden.content})).body.status, "created");
 assert.equal((await call(chat.id, {action:"list", scope:"global", id:hidden.id})).status, 404);
 assert.deepEqual((await call(chat.id, {action:"list", scope:"global", query:"lavender notebooks"})).body.memories, []);
 assert.equal((await call(chat.id, {action:"add", scope:"global", content:hidden.content})).body.status, "created");
 const privateChat = m[0].createChat("Private candidate search", undefined, owner, undefined, {incognito:true});
 for (const action of ["list", "add"]) {
  const response = await call(privateChat.id, {action, scope:"global", query:"lavender", content:hidden.content});
  assert.equal(response.status, 403);
  assert.equal(response.body.candidates, undefined);
 }
});

test("gateway transports targeted reads and a review-required response is not a successful save", async (t) => {
 const gateway = await import("../packages/mcp-gateway/src/dispatch/gateway-core.mjs");
 const { chat } = fixture();
 const context = {chatId:chat.id,jobId:"explicit-test-job",userId:owner,runtimeMode:"full-access"};
 // Exercise the real gateway and route contract with an isolated lease from call().
 t.mock.method(globalThis, "fetch", async (_url: unknown, init: RequestInit) => {
  const payload = JSON.parse(String(init.body));
  const result = await call(chat.id, payload);
  return Response.json(result.body, {status:result.status});
 });
 const dispatch = (name:string, args:Record<string, unknown>) => gateway.dispatchGatewayTool(name,args,{auditCall:false,context});
 const created = await dispatch("add_memory", {scope:"project",content:"Review tickets use a dedicated sapphire ledger."});
 const added = JSON.parse(created.content[0].text);
 assert.equal(added.status, "created");
 const search = await dispatch("list_memories", {scope:"project",query:"sapphire ledger"});
 assert.equal(JSON.parse(search.content[0].text).memories[0].id, added.memory.id);
 const full = await dispatch("list_memories", {scope:"project",id:added.memory.id});
 assert.deepEqual(JSON.parse(full.content[0].text).memory, added.memory);
 const review = await dispatch("add_memory", {scope:"project",content:"Review tickets use a dedicated emerald ledger."});
 assert.equal(review.isError, true);
 assert.equal(JSON.parse(review.content[0].text).status, "review_required");
 const retry = await dispatch("add_memory", {scope:"project",content:"Review tickets use a dedicated emerald ledger.",distinct_from:[added.memory.id]});
 assert.notEqual(retry.isError, true);
 assert.equal(JSON.parse(retry.content[0].text).status, "created");
});

test("switch off denies every global action, preserves globals, and permits project CRUD", async () => {
 const {project,chat} = fixture("project_only");
 const global = m[0].createMemory("Secret global fact",[],owner);
 const before = m[0].listMemories(owner);
 for (const action of ["list","add","edit","delete","access"]) {
  const result = await call(chat.id,{action,scope:"global",id:global.id,content:"Must not write"});
  assert.equal(result.status,403,action);
  assert.equal(result.body.memories,undefined);
 }
 assert.deepEqual(m[0].listMemories(owner),before);
 assert.deepEqual(m[3].globalFactsForScope({chatId:chat.id,ownerId:owner}),[]);
 const created = await call(chat.id,{action:"add",content:"Local only"});
 assert.equal(created.status,200);
 assert.equal((await call(chat.id,{action:"edit",id:created.body.memory.id,content:"Edited local"})).status,200);
 assert.equal((await call(chat.id,{action:"delete",id:created.body.memory.id})).status,200);
 assert.deepEqual(m[1].listProjectMemories(project.id,owner),[]);
});
test("policy changes apply on the next tool call without recreating the chat", async () => {
 const {project,chat} = fixture();
 assert.equal((await call(chat.id,{action:"access",scope:"global"})).status,200);
 m[1].updateProject(project.id,{memoryMode:"project_only"},owner);
 assert.equal((await call(chat.id,{action:"access",scope:"global"})).status,403);
 m[1].updateProject(project.id,{memoryMode:"default"},owner);
 assert.equal((await call(chat.id,{action:"access",scope:"global"})).status,200);
});
test("Note Brain searches permitted projects but writes only the chat’s current project", async () => {
 const source = fixture();
 const destination = fixture();
 const plain = m[0].createChat("No Project search", undefined, owner);
 const foreignOwner = m[4].createUser("brain-foreign", "synthetic-password").id;
 const hidden = m[1].createProject({ ownerId: foreignOwner, name: "Outside knowledge" });
 const hiddenPage = m[1].createProjectMemory(hidden.id, "# Orbital dataset", [], foreignOwner)!;
 const expected = m[1].createProjectMemory(destination.project.id, "# Orbital deployment checklist", [], owner)!;
 for (const chat of [source.chat, plain]) {
  const match = await call(chat.id, {action:"list",across_projects:true,query:"Orbital deployment checklist"});
  assert.equal(match.body.memories[0]?.id, expected.id);
  assert(!match.body.memories.some((entry:{id:string}) => entry.id === hiddenPage.id));
  assert.equal((await call(chat.id, {action:"list",across_projects:true,id:expected.id})).body.memory.projectId, destination.project.id);
  assert.equal((await call(chat.id, {action:"list",across_projects:true,id:hiddenPage.id})).status, 404);
  assert.equal((await call(chat.id, {action:"edit",across_projects:true,id:expected.id,content:"Disallowed"})).status, 400);
 }
 assert.equal((await call(source.chat.id, {action:"edit",scope:"project",id:expected.id,content:"Disallowed"})).status, 404);
 m[0].updateChat(source.chat.id, { projectId: destination.project.id }, owner);
 const edited = await call(source.chat.id, {action:"edit",scope:"project",id:expected.id,content:"# Updated orbital checklist"});
 assert.equal(edited.body.noteBrainPage.href, "/?c=notes#brain-" + expected.id);
 const duplicate = await call(source.chat.id, {action:"add",scope:"project",content:"# Updated orbital checklist"});
 assert.equal(duplicate.body.status, "existing");
 assert.equal(duplicate.body.noteBrainPage, undefined);
});

test("shared-project runs get no private Note Brain content or metadata", async () => {
 const shared = fixture();
 const other = fixture();
 const sharing = await import("../server/projects/project-sharing");
 const member = m[4].createUser("brain-shared-member", "synthetic-password").id;
 const invitation = sharing.inviteProjectMember(shared.project.id, owner, "brain-shared-member");
 sharing.respondProjectInvitation(invitation.id, member, "accept");
 const hidden = m[1].createProjectMemory(other.project.id, "# Private team scope", [], owner)!;
 const personal = m[0].createMemory("# Private global", [], owner);
 const visible = m[1].createProjectMemory(shared.project.id, "# Shared team scope", [], owner)!;
 for (const id of [hidden.id, personal.id]) {
  assert.equal((await call(shared.chat.id, {action:"list",across_projects:true,id})).status, 404);
 }
 assert.equal((await call(shared.chat.id, {action:"list",across_projects:true,id:visible.id})).body.memory.id, visible.id);
 assert.equal((await call(shared.chat.id,{action:"list",scope:"global"})).status,403);
});

test("Note Brain HTTP graph and Markdown edits preserve existing ACL and storage", async () => {
 const route = await import("../app/api/note-brain/route");
 const [projects, auth] = [m[1], m[4]];
 const target = projects.createProject({ownerId:owner,name:"Brain regression"});
 const title = "# Verified Note Brain permission";
 const publicPage = projects.createProjectMemory(target.id, title, [], owner)!;
 const global = m[0].createMemory("# Brain crosslink\n\n[Project page](/?c=notes#brain-"+publicPage.id+")", [], owner);
 const outsider = auth.createUser("brain-graph-outsider", "synthetic-password").id;
 const token = (id:string) => auth.createUserSession(id).token;
 const ownToken = token(owner), otherToken = token(outsider);
 const request = (session:string, query:string, value?:unknown) => new Request("https://brain.example.test/api/note-brain"+query, {
  method: value ? "PATCH" : "GET",
  headers: {cookie:"ai_chat_auth="+session,origin:"https://brain.example.test","content-type":"application/json"},
  ...(value ? {body:JSON.stringify(value)} : {}),
 });
 const index = await (await route.GET(request(ownToken,""))).json();
 assert.equal(index.branches[0].name,"Global");
 assert(index.branches.some((branch:{projectId:string}) => branch.projectId===target.id));
 assert(index.edges.some((edge:{from:string;to:string}) => edge.from===global.id&&edge.to===publicPage.id));
 assert(!JSON.stringify(await (await route.GET(request(otherToken,""))).json()).includes(publicPage.id));
 assert.equal((await route.GET(request(otherToken,"?id="+publicPage.id))).status,404);
 const page = (await (await route.GET(request(ownToken,"?id="+publicPage.id))).json()).page;
 const patch = {id:page.id, context:target.id, revision:page.revision, markdown:title+"\n\nEdited from Notebooks."};
 assert.equal((await route.PATCH(request(ownToken,"",{...patch,context:null}))).status,403);
 assert.equal((await route.PATCH(request(otherToken,"",patch))).status,404);
 assert.equal((await route.PATCH(request(ownToken,"",patch))).status,200);
 assert.equal((await route.PATCH(request(ownToken,"",patch))).status,409);
 assert.equal(projects.listProjectMemories(target.id,owner)[0].content,patch.markdown);
});

test("explicit Brain links are durable without exposing private target metadata in a shared page", async () => {
 const route = await import("../app/api/note-brain/route"), sharing=await import("../server/projects/project-sharing");
 const team=m[1].createProject({ownerId:owner,name:"Shared connections"}), shared=m[1].createProjectMemory(team.id,"# A shared page",[],owner)!;
 const privatePage=m[0].createMemory("# Private destination",[],owner), visible=m[1].createProjectMemory(team.id,"# Visible destination",[],owner)!;
 const peer=m[4].createUser("brain-link-peer","test-password"), outsider=m[4].createUser("brain-link-outsider","test-password");
 sharing.respondProjectInvitation(sharing.inviteProjectMember(team.id,owner,peer.username).id,peer.id,"accept");
 const make=(user:string,body?:object)=>new Request("https://brain.example.test/api/note-brain",{method:body?"PATCH":"GET",
   headers:{cookie:"ai_chat_auth="+m[4].createUserSession(user).token,origin:"https://brain.example.test","content-type":"application/json"},
   ...(body?{body:JSON.stringify(body)}:{})});
 const command=(target:string,ctx:string|null=team.id,link="add")=>({id:shared.id,target,context:ctx,link});
 assert.equal((await route.PATCH(make(outsider.id,command(visible.id)))).status,404);
 assert.equal((await route.PATCH(make(owner,command(visible.id,null)))).status,403);
 assert.equal((await route.PATCH(make(owner,command(shared.id)))).status,400);
 for(const id of [privatePage.id,visible.id,visible.id])assert.equal((await route.PATCH(make(owner,command(id)))).status,200);
 const index=async(user:string)=>await (await route.GET(make(user))).json();
 const outgoing=(g:{edges:{from:string;to:string}[]})=>g.edges.filter(e=>e.from===shared.id).map(e=>e.to).sort();
 assert.deepEqual(outgoing(await index(owner)),[privatePage.id,visible.id].sort());
 const other=await index(peer.id);assert.deepEqual(outgoing(other),[visible.id]);assert(!JSON.stringify(other).includes(privatePage.id));assert(!JSON.stringify(other).includes("Private destination"));
 assert.equal(m[1].listProjectMemories(team.id,peer.id).find(x=>x.id===shared.id)?.content,"# A shared page");
 assert.equal((await route.PATCH(make(peer.id,command(privatePage.id,team.id,"remove")))).status,404);
 assert.equal((await route.PATCH(make(owner,command(visible.id,team.id,"remove")))).status,200);
 assert.deepEqual(outgoing(await index(owner)),[privatePage.id]);
 sharing.removeProjectMember(team.id,owner,{userId:peer.id});
 assert(!JSON.stringify(await index(peer.id)).includes(shared.id));
});

test("invalid, foreign, missing-project, incognito and forged run contexts fail closed", async () => {
 const {chat} = fixture();
 const other = m[4].createUser("other-memory-owner","password").id;
 assert.equal((await call(chat.id,{action:"list"},other)).status,404);
 assert.equal((await call("",{action:"list"})).status,404);
 assert.equal((await call(chat.id,{action:"list",scope:"all"})).status,400);
 assert.throws(() => m[0].createChat("Missing project",undefined,owner,undefined,{projectId:"missing"}), /Project not found/);
 const orphan = m[0].createChat("Legacy orphan",undefined,owner);
 m[6].getDatabase().prepare("UPDATE chats SET data=json_set(data,'$.projectId','missing') WHERE id=?").run(orphan.id);
 m[0].clearStoreCaches();
 assert.equal((await call(orphan.id,{action:"list"})).status,404);
 assert.deepEqual(m[3].globalFactsForScope({chatId:orphan.id,ownerId:owner}),[]);
 const incognito = m[0].createChat("Private",undefined,owner,undefined,{incognito:true});
 assert.equal((await call(incognito.id,{action:"list"})).status,403);
 const otherChat = m[0].createChat("Other run",undefined,owner);
 const job = m[5].enqueueJob({chatId:otherChat.id,userId:owner,message:"Scoped job"});
 assert.equal((await call(chat.id,{action:"list"},owner,job.id)).status,403);
});
test("chats outside projects retain global defaults and reject project scope", async () => {
 const chat = m[0].createChat("General",undefined,owner);
 assert.equal((await call(chat.id,{action:"list"})).body.scope,"global");
 assert.equal((await call(chat.id,{action:"list",scope:"project"})).status,400);
});

test("personal context tools check the project policy before contacting the global hub", async (t) => {
 const gateway = await import("../packages/mcp-gateway/src/dispatch/gateway-core.mjs");
 for (const name of ["list_memories","add_memory","edit_memory","delete_memory"]) {
  const definition = gateway.tools.find((item: {name:string}) => item.name===name);
  assert.ok(definition);
  const properties = definition.inputSchema.properties as {scope:{enum:string[]}};
  assert.deepEqual(properties.scope.enum,["chat","project","global"]);
 }
 const calls: string[] = [];
 t.mock.method(globalThis,"fetch",async (url: unknown) => {
  calls.push(String(url));
  return Response.json({error:"Global memory disabled"},{status:403});
 });
 for (const name of ["context_search","context_profile","context_remember"]) {
  calls.length = 0;
  const result = await gateway.dispatchGatewayTool(name,{query:"profile",fact_id:"x",text:"x"},{
   auditCall:false,context:{chatId:"test",jobId:"job",userId:owner,mode:"agent",runtimeMode:"full-access"},
  });
  assert.equal((result as {isError?:boolean}).isError,true);
  assert.equal(calls.length,1);
  assert.match(calls[0],/mcp-memory/);
 }
});

test("enabled global policy allows hub access and forwards the signed run context", async (t) => {
 const gateway = await import("../packages/mcp-gateway/src/dispatch/gateway-core.mjs");
 const calls: Array<{url:string;init:RequestInit}> = [];
 t.mock.method(globalThis,"fetch",async (url: unknown,init:RequestInit) => {
  calls.push({url:String(url),init});
  return Response.json(calls.length===1?{scope:"global"}:{profile:"Allowed"});
 });
 const result = await gateway.dispatchGatewayTool("context_profile",{},{
  auditCall:false,context:{chatId:"scoped-chat",jobId:"leased-job",userId:owner,runtimeMode:"full-access"},
 });
 assert.notEqual((result as {isError?:boolean}).isError,true);
 assert.equal(calls.length,2);
 assert.match(calls[0].url,/mcp-memory/);
 assert.equal((calls[0].init.headers as Record<string,string>)["X-AI-Chat-Id"],"scoped-chat");
 assert.equal((calls[0].init.headers as Record<string,string>)["X-AI-Chat-Job-Id"],"leased-job");
 assert.deepEqual(JSON.parse(String(calls[0].init.body)),{action:"access",scope:"global"});
 assert.match(calls[1].url,/v1\/profile/);
});
test("gateway memory writes preserve the chosen scope through transport", async (t) => {
 const gateway = await import("../packages/mcp-gateway/src/dispatch/gateway-core.mjs");
 let payload: Record<string,unknown> = {};
 t.mock.method(globalThis,"fetch",async (_url: unknown,init:RequestInit) => {
  payload=JSON.parse(String(init.body));
  return Response.json({scope:payload.scope,memory:{id:"created"}});
 });
 const result = await gateway.dispatchGatewayTool("add_memory",{scope:"global",content:"Account fact"},{
  auditCall:false,context:{chatId:"scoped-chat",jobId:"leased-job",userId:owner,runtimeMode:"full-access"},
 });
 assert.notEqual((result as {isError?:boolean}).isError,true);
 assert.deepEqual(payload,{scope:"global",content:"Account fact",action:"add"});
});


test("one save tool routes all three scopes and returns the same available choices for every action", async (t) => {
 const {chat} = fixture();
 for (const scope of ["chat", "project", "global"] as const) {
  const expected = ["chat", "project", "global"];
  const content = {chat:"Draft uses a ceramic illustration", project:"Use granite for the demo palette", global:"Owner prefers audio calls on Tuesdays"}[scope];
  const saved = await call(chat.id, {action:"add", scope, content});
  assert.equal(saved.status, 200);
  assert.equal(saved.body.status, "created");
  assert.equal(saved.body.scope, scope);
  assert.deepEqual(saved.body.availableScopes, expected);
  const id = saved.body.memory.id;
  for (const action of ["access", "list", "edit", "delete"]) {
   const result = await call(chat.id, {action, scope, id, content:`Updated ${scope} fact`});
   assert.equal(result.status, 200, `${scope}/${action}`);
   assert.equal(result.body.scope, scope);
   assert.deepEqual(result.body.availableScopes, expected, `${scope}/${action}`);
  }
 }
 const gateway = await import("../packages/mcp-gateway/src/dispatch/gateway-core.mjs");
 const saves = gateway.tools.filter((tool: {name:string}) => /^(add|save|create)_(?:(chat|project|global)_)?memory$/.test(tool.name));
 assert.deepEqual(saves.map((tool: {name:string}) => tool.name), ["add_memory"]);
 const calls: Record<string, unknown>[] = [];
 t.mock.method(globalThis, "fetch", async (_url: unknown, init:RequestInit) => {
  const payload = JSON.parse(String(init.body)); calls.push(payload);
  return Response.json({scope:payload.scope, memory:{id:"saved"}});
 });
 for (const scope of ["chat", "project", "global"]) {
  const result = await gateway.dispatchGatewayTool("add_memory", {scope,content:"Scoped transport"}, {
   auditCall:false, context:{chatId:chat.id,jobId:"leased-job",userId:owner,runtimeMode:"full-access"},
  });
  assert.notEqual((result as {isError?:boolean}).isError, true);
  assert.deepEqual(calls.at(-1), {scope, content:"Scoped transport", action:"add"});
 }
});

test("scope choices respect ordinary chats, project policy and Incognito consistently", async () => {
 const contract = await import("../shared/contracts/memory-scopes.mjs");
 assert.deepEqual(contract.MEMORY_SCOPES, ["chat", "project", "global"]);
 assert.deepEqual(contract.availableMemoryScopes(), ["chat", "global"]);
 assert.deepEqual(contract.availableMemoryScopes({hasProject:true}), ["chat", "project", "global"]);
 assert.deepEqual(contract.availableMemoryScopes({hasProject:true,includeGlobal:false}), ["chat", "project"]);
 assert.deepEqual(contract.availableMemoryScopes({hasProject:true,incognito:true}), []);
 for (const invalid of ["agent", "workspace", "all", null, {}, 1]) assert.equal(contract.isMemoryScope(invalid), false);
 const ordinary = m[0].createChat("Ordinary scope choices", undefined, owner);
 for (const scope of ["chat", "global"]) {
  const result = await call(ordinary.id, {action:"access",scope});
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.availableScopes, ["chat", "global"]);
 }
 const {chat} = fixture("project_only");
 for (const scope of ["chat", "project"]) {
  const result = await call(chat.id, {action:"access",scope});
  assert.equal(result.status, 200);
  assert.deepEqual(result.body.availableScopes, ["chat", "project"]);
 }
 assert.equal((await call(chat.id, {action:"add",scope:"global",content:"Blocked"})).status,403);
});

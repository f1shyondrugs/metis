import assert from "node:assert/strict";
import {mkdtempSync,rmSync} from "node:fs";
import os from "node:os";
import path from "node:path";
import test,{before,after} from "node:test";
import type {ModelParamSelection} from "../lib/model-params";
import {createChatRefreshQueue} from "../lib/chat-refresh-queue";
const root=mkdtempSync(path.join(os.tmpdir(),"metis-chat-model-settings-"));
Object.assign(process.env,{CHAT_DATA_DIR:root,CHAT_DB_PATH:path.join(root,"chat.sqlite"),AI_CHAT_ROOT:root,AGENT_CWD:root,AI_CHAT_INSTALL_DIR:path.resolve(import.meta.dirname,".."),CHAT_PASSWORD:"",METIS_AI_BOOTSTRAP_PASSWORD:"",CHAT_LEGACY_HEADER_AUTH:"false"});
for(const key of ["AI_CHAT_JOB_ID","AI_CHAT_WORKER_ID","AI_CHAT_JOB_LEASE_TOKEN"])delete process.env[key];
const loaded=Promise.all([import("../lib/auth"),import("../lib/db-store"),import("../lib/db-jobs"),import("../lib/sqlite"),import("../app/api/chats/route"),import("../app/api/chats/[id]/route"),import("../app/api/preferences/route"),import("../lib/chat-submit"),import("../app/api/runs/route"),import("../lib/projects"),import("../lib/project-sharing")]);
let modules:Awaited<typeof loaded>,owner:string,member:string,cookie:string,memberCookie:string,strangerCookie:string,modelId:string;
const high:ModelParamSelection[]=[{id:"effort",value:"high"},{id:"context",value:"128k"},{id:"fast",value:"false"},{id:"custom-provider-parameter",value:"A"}];
const ultra:ModelParamSelection[]=[{id:"effort",value:"ultra"},{id:"context",value:"256k"},{id:"fast",value:"true"},{id:"custom-provider-parameter",value:"B"}];
const request=(url:string,method="GET",body?:unknown,session=cookie)=>new Request("http://fixture"+url,{method,headers:{...(session?{cookie:session}:{}),"content-type":"application/json"},...(body===undefined?{}:{body:JSON.stringify(body)})});
const params=(id:string)=>({params:Promise.resolve({id})});
async function create(title:string,modelParams:ModelParamSelection[],projectId?:string){const response=await modules[4].POST(request("/api/chats","POST",{title,modelId,modelParams,...(projectId?{projectId}:{})}));assert.equal(response.status,201);return(await response.json()).chat;}
async function read(id:string,session=cookie){const response=await modules[5].GET(request("/api/chats/"+id,"GET",undefined,session),params(id));assert.equal(response.status,200);return(await response.json()).chat;}
async function patch(id:string,modelParams:ModelParamSelection[],session=cookie){const response=await modules[5].PATCH(request("/api/chats/"+id,"PATCH",{modelParams},session),params(id));assert.equal(response.status,200);return(await response.json()).chat;}
before(async()=>{modules=await loaded;const[auth,,,sqlite]=modules;const a=auth.createUser("chat-settings-owner","synthetic-password"),b=auth.createUser("chat-settings-member","synthetic-password"),c=auth.createUser("chat-settings-stranger","synthetic-password");owner=a.id;member=b.id;cookie="ai_chat_auth="+auth.authenticateUser(a.username,"synthetic-password")!.token;memberCookie="ai_chat_auth="+auth.authenticateUser(b.username,"synthetic-password")!.token;strangerCookie="ai_chat_auth="+auth.authenticateUser(c.username,"synthetic-password")!.token;const connection="fixture-connection";sqlite.getDatabase().prepare("INSERT INTO provider_connections(id,owner_id,provider_key,slug,label,auth_type,config,enabled,created_at,updated_at) VALUES (?, ?, 'openai', 'fixture', 'Fixture', 'api_key', '{}', 1, datetime('now'), datetime('now'))").run(connection,owner);sqlite.getDatabase().prepare("INSERT INTO provider_models(connection_id,canonical_id,display_name,capabilities,discovered_at) VALUES (?, 'fixture-model', 'Fixture model', '{}', datetime('now'))").run(connection);modelId=(await import("../lib/providers/types")).modelKey("openai","fixture-model",connection);});
after(()=>{modules[3].getDatabase().close();rmSync(root,{recursive:true,force:true});});
test("two chats with the same model keep complete independent parameters despite global defaults and reload",async()=>{const a=await create("Chat A",high),b=await create("Chat B",high);await patch(b.id,ultra);const preferences=await modules[6].PATCH(request("/api/preferences","PATCH",{modelId,modelParams:ultra,modelParamsByModel:{[modelId]:ultra}}));assert.equal(preferences.status,200);for(let repeat=0;repeat<2;repeat++){modules[1].clearStoreCaches();assert.deepEqual((await read(a.id)).modelParams,high);assert.deepEqual((await read(b.id)).modelParams,ultra);}const response=await modules[5].GET(request("/api/chats/"+a.id,"GET",undefined,strangerCookie),params(a.id));assert.equal(response.status,404);const foreignPatch=await modules[5].PATCH(request("/api/chats/"+a.id,"PATCH",{modelParams:ultra},strangerCookie),params(a.id));assert.equal(foreignPatch.status,404);assert.deepEqual((await read(a.id)).modelParams,high);});
test("a second session catches up to a model and effort saved during its in-flight read", async () => {
  const browserB = "ai_chat_auth=" + modules[0].authenticateUser("chat-settings-owner","synthetic-password")!.token;
  assert.notEqual(browserB, cookie);
  const chat = await create("Two browsers", high);
  const url = "http://fixture/api/chats/" + chat.id + "?messageLimit=10&messageOffset=0";
  const get = (session: string, etag?: string) => modules[5].GET(
    new Request(url, {headers: {cookie: session, ...(etag ? {"If-None-Match": etag} : {})}}),
    params(chat.id),
  );
  const connection = "fixture-connection";
  modules[3].getDatabase().prepare("INSERT INTO provider_models(connection_id,canonical_id,display_name,capabilities,discovered_at) VALUES (?, 'second-model', 'Second model', '{}', datetime('now'))").run(connection);
  const nextModel = (await import("../lib/providers/types")).modelKey("openai","second-model",connection);
  const nextParams = [{id: "effort", value: "ultra"}];
  const refresh = createChatRefreshQueue();
  const {latestChatSyncEventId,listChatSyncEvents} = await import("../lib/chat-sync");
  const cursor = latestChatSyncEventId(owner);
  let release!: () => void;
  const delayed = new Promise<void>(resolve => { release = resolve; });
  let captured!: () => void;
  const responseCaptured = new Promise<void>(resolve => { captured = resolve; });
  let etag: string | undefined;
  const applied: Array<{id: string; options: ModelParamSelection[]}> = [];
  const readFromB = async (pause = false) => {
    const response = await get(browserB, etag);
    assert.equal(response.status, 200);
    if (pause) { captured(); await delayed; }
    const saved = (await response.json()).chat;
    etag = response.headers.get("etag")!;
    assert.equal(saved.updatedAt, chat.updatedAt, "model metadata must not reorder the sidebar");
    applied.push({id: saved.modelId, options: saved.modelParams});
  };

  const opening = refresh(chat.id, () => readFromB(true));
  await Promise.race([responseCaptured, opening]);
  try {
    const patch = await modules[5].PATCH(request("/api/chats/"+chat.id,"PATCH",{modelId: nextModel, modelParams: nextParams}),params(chat.id));
    assert.equal(patch.status, 200);
    const updates = listChatSyncEvents(owner,cursor);
    assert.ok(updates.some(event => event.chatId === chat.id && event.kind === "updated"));
    for (const event of updates.filter(event => event.chatId === chat.id)) {
      await refresh(event.chatId, () => readFromB()); // Deliver the committed update mid-read.
    }
    await refresh(chat.id, () => readFromB()); // A burst still needs just one catch-up.
    assert.deepEqual(applied, []);
  } finally {
    release();
  }
  await opening;
  assert.deepEqual(applied, [{id: modelId, options: high}, {id: nextModel, options: nextParams}]);
  assert.equal((await get(browserB, etag)).status, 304);
  assert.equal((await get(strangerCookie, etag)).status, 404);
});

test("conditional chat reads never reuse another shared-project member's model projection", async () => {
  const project = modules[9].createProject({ownerId:owner,name:"Conditional settings project"});
  const invitation = modules[10].inviteProjectMember(project.id,owner,"chat-settings-member");
  modules[10].respondProjectInvitation(invitation.id,member,"accept");
  const chat = await create("Personal options",high,project.id);
  await patch(chat.id,ultra,memberCookie);
  const url = "http://fixture/api/chats/" + chat.id;
  const ownerResponse = await modules[5].GET(request("/api/chats/"+chat.id),params(chat.id));
  assert.equal(ownerResponse.status, 200);
  assert.deepEqual((await ownerResponse.json()).chat.modelParams,high);
  const etag = ownerResponse.headers.get("etag")!;
  const memberResponse = await modules[5].GET(new Request(url,{headers:{cookie:memberCookie,"If-None-Match":etag}}),params(chat.id));
  assert.equal(memberResponse.status, 200);
  assert.notEqual(memberResponse.headers.get("etag"),etag);
  assert.deepEqual((await memberResponse.json()).chat.modelParams,ultra);
});

test("an explicit empty parameter set survives create and PATCH instead of becoming global inheritance",async()=>{const a=await create("Defaults only",[]);assert.ok(Object.hasOwn(a,"modelParams"));assert.deepEqual(a.modelParams,[]);modules[1].clearStoreCaches();assert.deepEqual((await read(a.id)).modelParams,[]);await patch(a.id,high);await patch(a.id,[]);modules[1].clearStoreCaches();assert.deepEqual((await read(a.id)).modelParams,[]);assert.deepEqual(modules[1].getGlobalModelSettings(owner).modelParams,ultra);});
test("submissions capture each chat parameter set independently for jobs",async()=>{const a=await create("Run A",high),b=await create("Run B",ultra);const responseA=await modules[7].submitChat(request("/api/chat","POST",{chatId:a.id,message:"Run A",modelId,modelParams:(await read(a.id)).modelParams}));assert.equal(responseA.status,202);const responseB=await modules[8].POST(request("/api/runs","POST",{chatId:b.id,message:"Run B",modelId,modelParams:(await read(b.id)).modelParams}));assert.equal(responseB.status,202);const jobA=modules[2].getJob((await responseA.json()).jobId)!;const jobB=(await responseB.json()).job;assert.deepEqual(jobA.modelParams,high);assert.deepEqual(jobB.modelParams,ultra);assert.equal(jobA.chatId,a.id);assert.equal(jobB.chatId,b.id);modules[2].updateJob(jobA.id,{status:"completed"});modules[2].updateJob(jobB.id,{status:"completed"});});
test("an explicit queued default selection does not inherit later chat parameters",async()=>{const chat=await create("Queued defaults",[]);const response=await modules[7].submitChat(request("/api/chat","POST",{chatId:chat.id,message:"Use defaults",modelId,modelParams:[]}));assert.equal(response.status,202);const job=modules[2].getJob((await response.json()).jobId)!;assert.deepEqual(job.modelParams,[]);await patch(chat.id,ultra);const current=modules[1].getChat(chat.id,owner)!;const {effectiveModelParams}=await import("../lib/providers/adapters/provider-support");assert.deepEqual(effectiveModelParams(current,job),[]);const {modelParams:_params,...legacyJob}=job;assert.deepEqual(effectiveModelParams(current,legacyJob),ultra);modules[2].updateJob(job.id,{status:"completed"});});
test("a parameters-only PATCH requests a handoff for the active model without changing other chats", async () => {
  const chat = await create("Live reasoning", high);
  const job = modules[2].enqueueJob({ chatId: chat.id, userId: owner, modelId, modelParams: high, message: "Continue work" });
  modules[2].updateJob(job.id, { status: "running" });
  await patch(chat.id, ultra);
  const active = modules[2].getJob(job.id)!;
  assert.equal(active.pendingModelId, modelId);
  assert.deepEqual(active.pendingModelParams, ultra);
  assert.deepEqual(active.modelParams, high);
  await patch(chat.id, high);
  assert.equal(modules[2].getJob(job.id)?.pendingModelId, undefined);
  modules[2].updateJob(job.id, { status: "completed" });
});
test("shared-project chat parameters remain both chat-specific and personal to each member",async()=>{const project=modules[9].createProject({ownerId:owner,name:"Settings project"});const invitation=modules[10].inviteProjectMember(project.id,owner,"chat-settings-member");modules[10].respondProjectInvitation(invitation.id,member,"accept");const a=await create("Project A",high,project.id),b=await create("Project B",ultra,project.id);await patch(a.id,ultra,memberCookie);assert.deepEqual((await read(a.id,cookie)).modelParams,high);assert.deepEqual((await read(a.id,memberCookie)).modelParams,ultra);assert.deepEqual((await read(b.id,cookie)).modelParams,ultra);assert.equal((await read(b.id,memberCookie)).modelParams,undefined);const foreign=await modules[5].GET(request("/api/chats/"+a.id,"GET",undefined,strangerCookie),params(a.id));assert.equal(foreign.status,404);});

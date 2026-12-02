import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";

const root = mkdtempSync(path.join(os.tmpdir(), "metis-side-question-"));
Object.assign(process.env, { AI_CHAT_ROOT:root, CHAT_DATA_DIR:root, CHAT_DB_PATH:path.join(root,"chat.sqlite"), AGENT_CWD:root, CHAT_PASSWORD:"", METIS_AI_BOOTSTRAP_PASSWORD:"" });
const fixtures = Promise.all([import("../server/auth/auth"), import("../server/db/db-store"), import("../server/db/sqlite"), import("../server/db/db-jobs"), import("../server/providers/model-access"), import("../app/api/chats/[id]/side-question/route")]);
after(async () => { (await fixtures)[2].getDatabase().close(); rmSync(root, { recursive:true, force:true }); });
const proxyModelId = "side-question-fixture";
function request(token: string | undefined, requestId: string, question: string, headers: Record<string,string> = {}) {
  return new Request("http://localhost/api/chats/fixture/side-question", {
    method:"POST",headers:{"Content-Type":"application/json",...(token?{cookie:"ai_chat_auth="+token}:{}),...headers},
    body:JSON.stringify({requestId,question}),
  });
}

test("side question uses the active model and snapshots a bounded transcript without altering the parent job or draft", async () => {
  const [auth,store,,jobs,access,route] = await fixtures;
  const owner = auth.createUser("side-owner", "fixture-password");
  const token = auth.authenticateUser("side-owner", "fixture-password")!.token;
  access.ensureAllModelAccess(owner.id);
  const source = store.createChat("Parent",undefined,owner.id,{id:proxyModelId});
  store.saveChat({...source,sessionState:{input:"Keep this draft",goal:"Keep the original goal"},runStatus:"running",messages:[
    {id:"m1",role:"assistant",content:"Snapshot context",createdAt:source.createdAt},
    {id:"m2",role:"system",content:"Do not copy unshown instructions",createdAt:source.createdAt},
  ]});
  const parentJob = jobs.enqueueJob({chatId:source.id,userId:owner.id,message:"Actual parent run",modelId:proxyModelId});
  const before = store.getChat(source.id, owner.id);
  const api = (id:string,question:string) => route.POST(request(token,id,question),{params:Promise.resolve({id:source.id})});
  const requestId = randomUUID();
  const accepted = await api(requestId,"What does the context mean?");
  const side = await accepted.json();
  assert.equal(accepted.status,202, JSON.stringify(side));
  assert.notEqual(side.chatId,source.id);
  const sideChat = store.getChat(side.chatId, owner.id)!;
  assert.equal(sideChat.runtimeMode,"approval-required");
  assert.equal(sideChat.sessionState?.modeId,"ask");
  assert.equal(sideChat.sessionState?.goal,undefined);
  assert.deepEqual(sideChat.messages.map(x=>x.content), ["Snapshot context","What does the context mean?"]);
  assert.equal(jobs.getJob(side.jobId)?.modeId,"ask");
  assert.equal(jobs.getJob(side.jobId)?.modelId,proxyModelId);
  assert.equal(jobs.getJob(side.jobId)?.parentJobId,undefined);
  assert.equal(jobs.getActiveParentJob(source.id)?.id,parentJob.id);
  assert.deepEqual(store.getChat(source.id,owner.id),before);
  assert.deepEqual(await (await api(requestId,"What does the context mean?")).json(),side);
  assert.equal((await api(requestId,"Different input")).status,409);
  assert.equal(store.listChatsForUser(owner.id).length,2);
});

test("side question refuses cross-site, foreign, incognito and inactive chats without copying", async () => {
  const [auth,store,,,,route] = await fixtures;
  const a = auth.createUser("side-a","fixture-password"), b = auth.createUser("side-b","fixture-password");
  const token = (n:string)=>auth.authenticateUser(n,"fixture-password")!.token;
  const parent = store.createChat("Parent",undefined,a.id);
  const privateDraft = store.createChat("Incognito",undefined,a.id,undefined,{incognito:true});
  const call = (id:string,t?:string,extra?:Record<string,string>) =>
    route.POST(request(t,randomUUID(),"Question?",extra),{params:Promise.resolve({id})});
  assert.equal((await call(parent.id)).status,401);
  assert.equal((await call(parent.id,token("side-b"))).status,404);
  assert.equal((await call(privateDraft.id,token("side-a"))).status,404);
  assert.equal((await call(parent.id,token("side-a"),{"sec-fetch-site":"cross-site"})).status,403);
  assert.equal((await call(parent.id,token("side-a"))).status,409);
  assert.equal(store.listChatsForUser(a.id).length,1);
  assert.equal(store.listChatsForUser(b.id).length,0);
});

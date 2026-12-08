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
function request(token: string | undefined, requestId: string, question: string, headers: Record<string,string> = {}, jobId="test-job") {
  return new Request("http://localhost/api/chats/fixture/side-question", {
    method:"POST",headers:{"Content-Type":"application/json",...(token?{cookie:"ai_chat_auth="+token}:{}),...headers},
    body:JSON.stringify({requestId,question,jobId,anchor:{assistantMessageId:"working-reply",cursor:{partIndex:2,textOffset:5,ignored:"not stored"}}}),
  });
}

test("inline /btw is one transcript message; no new chat, job, mode or queue change", async () => {
  const [auth,store,sqlite,jobs,,route] = await fixtures;
  const owner=auth.createUser("inline-owner","fixture-password"), token=auth.createUserSession(owner.id).token;
  const source=store.createChat("Main task",undefined,owner.id,{id:proxyModelId});
  store.updateChat(source.id,{sessionState:{input:"Preserved draft",goal:"Original goal"}},owner.id);
  const initial=jobs.enqueueJob({chatId:source.id,userId:owner.id,message:"Original task",modeId:"agent"});
  const lease=jobs.claimNextJob({workerId:"owner-worker"})!;
  assert.equal(lease.id,initial.id);
  jobs.appendRunEvent(lease.id,source.id,owner.id,"assistantId",{messageId:"working-reply"});
  const before=jobs.getJob(lease.id), key=randomUUID();
  const post=(id:string,text:string,job=lease.id)=>route.POST(request(token,id,text,{},job),{params:Promise.resolve({id:source.id})});
  const response=await post(key,"Which version?");
  const receipt=await response.json();
  assert.equal(response.status,202,JSON.stringify(receipt)); assert.equal(receipt.chatId,source.id); assert.equal(receipt.jobId,lease.id);
  assert.equal(receipt.message.btwReplyId,"working-reply"); assert.equal(receipt.message.content,"/btw Which version?");
  assert.deepEqual(await (await post(key,"Which version?")).json(),receipt);
  assert.equal((await post(key,"Changed")).status,409);
  assert.equal((await post(randomUUID(),"Too late","different-run")).status,409);
  const main=store.getChat(source.id,owner.id)!;
  assert.deepEqual(main.messages.find(m=>m.id===receipt.message.id)?.btwCursor,{partIndex:2,textOffset:5});
  assert.equal(main.messages.filter(m=>m.id===receipt.message.id).length,1); assert.equal(main.queuedMessages?.length??0,0);
  assert.equal(main.sessionState?.input,"Preserved draft"); assert.equal(main.sessionState?.goal,"Original goal");
  assert.equal(store.listChatsForUser(owner.id).length,1); assert.deepEqual(jobs.getJob(lease.id),before);
  jobs.cancelAgentJob(lease.id,owner.id);
  assert.deepEqual(await (await post(key,"Which version?")).json(),receipt);
  assert.equal(sqlite.getDatabase().prepare("SELECT COUNT(*) AS n FROM jobs WHERE chat_id=?").get(source.id)?.n,1);
  assert.equal((await post(randomUUID(),"Cancelled")).status,409);
  const share=store.updateChatShare(source.id,{active:true},owner.id)!.share!;
  const publicView=store.getChatByShareId(share.id);
  assert.equal(publicView.status,"ok");
  assert.ok(!JSON.stringify(publicView).includes("Which version?"));
  assert.ok(!JSON.stringify(publicView).includes(receipt.message.id));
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

test("late /btw resumes the same job after a natural finish and gets a reply with no manual resend",async t=>{
  const [auth,store,sqlite,jobs,access,route]=await fixtures;
  const [providers,adapter,runner]=await Promise.all([import("../server/providers/provider-connections"),import("../server/providers/adapters/ai-sdk"),import("../server/providers/runner")]);
  const owner=auth.createUser("late-inline-owner","fixture-password"); access.ensureAllModelAccess(owner.id);
  const connection=providers.upsertProviderConnection(owner.id,{providerKey:"ollama",slug:"btw",label:"Fixture",authType:"local",baseUrl:"http://127.0.0.1:1"})!;
  providers.saveProviderModels(connection.id,[{id:"fixture",displayName:"Fixture"}]);
  const modelId="ollama:"+connection.id+":fixture";
  const project=(await import("../server/projects/projects")).createProject({ownerId:owner.id,name:"Private fixture"});
  const chat=store.createChat("Main",undefined,owner.id,{id:modelId},{projectId:project.id});
  const input="Report the test result.", question="How many checks passed?",key=randomUUID();
  store.appendMessage(chat.id,{id:"task",role:"user",content:input},owner.id);
  const job=jobs.enqueueJob({chatId:chat.id,userId:owner.id,message:input,messageId:"task",modelId});
  const token=auth.createUserSession(owner.id).token;
  const post=()=>route.POST(request(token,key,question,{},job.id),{params:Promise.resolve({id:chat.id})});
  let calls=0;
  t.mock.method(adapter.aiSdkAdapter,"runTurn",async(ctx:import("../server/providers/adapters/provider-support").ProviderContext)=>{
    assert.equal(ctx.job.id,job.id);assert.equal(ctx.job.chatId,chat.id);
    if (++calls===1) {
      ctx.onText("The build passed.");
      assert.equal((await post()).status,202);
      assert.equal(jobs.getJob(job.id)?.status,"running");
    } else {
      assert.match(ctx.job.resumePrompt??"",/How many checks passed/);
      ctx.onText("Three checks passed.");
    }
    return {};
  });
  const first=jobs.claimNextJob({workerId:"btw-late-one"})!;
  await runner.runAlternativeProviderJob(first,store.getChat(chat.id,owner.id)!);
  assert.equal(jobs.getJob(job.id)?.status,"switching");
  jobs.requeueSwitchingJob(job.id);
  const next=jobs.claimNextJob({workerId:"btw-late-two"})!;
  assert.equal(next.id,first.id);
  await runner.runAlternativeProviderJob(next,store.getChat(chat.id,owner.id)!);
  assert.equal(jobs.getJob(job.id)?.status,"completed"); assert.equal(calls,2);
  const transcript=store.getChat(chat.id,owner.id)!.messages;
  assert.equal(transcript.filter(m=>m.role==="user").length,2);
  assert.equal(transcript.at(-1)?.content,"Three checks passed.");
  assert.equal(store.listChatsForUser(owner.id).length,1);
  assert.equal(sqlite.getDatabase().prepare("SELECT COUNT(*) AS n FROM jobs WHERE chat_id=?").get(chat.id)?.n,1);
  assert.equal((await post()).status,202,"lost acknowledgment is recoverable after completion");
});

test("inline timeline keeps multiple interjections before their specific reply, not unrelated replies",async()=>{
  const {orderInlineBtw}=await import("../features/chat/transcript/inline-btw-order");
  const m=(id:string,role:string,btwReplyId?:string)=>({id,role,btwReplyId});
  const ordered=orderInlineBtw([m("one","assistant"),m("working","assistant"),m("q1","user","working"),m("q2","user","working"),m("late","assistant")]);
  assert.deepEqual(ordered.map(x=>x.id),["one","q1","q2","working","late"]);assert.deepEqual(orderInlineBtw(ordered),ordered);
});

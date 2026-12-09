import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";

const root = mkdtempSync(path.join(os.tmpdir(), "metis-side-question-"));
Object.assign(process.env, { AI_CHAT_ROOT:root, CHAT_DATA_DIR:root, CHAT_DB_PATH:path.join(root,"chat.sqlite"), AGENT_CWD:root, CHAT_PASSWORD:"", METIS_AI_BOOTSTRAP_PASSWORD:"" });
const fixtures = Promise.all([import("../server/auth/auth"), import("../server/db/db-store"), import("../server/db/sqlite"), import("../server/db/db-jobs"), import("../server/providers/model-access"), import("../app/api/chats/[id]/side-question/route")]);
after(async () => { (await fixtures)[2].getDatabase().close(); rmSync(root, { recursive:true, force:true }); });
const proxyModelId = "side-question-fixture";
function request(token: string | undefined, requestId: string, question: string, headers: Record<string,string> = {}, jobId="test-job", uploadIds?: string[]) {
  return new Request("http://localhost/api/chats/fixture/side-question", {
    method:"POST",headers:{"Content-Type":"application/json",...(token?{cookie:"ai_chat_auth="+token}:{}),...headers},
    body:JSON.stringify({requestId,question,jobId,uploadIds,anchor:{assistantMessageId:"working-reply",cursor:{partIndex:2,textOffset:5,ignored:"not stored"}}}),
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
  const uploads = await import("../server/workspaces/file-upload-store");
  const pixel = await (await import("sharp")).default({create:{width:2,height:1,channels:3,background:"#ff0000"}}).png().toBuffer();
  const upload = uploads.createUpload(owner.id,{name:"sample.png",mimeType:"image/png",size:pixel.length});
  const stranger = auth.createUser("upload-stranger","fixture-password");
  const foreign = uploads.createUpload(stranger.id,{name:"private.txt",mimeType:"text/plain",size:1});
  await uploads.appendUpload(stranger.id,foreign.id,0,new Response("x").body);
  uploads.completeUpload(stranger.id,foreign.id);
  const post=(ids=[upload.id])=>route.POST(request(token,key,question,{},job.id,ids),{params:Promise.resolve({id:chat.id})});
  let calls=0;
  t.mock.method(adapter.aiSdkAdapter,"runTurn",async(ctx:import("../server/providers/adapters/provider-support").ProviderContext)=>{
    assert.equal(ctx.job.id,job.id);assert.equal(ctx.job.chatId,chat.id);
    if (++calls===1) {
      ctx.onText("The build passed.");
      assert.equal((await post([foreign.id])).status,400);
      assert.equal((await post()).status,400,"incomplete upload");
      assert.equal(store.getChat(chat.id,owner.id)!.messages.some(m=>m.id.startsWith("btw:")),false);
      await uploads.appendUpload(owner.id,upload.id,0,new Response(new Uint8Array(pixel)).body);
      uploads.completeUpload(owner.id,upload.id);
      assert.equal((await post()).status,202);
      assert.equal((await post([])).status,409,"same request with changed attachments");
      assert.equal((await post()).status,202);
      assert.equal(jobs.getJob(job.id)?.status,"running");
    } else {
      assert.match(ctx.job.resumePrompt??"",/How many checks passed/);
      assert.ok(ctx.job.resumePrompt?.includes(upload.id));
      const message = store.getChat(chat.id,owner.id)!.messages.find(m=>m.content==="/btw "+question)!;
      assert.deepEqual(message.attachments?.map(a=>a.id),[upload.id]);
      const { inspectAttachmentImage } = await import("../server/chats/inspect-image");
      const result = await inspectAttachmentImage(chat.id,owner.id,message.attachments!,upload.id);
      assert.equal(result.content[1].type,"image");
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

test("async upload loses eligibility on job replacement; concurrent replays retain only the winning snapshot", async () => {
  const [auth,store,sqlite,jobs]=await fixtures;
  const {insertInlineBtw}=await import("../server/chats/chat-side-question");
  const files=await import("../server/workspaces/file-upload-store");
  const {chatUploadDir}=await import("../server/chats/uploads");
  const owner=auth.createUser("btw-copy-race","fixture-password").id;
  const chat=store.createChat("Copy race",undefined,owner);
  const start=()=>jobs.enqueueJob({chatId:chat.id,userId:owner,message:"Task"});
  const old=start();
  const upload=files.createUpload(owner,{name:"race.txt",mimeType:"text/plain",size:1});
  await files.appendUpload(owner,upload.id,0,new Response("r").body);
  files.completeUpload(owner,upload.id);
  const key=randomUUID();
  const send=(job:string)=>insertInlineBtw(chat.id,owner,job,key,"",undefined,[upload.id]);
  const pending=send(old.id);
  // No await: replace the job while the actual async snapshot is outstanding.
  jobs.cancelAgentJob(old.id,owner);
  const next=start();
  assert.equal((await pending).status,"not_running");
  const dir=chatUploadDir(chat.id,owner);
  assert.deepEqual(readdirSync(dir),[]);
  assert.equal(store.getChat(chat.id,owner)!.messages.filter(m=>m.id.startsWith("btw:")).length,0);
  const [a,b]=await Promise.all([send(next.id),send(next.id)]);
  assert.equal(a.status,"accepted"); assert.equal(b.status,"accepted"); assert.deepEqual(a.message,b.message);
  assert.deepEqual(readdirSync(dir),[a.message!.attachments![0].storedName]);
  assert.equal(sqlite.getDatabase().prepare("SELECT COUNT(*) AS n FROM run_context_notes WHERE job_id=?").get(next.id)?.n,1);
  jobs.cancelAgentJob(next.id,owner);
});

test("real composer send retains completed upload after lost receipt, retries once with and without text",async t=>{
  const [auth,store,,jobs,,route]=await fixtures;
  const {createChatSubmit}=await import("../features/chat/run/chat-submit");
  const files=await import("../server/workspaces/file-upload-store");
  const owner=auth.createUser("btw-composer","fixture-password").id,token=auth.createUserSession(owner).token;
  class Textarea { constructor(public value:string) {} }
  Object.defineProperty(globalThis,"HTMLTextAreaElement",{value:Textarea,configurable:true});
  t.after(()=>Reflect.deleteProperty(globalThis,"HTMLTextAreaElement"));
  for (const question of ["Look at this",""]) {
    const chat=store.createChat("Composer",undefined,owner);
    const job=jobs.enqueueJob({chatId:chat.id,userId:owner,message:"Original"});
    const upload=files.createUpload(owner,{name:"hello.txt",mimeType:"text/plain",size:5});
    await files.appendUpload(owner,upload.id,0,new Response("hello").body);
    const selected={id:"chip",file:{name:"hello.txt",type:"text/plain",size:5},uploaded:files.completeUpload(owner,upload.id)};
    const draft=new Textarea(question?"/btw "+question:"/btw");
    const pendingFilesRef={current:[selected]};
    let messages:import("../shared/contracts/chat-client").Msg[]=[];
    const requests:string[]=[];
    let discoveries=0;
    const fetch=t.mock.method(globalThis,"fetch",async(url:string,init:RequestInit)=>{
      if(url.startsWith("/api/runs?")) { discoveries++; return Response.json({job:{id:job.id}}); }
      assert.equal(url,"/api/chats/"+chat.id+"/side-question");
      requests.push(String(init.body));
      const response=await route.POST(new Request("http://localhost"+url,{...init,headers:{"content-type":"application/json",cookie:"ai_chat_auth="+token}}),{params:Promise.resolve({id:chat.id})});
      if(requests.length===1) throw Error("Lost receipt");
      return response;
    });
    const {send}=createChatSubmit({
      messages,activeChatId:chat.id,activeChatIdRef:{current:chat.id},textareaRef:{current:draft},input:draft.value,
      chainSelectionBusyRef:{current:false},sendInFlightKeysRef:{current:new Set()},pendingFilesRef,
      runtimeRef:{current:new Map()},sideQuestionRequest:{current:null},restoredAttachments:[],references:[],referenceText:"",
      setSlashMenu:()=>{},setComposerSyncNonce:()=>{},setInputGuarded:(value:string)=>{draft.value=value;},
      setPendingFiles:(fn:(v:typeof selected[])=>typeof selected[])=>{pendingFilesRef.current=fn(pendingFilesRef.current);},
      setMessages:(fn:(v:typeof messages)=>typeof messages)=>{messages=fn(messages);}
    } as unknown as Parameters<typeof createChatSubmit>[0]);
    const original=draft.value;
    await send();
    assert.equal(draft.value,original);assert.deepEqual(pendingFilesRef.current,[selected]);assert.equal(messages.length,0);
    await send();
    assert.equal(discoveries,1);assert.equal(requests.length,2);assert.equal(requests[0],requests[1]);
    assert.deepEqual(JSON.parse(requests[0]).uploadIds,[upload.id]);assert.equal(JSON.parse(requests[0]).question,question);
    assert.equal(draft.value,"");assert.equal(pendingFilesRef.current.length,0);assert.equal(messages.length,1);
    const saved=store.getChat(chat.id,owner)!.messages.filter(m=>m.id.startsWith("btw:"));
    assert.deepEqual(saved.map(m=>[m.content,m.attachments?.[0].id]),[[original,upload.id]]);
    fetch.mock.restore();jobs.cancelAgentJob(job.id,owner);
  }
});

test("inline timeline keeps multiple interjections before their specific reply, not unrelated replies",async()=>{
  const {orderInlineBtw}=await import("../features/chat/transcript/inline-btw-order");
  const m=(id:string,role:string,btwReplyId?:string)=>({id,role,btwReplyId});
  const ordered=orderInlineBtw([m("one","assistant"),m("working","assistant"),m("q1","user","working"),m("q2","user","working"),m("late","assistant")]);
  assert.deepEqual(ordered.map(x=>x.id),["one","q1","q2","working","late"]);assert.deepEqual(orderInlineBtw(ordered),ordered);
});

test("in a shared project any member may /btw into a run another member started; the sender is shown", async () => {
  const [auth,store,sqlite,jobs,,route] = await fixtures;
  const [{createProject},runs,context] = await Promise.all([import("../server/projects/projects"),import("../app/api/runs/route"),import("../server/chats/run-context")]);
  const starter=auth.createUser("shared-starter","fixture-password"), member=auth.createUser("shared-member","fixture-password"),
    outsider=auth.createUser("shared-outsider","fixture-password");
  const token=(id:string)=>auth.createUserSession(id).token;
  const project=createProject({ownerId:starter.id,name:"Shared fixture"});
  sqlite.getDatabase().prepare("INSERT INTO project_members(project_id,user_id,created_at) VALUES(?,?,?)").run(project.id,member.id,new Date().toISOString());
  const chat=store.createChat("Team task",undefined,starter.id,{id:proxyModelId},{projectId:project.id});
  const queued=jobs.enqueueJob({chatId:chat.id,userId:starter.id,message:"Starter's task",modeId:"agent"});
  const lease=jobs.claimNextJob({workerId:"shared-worker"})!;
  assert.equal(lease.id,queued.id);
  jobs.appendRunEvent(lease.id,chat.id,starter.id,"assistantId",{messageId:"working-reply"});
  // The member's composer finds the starter's run (id and status only).
  const status=await runs.GET(new Request(`http://localhost/api/runs?chatId=${chat.id}&status=1&btw=1`,{headers:{cookie:"ai_chat_auth="+token(member.id)}}));
  assert.deepEqual((await status.json()).job,{id:lease.id,status:lease.status});
  const outsiderStatus=await runs.GET(new Request(`http://localhost/api/runs?chatId=${chat.id}&status=1&btw=1`,{headers:{cookie:"ai_chat_auth="+token(outsider.id)}}));
  assert.equal(outsiderStatus.status,404);
  const post=(t:string,text:string)=>route.POST(request(t,randomUUID(),text,{},lease.id),{params:Promise.resolve({id:chat.id})});
  const response=await post(token(member.id),"Also cover the edge case");
  const receipt=await response.json();
  assert.equal(response.status,202,JSON.stringify(receipt));
  assert.equal(receipt.message.authorId,member.id);
  assert.equal(receipt.message.authorName,"shared-member");
  assert.equal(receipt.message.btwReplyId,"working-reply");
  assert.equal((await post(token(outsider.id),"Not a member")).status,404);
  // The starter's agent receives it with the sender's name.
  const row=sqlite.getDatabase().prepare("SELECT text FROM run_context_notes WHERE job_id=?").get(lease.id) as {text:string};
  assert.equal(row.text,"[From project member shared-member] Also cover the edge case");
  assert.equal(context.queueRunContext(chat.id,member.id,lease.id,randomUUID(),"Context note"),"queued");
  assert.equal(context.queueRunContext(chat.id,outsider.id,lease.id,randomUUID(),"Context note"),"not_found");
  // The starter's own /btw carries no member label for the agent.
  const ownReceipt=await (await post(token(starter.id),"Starter note")).json();
  assert.equal(ownReceipt.message.authorName,"shared-starter");
  const own=sqlite.getDatabase().prepare("SELECT text FROM run_context_notes WHERE job_id=? ORDER BY position DESC LIMIT 1").get(lease.id) as {text:string};
  assert.equal(own.text,"Starter note");
  jobs.cancelAgentJob(lease.id,starter.id);
});

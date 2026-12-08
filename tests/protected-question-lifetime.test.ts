import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {mkdtempSync,rmSync} from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import {SecureBrowserInputs} from "../server/workspaces/browser-secure-input";
type Page = Parameters<SecureBrowserInputs["prepare"]>[2];

test("a waiting website form renews only its original page and does not become reusable",async t=>{
  let now=Date.now(),url="https://login.test/signin",writes=0,visible=true;
  t.mock.method(Date,"now",()=>now);
  const field={isVisible:async()=>visible,evaluate:async()=>true,fill:async()=>{writes++;},dispose:async()=>{}};
  const candidate={isVisible:async()=>true,elementHandle:async()=>field};
  const frame={url:()=>url,locator:(s:string)=>({count:async()=>s.includes('type="password"')?1:0,all:async()=>s.includes('type="password"')?[candidate]:[]})};
  const context={},page={url:()=>url,isClosed:()=>false,context:()=>context,frames:()=>[frame]} as unknown as Page;
  const inputs=new SecureBrowserInputs(), {requestId}=await inputs.prepare("owner","chat",page);
  for(let i=0;i<24*60;i++){now+=60_000;inputs.renew("owner","chat",requestId,page);}
  assert.throws(()=>inputs.renew("other","chat",requestId,page));
  assert.throws(()=>inputs.renew("owner","chat",requestId,{...page} as Page));
  url="https://login.test/changed";await assert.rejects(inputs.fill("owner","chat",requestId,"synthetic"));
  url="https://login.test/signin";visible=false;await assert.rejects(inputs.fill("owner","chat",requestId,"synthetic"));
  assert.equal(writes,0);visible=true;
  await inputs.fill("owner","chat",requestId,"synthetic");assert.equal(writes,1);
  await assert.rejects(inputs.fill("owner","chat",requestId,"synthetic"));assert.equal(writes,1);
  const fresh=await inputs.prepare("owner","chat",page);
  now+=6*60_000;
  assert.equal(inputs.renew("owner","chat",fresh.requestId,page),false);
  await assert.rejects(inputs.fill("owner","chat",fresh.requestId,"synthetic"));
  assert.equal(writes,1);
});

test("delayed forms survive an inactive UI; cancellation during console recheck never releases a password",async t=>{
  const dir=mkdtempSync(path.join(os.tmpdir(),"metis-question-lifetime-"));
  Object.assign(process.env,{AI_CHAT_ROOT:dir,CHAT_DATA_DIR:dir,CHAT_DB_PATH:path.join(dir,"chat.sqlite"),METIS_PROTECTED_LOGIN_MODE:"trusted-root",METIS_NATIVE_ISOLATION:"0",METIS_BROWSER_LOGIN_SOCKET:path.join(dir,"engine.sock")});
  const [auth,store,jobs,questions,active,route]=await Promise.all([import("../server/auth/auth"),import("../server/db/db-store"),import("../server/db/db-jobs"),import("../server/db/db-questions"),import("../server/auth/active-protected-question"),import("../app/api/browser/secure-input/route")]);
  const owner=auth.createUser("wait-owner","fixture-only");
  const cookie="ai_chat_auth="+auth.authenticateUser(owner.username,"fixture-only")!.token;
  let renewal:((id:string)=>{status:string;requestId?:string})|undefined;
  let beforeFill=()=>{};const seen:string[]=[];
  const {ordinaryLogin}=await import("../server/workspaces/ordinary-login-adapter");
  // Exercise durable question ownership separately from the independently tested
  // page adapter. Website renewals are no longer routed to a second browser.
  t.mock.method(ordinaryLogin,"renew",async(user:string,_chat:string,id:string)=>{
    assert.equal(user,owner.id);seen.push("ordinary_renew");
    const result=renewal?.(id)??{status:"waiting",requestId:id};
    if(result.status==="disconnect")throw Error("temporary fixture outage");
    return result;
  });
  t.mock.method(ordinaryLogin,"fill",async(user:string,_chat:string,_id:string,_values:unknown,_persist:boolean,authorized:()=>boolean)=>{
    assert.equal(user,owner.id);assert(authorized());seen.push("ordinary_fill");
  });
  const answers=await import("../app/api/chat/answer/route");
  t.mock.method(ordinaryLogin,"status",()=>{seen.push("ordinary_status");return {filled:true,scope:"chat"};});
  t.mock.method(ordinaryLogin,"cancel",()=>{seen.push("ordinary_disposed");});
  const broker=http.createServer(async(req,res)=>{
    let raw="";for await(const chunk of req)raw+=chunk;
    const message=JSON.parse(raw);seen.push(message.operation);
    assert.equal(message.owner,owner.id);assert.equal(message.management,true);
    if(message.operation!=="fill"&&message.operation!=="console_fill")assert(!Object.hasOwn(message.input,"password"));
    if(message.operation==="fill")assert.equal(message.input.username,"optional-fixture");
    if(message.operation==="console_recheck")beforeFill();
    if(message.operation==="renew_input" && renewal){
      const reply=renewal(message.input.requestId);
      if(reply.status==="disconnect"){req.socket.destroy();return;}
      res.end(JSON.stringify(reply));return;
    }
    res.end(JSON.stringify(message.operation==="status"?{filled:true,scope:"chat"}:{status:"verified"}));
  });
  await new Promise<void>(resolve=>broker.listen(process.env.METIS_BROWSER_LOGIN_SOCKET,resolve));
  t.after(async()=>{await new Promise<void>(resolve=>broker.close(()=>resolve()));rmSync(dir,{recursive:true,force:true});});
  let now=Date.now();t.mock.method(Date,"now",()=>now);
  for(const kind of ["legacy","native-private","native-cancel","console"] as const){
    process.env.METIS_ORDINARY_BROWSER_MODE=kind==="legacy"?"legacy":"native-private";
    const chat=store.createChat("Fixture",undefined,owner.id),job=jobs.enqueueJob({chatId:chat.id,userId:owner.id,message:"fixture"});
    jobs.updateJob(job.id,{status:"running"});jobs.updateJob(job.id,{status:"waiting_input"});
    const secure={requestId:randomUUID(),origin:"fixture",expiresAt:null,...(kind==="console"?{kind}:kind==="native-private"||kind==="native-cancel"?{browserMode:"native-private" as const}:{})};
    const q=questions.createPendingQuestion({questions:[{key:"secure_login",type:"text",question:"Protected input"}]},chat.id,owner.id,{jobId:job.id,secureBrowserInput:secure});
    try{
      store.updateChat(chat.id,{pendingQuestion:{...q,secureBrowserInput:secure}},owner.id);
      now+=24*3600_000;
      await active.renewWaitingProtectedQuestions(); // newly started app: no original tool connection
      assert(!await active.renewActiveProtectedQuestion("other",q.questionId));
      const submit=()=>route.POST(new Request("https://metis.test/api/browser/secure-input",{method:"POST",headers:{cookie,origin:"https://metis.test","content-type":"application/json"},body:JSON.stringify({questionId:q.questionId,password:"synthetic-only",...(kind==="legacy"?{username:"optional-fixture"}:{})})}));
      if(kind==="console")beforeFill=()=>{jobs.updateJob(job.id,{status:"cancelled"});};
      const response=await submit();
      assert.equal(response.status,kind==="console"?409:200);
      if(kind==="console")questions.cancelQuestion(q.questionId,owner.id);
      else {
        const answered=await answers.POST(new Request("https://metis.test/api/chat/answer",{method:"POST",
          headers:{cookie,origin:"https://metis.test","content-type":"application/json"},
          body:JSON.stringify({questionId:q.questionId,version:q.version,cancelled:kind==="native-cancel"})}));
        assert.equal(answered.status,200);
      }
      await active.renewWaitingProtectedQuestions(); // no lease traffic for cancelled questions
      assert.equal((await submit()).status,409);
    }finally{q.stop();}
  }
  assert.deepEqual(seen,["renew_input","fill","status","ordinary_renew","ordinary_fill","ordinary_status","ordinary_disposed","ordinary_renew","ordinary_fill","ordinary_disposed","renew_input","console_recheck"]);
  const chat=store.createChat("Recovery",undefined,owner.id),job=jobs.enqueueJob({chatId:chat.id,userId:owner.id,message:"fixture"});
  jobs.updateJob(job.id,{status:"running"});jobs.updateJob(job.id,{status:"waiting_input"});
  const secure={requestId:randomUUID(),origin:"fixture",expiresAt:null,browserMode:"native-private" as const};
  const make=()=>questions.createPendingQuestion({questions:[{key:"secure_login",type:"text",question:"Protected input"}]},chat.id,owner.id,{jobId:job.id,secureBrowserInput:secure});
  const q=make(),replacement=make();
  try{
    const show=(item:typeof q)=>store.updateChat(chat.id,{pendingQuestion:{...item,secureBrowserInput:secure}},owner.id);
    show(q);
    renewal=()=>({status:"disconnect"});
    await active.renewWaitingProtectedQuestions();
    assert(active.activeProtectedQuestion(owner.id,q.questionId));
    renewal=()=>({status:"handle_lost",requestId:randomUUID()});
    await active.renewWaitingProtectedQuestions();
    assert(active.activeProtectedQuestion(owner.id,q.questionId));
    renewal=id=>{show(replacement);return {status:"handle_lost",requestId:id};};
    await active.renewActiveProtectedQuestion(owner.id,q.questionId);
    assert(active.activeProtectedQuestion(owner.id,replacement.questionId));
    assert.equal(questions.getPendingQuestion(q.questionId,owner.id)?.status,"waiting_for_user");
    renewal=id=>({status:"handle_lost",requestId:id});
    await active.renewWaitingProtectedQuestions();
    assert.equal(questions.getPendingQuestion(replacement.questionId,owner.id)?.status,"expired");
    assert.equal(jobs.getJob(job.id)?.status,"interrupted");
    assert(!store.getChatMetadata(chat.id,owner.id)?.pendingQuestion);
    assert(!active.activeProtectedQuestion(owner.id,replacement.questionId));
  }finally{q.stop();replacement.stop();}
});

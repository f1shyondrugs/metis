import {test} from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,rmSync} from "node:fs";import {tmpdir} from "node:os";import path from "node:path";
import {randomBytes} from "node:crypto";import http from "node:http";
import {SavedBrowserLogins} from "../services/browser-login/core";
import {OrdinaryLoginAdapter} from "../server/workspaces/ordinary-login-adapter";

test("ordinary app and vault communicate on one wire; only an active original field can consume the envelope",async t=>{
 const dir=mkdtempSync(path.join(tmpdir(),"ordinary-int-")),socket=path.join(dir,"fixture.sock");
 Object.assign(process.env,{METIS_PROTECTED_LOGIN_MODE:"trusted-root",METIS_NATIVE_ISOLATION:"0",METIS_BROWSER_LOGIN_SOCKET:socket});
 const core=new SavedBrowserLogins(randomBytes(32),":memory:"),responses:unknown[]=[];
 const broker=http.createServer(async(req,res)=>{
  try{assert.equal(req.url,"/ordinary");let data="";for await(const chunk of req)data+=chunk;const result=core.ordinaryAction(JSON.parse(data));responses.push(result);res.end(JSON.stringify(result));}
  catch{res.statusCode=403;res.end("{}");}
 });
 await new Promise<void>(resolve=>broker.listen(socket,resolve));
 t.after(async()=>{await core.close();await new Promise<void>(resolve=>broker.close(()=>resolve()));rmSync(dir,{recursive:true,force:true});});
 const canary="SYNTHETIC-only-73a",owner="owner",chat="chat",entered:string[]=[];
 let valid=true,attached=true,isCurrent=true,granted=true,locked=false;
 const lock=async<T>(fn:()=>Promise<T>)=>{assert(!locked);locked=true;try{return await fn();}finally{locked=false;}};
 const field={isVisible:async()=>attached,evaluate:async()=>attached,dispose:async()=>{},fill:async(v:string)=>{assert(locked);entered.push(v)}};
 const context={},frame={url:()=>"https://fixture.invalid/login",locator:()=>({count:async()=>1,all:async()=>[{isVisible:async()=>true,elementHandle:async()=>field}]})};
 const page={isClosed:()=>false,url:frame.url,context:()=>context,frames:()=>[frame],evaluateHandle:async()=>({evaluate:async()=>valid,dispose:async()=>{}})};
 const a=new OrdinaryLoginAdapter(),prep=()=>lock(()=>a.prepare(owner,chat,"browser-1",page as never,()=>isCurrent,{fields:["password"],replace:true},lock));
 for(const failure of ["document","field","tab","cancel","success"]){
   valid=attached=isCurrent=granted=true;
   const q=await prep();assert.equal(q.status,"input_required");const id=q.secureInput!.requestId;
   assert.equal(q.secureInput!.expiresAt,null);assert.equal(q.secureInput!.browserMode,"native-private");
   assert.equal((await a.renew(owner,chat,id)).status,"waiting");
   assert.equal((await a.renew("other",chat,id)).status,"handle_lost");
   if(failure==="document")valid=false;if(failure==="field")attached=false;if(failure==="tab")isCurrent=false;if(failure==="cancel")granted=false;
   const fill=()=>a.fill(owner,chat,id,{password:canary},true,()=>granted);
   if(failure==="success"){await fill();assert.equal(a.status(owner,chat,id).filled,true);await assert.rejects(fill());}
   else{await assert.rejects(fill());assert.equal(entered.length,0);}
   a.cancel(owner,chat,id);a.cancel(owner,chat,id);
   assert.equal((await a.renew(owner,chat,id)).status,"handle_lost");
 }
 const again=await lock(()=>a.prepare(owner,chat,"browser-1",page as never,()=>true,{fields:["password"]},lock));
 assert.equal(again.status,"filled_saved");
 const other=await lock(()=>a.prepare("other",chat,"browser-1",page as never,()=>true,{fields:["password"]},lock));
 assert.equal(other.status,"input_required");a.cancel("other",chat,other.secureInput!.requestId);
 assert.deepEqual(entered,[canary,canary]);assert(!JSON.stringify(responses).includes(canary));
});

/** Isolated operator/staging acceptance. Exercises actual Chromium, its private
 * transfer directory, real adapter/broker wire, and a synthetic HTTPS application.
 * Never point this program at a real vault. The only broker here is an in-memory
 * fixture behind a temporary socket. No external website or account is used. */
import assert from "node:assert/strict";
import test from "node:test";
import http from "node:http";
import {createHash,randomBytes,randomUUID} from "node:crypto";
import {mkdtempSync,readFileSync,rmSync,writeFileSync,mkdirSync} from "node:fs";
import path from "node:path";import os from "node:os";
import {nativeOrdinaryLaunch,confirmOrdinarySandbox} from "../server/workspaces/ordinary-native-launch";
import {OrdinaryLoginAdapter} from "../server/workspaces/ordinary-login-adapter";
import {SavedBrowserLogins} from "../services/browser-login/core";

test("native staging: one regular Page across protected fill, session-cookie redirect, upload and download", {timeout:90_000},async t=>{
  const dir=mkdtempSync(path.join(os.tmpdir(),"metis-normal-accept-"));
  const home=path.join(dir,"file-uploads");mkdirSync(home);const socket=path.join(dir,"fixture.sock");
  Object.assign(process.env,{METIS_PROTECTED_LOGIN_MODE:"trusted-root",METIS_NATIVE_ISOLATION:"0",METIS_BROWSER_LOGIN_SOCKET:socket});
  const vault=new SavedBrowserLogins(randomBytes(32),":memory:");
  const broker=http.createServer(async(req,res)=>{try{
    if(req.url!=="/ordinary")throw Error();let text="";for await(const chunk of req)text+=chunk;
    res.end(JSON.stringify(vault.ordinaryAction(JSON.parse(text))));
  }catch{res.statusCode=403;res.end("{}");}});
  await new Promise<void>(resolve=>broker.listen(socket,resolve));
  let launch:Awaited<ReturnType<typeof nativeOrdinaryLaunch>>|undefined;
  t.after(async()=>{try{await launch?.context.close();}finally{await launch?.dispose();await vault.close();await new Promise<void>(r=>broker.close(()=>r()));rmSync(dir,{recursive:true,force:true});}});
  launch=await nativeOrdinaryLaunch("--metis-browser-launch="+randomUUID(),{width:780,height:560},home);
  await confirmOrdinarySandbox(launch.context);
  const context=launch.context,page=await context.newPage(), origin="https://metis-acceptance.invalid";
  const nonce=randomUUID(), secret=randomUUID(), cookie=randomUUID(), file=Buffer.from("Synthetic authenticated document "+nonce);
  let received=false;
  await context.route("**/*",async route=>{
    const req=route.request(),u=new URL(req.url());
    if(u.origin!==origin)return route.abort();
    const authenticated=(await req.allHeaders()).cookie?.split("; ").includes("session="+cookie);
    if(u.pathname==="/login")return route.fulfill({contentType:"text/html",body:'<form method="post" action="/submit"><input type=password name=password><button id=go>Sign in</button></form><a id=file href=/file>Document</a>'});
    if(u.pathname==="/submit"&&req.method()==="POST"&&new URLSearchParams(req.postData()??"").get("password")===secret)
      return route.fulfill({status:303,headers:{location:origin+"/inbox","set-cookie":"session="+cookie+"; HttpOnly; Secure; SameSite=Strict; Path=/"}});
    if(!authenticated)return route.fulfill({status:403,body:"Denied"});
    if(u.pathname==="/inbox")return route.fulfill({contentType:"text/html",body:'<h1>Inbox</h1><a id=file href=/file>Document</a><input type=file id=upload>'});
    if(u.pathname==="/file")return route.fulfill({contentType:"application/octet-stream",headers:{"content-disposition":"attachment; filename=document.bin"},body:file});
    return route.fulfill({status:404,body:"Not found"});
  });
  await page.goto(origin+"/login");
  assert.equal(await page.evaluate(()=>fetch("/file").then(r=>r.status)),403);
  await page.evaluate(v=>sessionStorage.setItem("fixture",v),nonce);const initial=page;
  const adapter=new OrdinaryLoginAdapter(), lock=async<T>(fn:()=>Promise<T>)=>fn();
  const prepared=await adapter.prepare("fixture","chat","browser-1",page,()=>page===initial&&!page.isClosed(),{fields:["password"]},lock);
  assert(prepared.secureInput);await adapter.fill("fixture","chat",prepared.secureInput.requestId,{password:secret},false,()=>true);
  await Promise.all([page.waitForURL(origin+"/inbox"),page.locator("#go").click()]);
  assert.equal(page,initial);assert.equal(page.context(),context);assert.equal(await page.evaluate(()=>sessionStorage.getItem("fixture")),nonce);
  const [download]=await Promise.all([page.waitForEvent("download"),page.locator("#file").click()]);
  const source=await download.path();assert(source);
  const out=path.join(dir,"verified.bin");await launch.transfers.save(source,out,undefined,true);
  assert.equal(createHash("sha256").update(readFileSync(out)).digest("hex"),createHash("sha256").update(file).digest("hex"));
  const upload=path.join(home,"upload.txt");writeFileSync(upload,"synthetic "+nonce);
  // Files are staged from operator-approved fixture data only.
  const selected=await launch.transfers.stage(upload,true);
  await page.locator("#upload").setInputFiles(selected);
  received=await page.locator("#upload").evaluate(async(el,n)=>(await (el as HTMLInputElement).files![0].text())==="synthetic "+n,nonce);
  assert(received);adapter.cancel("fixture","chat",prepared.secureInput.requestId);
  console.log("NATIVE_SAME_TAB_AUTH_UPLOAD_DOWNLOAD_OK");
});

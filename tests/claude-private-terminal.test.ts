import test from "node:test";
import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { EventEmitter } from "node:events";
import { ClaudeTerminalSessions } from "../server/providers/claude-code/terminal-sessions";
import { privateTerminalOrigin, boundedTerminalBody } from "../server/providers/claude-code/terminal-request";
import { claudeTerminalPage } from "../server/providers/claude-code/terminal-page";
import { launchClaudeCli } from "../features/settings/providers/claude-cli-launch";

function fake() {
  const ee=new EventEmitter();
  let stopped=0;
  return Object.assign(ee, {stdin:new PassThrough(),stdout:new PassThrough(),stderr:new PassThrough(),kill:()=>{stopped++;return true;},getStops:()=>stopped});
}
test("private terminal rotates its ticket, binds owner and connection, and never starts on GET",async()=>{
  const pool=new ClaudeTerminalSessions(5000,5000,2), key=pool.issue("alice","one")!;
  assert.ok(key);assert.equal(pool.issue("alice","two"),null);
  const c=fake(), ac=new AbortController();
  const spawn=()=>c as any;
  assert.equal(pool.open("bob","one",key,spawn,ac.signal),null);
  assert.equal(pool.open("alice","two",key,spawn,ac.signal),null);
  const live=pool.open("alice","one",key,spawn,ac.signal)!;
  assert.ok(live);assert.notEqual(live.key,key);
  assert.equal(pool.open("alice","one",key,spawn,ac.signal),null);
  assert.equal(pool.input("bob","one",live.key,"no"),false);
  assert.equal(pool.input("alice","two",live.key,"no"),false);
  assert.equal(pool.input("alice","one",key,"no"),false);
  assert.equal(pool.input("alice","one",live.key,"synthetic\r"),true);
  assert.equal(c.stdin.read().toString(),"synthetic\r");
  c.stdout.write("CLI fixture prompt");const reader=live.stream.getReader();
  assert.equal(Buffer.from((await reader.read()).value!).toString(),"CLI fixture prompt");
  await reader.cancel();
  assert.equal(c.getStops(),1);assert.equal(pool.close("alice","one",live.key),false);
  assert.ok(pool.issue("alice","two"));
});
test("abandoned ticket expires and a disconnected or expired stream closes its process",async()=>{
  const pool=new ClaudeTerminalSessions(15,35,1), delay=(ms:number)=>new Promise(r=>setTimeout(r,ms));
  const expired=pool.issue("one","x")!;
  await delay(30);assert.equal(pool.open("one","x",expired,()=>fake() as any,new AbortController().signal),null);
  for(const abort of [true,false]){
    const c=fake(), ctrl=new AbortController(),t=pool.issue("two","x")!;
    const live=pool.open("two","x",t,()=>c as any,ctrl.signal)!;
    if(abort)ctrl.abort();else await delay(60);
    assert.equal(c.getStops(),1);assert.equal(pool.input("two","x",live.key,"no"),false);
  }
});
test("prepared selector constructs only the fixed local terminal path, never a supplied URL",async()=>{
  const origin="https://metis.fixture.invalid", token="f".repeat(64), calls:string[]=[];
  const request:typeof fetch=async(_,opt)=>{calls.push(opt!.method!);return Response.json(opt!.method==="GET"?{prepared:true}:{ticket:token,url:"https://other.invalid"});};
  assert.deepEqual(await launchClaudeCli(async()=>"conn",new AbortController().signal,()=>null,origin,request),
    {kind:"manual",url:origin+"/api/providers/conn/claude-terminal#"+token});
  assert.deepEqual(calls,["GET","POST"]);
  const bad:typeof fetch=async(_,opt)=>Response.json(opt!.method==="GET"?{prepared:true}:{ticket:"../other#"+token});
  assert.equal((await launchClaudeCli(async()=>"conn",new AbortController().signal,()=>null,origin,bad)).kind,"error");
});
test("only exact secure origins can post and oversized streamed bodies are rejected",async()=>{
  for(const [url,origin,ok] of [["https://app.fixture.invalid","https://app.fixture.invalid",true],["https://app.fixture.invalid","https://foreign.fixture.invalid",false],["http://app.fixture.invalid","http://app.fixture.invalid",false],["http://127.0.0.1:3100","http://127.0.0.1:3100",true]] as const)
    assert.equal(privateTerminalOrigin(new Request(url,{headers:{origin}})),ok);
  assert.equal(privateTerminalOrigin(new Request("https://app.fixture.invalid")),false);
  const req=(s:string)=>new Request("https://app.fixture.invalid",{method:"POST",headers:{"content-type":"application/json"},body:s});
  assert.equal(await boundedTerminalBody(req("a".repeat(17000))),null);
  assert.deepEqual(await boundedTerminalBody(req('{"action":"open"}')),{action:"open"});
});
test("terminal display has an opaque CSP sandbox and no network; controller has no external content",async()=>{
  const outer=await claudeTerminalPage(false),frame=await claudeTerminalPage(true);
  assert.match(outer.headers.get("content-security-policy")!,/frame-ancestors 'none'/);
  assert.match(frame.headers.get("content-security-policy")!,/sandbox allow-scripts/);
  assert.doesNotMatch(frame.headers.get("content-security-policy")!,/allow-same-origin/);
  assert.match(frame.headers.get("content-security-policy")!,/connect-src 'none'/);
  assert.match(await outer.text(),/history.replaceState/);assert.match(await frame.text(),/registerOscHandler/);
});

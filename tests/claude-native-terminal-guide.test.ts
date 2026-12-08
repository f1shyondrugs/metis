import test from "node:test";
import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import { Terminal } from "@xterm/xterm";
import { terminalGuideJs } from "../server/providers/claude-code/terminal-guide";
import { claudeTerminalPage } from "../server/providers/claude-code/terminal-page";

const link = "https://signin.fixture.invalid/oauth/authorize?response_type=code&client_id=fixture&state=synthetic";
test("rendered xterm cells: chunk splits, soft wraps, ANSI, rewrite and cursor boundary", async () => {
  const scan = runInNewContext(terminalGuideJs+";renderedLink", {URL});
  const t = new Terminal({cols:32,rows:24});
  const write = (s:string)=>new Promise<void>(r=>t.write(s,r));
  try {
    await write("junk\r\x1b[2K\x1b[35m"+link.slice(0,-3));
    assert.equal(scan(t.buffer.active),"");
    await write(link.slice(-3)+"\x1b[0m");
    assert.equal(scan(t.buffer.active),"");
    await write("\r\nCode: ");
    assert.equal(scan(t.buffer.active),link);
    await write("\x1b[2J\x1b[H");
    assert.equal(scan(t.buffer.active),"");
    const compact="https://signin.fixture.invalid/oauth/authorize?"+"x".repeat(45);
    t.parser.registerOscHandler(8,()=>true);
    await write("\x1b]8;;"+compact+"\x07"+compact+"\x1b]8;;\x07\r\nPaste code:");
    assert.equal(scan(t.buffer.active),compact);
    await write("\x1b[2J\x1b[H");
    for(const bad of [link.replace("https:","http:"),link.replace("signin.","user@signin."),link+"%",link+"#fragment",link.replace("authorize","news")]){
      await write(bad+"\r\n");assert.equal(scan(t.buffer.active),"");
    }
  } finally {t.dispose();}
});

test("opaque display drops protocol replies but forwards a dispatched terminal key",async()=>{
  const html=await (await claudeTerminalPage(true)).text();
  const script=html.slice(html.lastIndexOf('<script nonce=')).replace(/^<script[^>]*>/,"").split("</script>")[0];
  const handlers=new Map<string,(e:any)=>void>(), out:any[]=[], parent={};
  let connect!:(e:any)=>void, data!:(s:string)=>void;
  const port={onmessage:null as any,postMessage:(v:any)=>out.push(v),close(){}};
  const display=class {
    options={};parser={registerOscHandler(){}};open(){} dispose(){}
    onData(fn:typeof data){data=fn;}
  };
  runInNewContext(script,{parent,URL,Terminal:display,Event:{NONE:0},setTimeout,
    document:{getElementById:()=>({addEventListener:(k:string,fn:any)=>handlers.set(k,fn)})},
    window:{addEventListener:(_:string,fn:typeof connect)=>{connect=fn;},removeEventListener(){}}});
  connect({source:parent,data:{type:"claude-terminal"},ports:[port]});
  port.onmessage({data:{type:"start"}});
  data("automatic reply"); assert.equal(out.length,0);
  const event={isTrusted:true,eventPhase:1};handlers.get("keydown")!(event);data("\\x1b[A");
  event.eventPhase=0;data("late automatic reply");
  assert.deepEqual(out.map(v=>v.input),["\\x1b[A"]);
});

test("private controller: copy requires a gesture; one pending submission, one CR, cleanup",async()=>{
  const page=await claudeTerminalPage(false);
  assert.match(page.headers.get("permissions-policy")!,/clipboard-read=\(\), clipboard-write=\(self\)/);
  assert.match((await claudeTerminalPage(true)).headers.get("permissions-policy")!,/clipboard-write=\(\)/);
  const html=await page.text();
  const script=html.match(/<script nonce="[^"]+">([\s\S]*?)<\/script>/)![1];
  const elements=new Map<string,any>(), calls:any[]=[];
  let load!:()=>Promise<void>, onEnd!:()=>void, acknowledge!:()=>void, copies=0;
  const frame={setAttribute(){},addEventListener(_:string,cb:typeof load){load=cb;},contentWindow:{postMessage(){}},remove(){}};
  const get=(id:string)=>{if(!elements.has(id))elements.set(id,{disabled:true,value:"",append(){},focus(){},select(){}});return elements.get(id);};
  const port={onmessage:null as any,postMessage(){},close(){}};
  const tick=()=>new Promise(r=>setImmediate(r));
  const key="b".repeat(64);
  runInNewContext(script,{URL,isSecureContext:true,location:{hash:"#"+ "a".repeat(64),pathname:"/bound"},
    history:{replaceState(){}},AbortController,MessageChannel:class{port1=port;port2={};},
    window:{addEventListener(){}},navigator:{clipboard:{writeText:async(s:string)=>{assert.equal(s,link);copies++;}}},document:{getElementById:get,createElement:()=>frame},
    async fetch(path:string,opts:any){
      assert.equal(path,"/bound");const body=JSON.parse(opts.body);calls.push(body);
      if(body.action==="open")return {ok:true,headers:{get:()=>key},body:{getReader:()=>({read:()=>new Promise(r=>{onEnd=()=>r({done:true});})})}};
      if(body.action==="input")await new Promise<void>(r=>{acknowledge=r;});return {ok:true};
    }});
  const started=load();await tick();
  port.onmessage({data:{type:"guide",url:link}});assert.equal(get("signin-url").value,link);
  get("copy-link").onclick({isTrusted:false});assert.equal(copies,0);
  get("copy-link").onclick({isTrusted:true});assert.equal(copies,1);
  const event={preventDefault(){},isTrusted:true}, code=get("signin-code"), form=get("code-form");
  code.value="bad\rvalue";code.oninput();await form.onsubmit(event);assert.equal(calls.length,1);
  code.value="synthetic#fixture";code.oninput();const first=form.onsubmit(event);await form.onsubmit(event);
  await tick();assert.equal(code.value,"");assert.equal(code.disabled,true);
  assert.deepEqual(calls.filter(c=>c.action==="input"),[{action:"input",key,input:"synthetic#fixture\r"}]);
  code.value="unsent";onEnd();await started;acknowledge();await first;
  assert.equal(code.value,"");assert.equal(code.disabled,true);assert.equal(get("signin-url").value,"");
  assert.equal(get("send-code").disabled,true);assert.equal(calls.filter(c=>c.action==="close").length,1);
});

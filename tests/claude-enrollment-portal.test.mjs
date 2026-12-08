import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

test("private portal: finished OAuth links only, explicit copy and submission, teardown", async () => {
  const elements = new Map(), events = {}, sent = [], copied = [], osc = [];
  function element() { return {value:"", children:[], hidden:false, addEventListener(name,fn){this[name]=fn}, focus(){}, select(){}, setAttribute(){},
    append(node){this.children.push(node)},replaceChildren(){this.children=[]}} }
  function get(id){ if(!elements.has(id))elements.set(id,element()); return elements.get(id) }
  let lines = [], terminal;
  class Terminal {
    parser = {registerOscHandler(n){osc.push(n)}};
    options = {};
    buffer = {active:{baseY:0,get cursorY(){return lines.length-1},get length(){return lines.length}, getLine(i){
      return {isWrapped:!!lines[i][1],translateToString:()=>lines[i][0]};
    }}};
    constructor(){terminal=this} open(){} focus(){} onData(fn){this.input=fn;return {dispose(){}}}
    write(_, cb){cb()} dispose(){this.disposed=true}
  }
  class WebSocket {
    static OPEN = 1; readyState = 1;
    addEventListener(name,fn){events[name]=fn}
    send(bytes){sent.push(new TextDecoder().decode(bytes))}
  }
  get("screen").hidden=true;
  const root = "../services/claude-cli-enrollment/site-terminal/";
  const html = readFileSync(new URL(root+"index.html",import.meta.url),"utf8");
  assert.match(html,/type="password" id="code" maxlength="1024"/);
  runInNewContext(readFileSync(new URL(root+"portal.js",import.meta.url),"utf8"), {
    navigator:{clipboard:{writeText:async s=>{copied.push(s)}}},document:{querySelector:s=>get(s.slice(1)),getElementById:get},
    Terminal,WebSocket,ArrayBuffer,Uint8Array,TextEncoder,URL,location:{hash:"#"+ "a".repeat(64),href:"https://portal.invalid/"},
    history:{replaceState(){}},window:{addEventListener(){}},setTimeout,Event:{NONE:0}
  });
  events.open();
  const refresh = () => events.message({data:new ArrayBuffer(1)});
  lines=[["❯ 1. First"],["  2. Second"]];refresh();
  assert.deepEqual(sent,[]);
  const url="https://provider.invalid/oauth/authorize?response_type=code&client_id=test&state=synthetic";
  for(const candidate of [url.replace("https:", "http:"), url.replace("authorize","help"), url+"#",url+"#frag",
    url.replace("//","//user@"),url.replace("//","//@"),url.replace("=code","=token"),url.replace("client_id=","missing="), url.replace("state=","other=")]) {
    lines=[[candidate],[""]];refresh();assert.equal(get("address").value,"");
  }
  const compact="https://signin.fixture.invalid/oauth/authorize?"+"x".repeat(45);
  lines=[[compact],["Paste code:"]];refresh();assert.equal(get("address").value,compact);
  lines=[[url]];refresh();assert.equal(get("address").value,"");
  lines=[[url.slice(0,40)],[url.slice(40),true]];refresh();assert.equal(get("address").value,"");
  lines.push([""]);refresh();assert.equal(get("address").value,url);
  get("copy").onclick({isTrusted:false});assert.deepEqual(copied,[]);
  get("copy").onclick({isTrusted:true});assert.deepEqual(copied,[url]);
  lines=[["replacement prompt"],[""]];refresh();assert.equal(get("address").value,"");assert.equal(get("copy").disabled,true);
  assert.deepEqual(osc,[52,8]);
  const form = get("entry"), field = get("code"), event = {isTrusted:true,preventDefault(){}};
  for(const s of ["bad\nline","x".repeat(1025),"synthetic-code"]){field.value=s;form.onsubmit(event)}
  form.onsubmit(event);
  assert.equal(field.value,"");
  terminal.input("hidden");
  get("toggle").onclick();terminal.input("protocol reply");get("screen").keydown({isTrusted:true,eventPhase:1});terminal.input("k");
  assert.deepEqual(sent,["synthetic-code\r","k"]);
  lines=[[url],[""]];refresh();field.value="unsent";
  events.close();refresh();assert.equal(terminal.disposed,true);assert.equal(field.value,"");assert.equal(field.disabled,true);assert.equal(get("address").value,"");
});

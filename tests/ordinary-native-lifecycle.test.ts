import { test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { chromium, type BrowserContext } from "playwright";

class FixtureContext extends EventEmitter {
  open = new Set<FixturePage>();
  closed = false;
  pages() { return [...this.open]; }
  async route() {}
  async newPage() {
    const page = new FixturePage(this);
    this.open.add(page); this.emit("page",page); return page;
  }
  async close() {
    if (this.closed) return;
    this.closed = true;
    await Promise.all(this.pages().map(p => p.close()));
    this.emit("close");
  }
}
class FixturePage extends EventEmitter {
  constructor(private parent:FixtureContext) { super(); }
  url() { return "about:blank"; }
  context() { return this.parent; }
  isClosed() { return !this.parent.open.has(this); }
  async goto() {}
  async title() { return ""; }
  viewportSize() { return {width:1280,height:800}; }
  locator() { return {allTextContents:async () => ["Namespace Sandbox Yes","Seccomp-BPF sandbox Yes"]}; }
  async close() { this.parent.open.delete(this); this.emit("close"); }
}

test("private normal tabs share only within one chat; closing one chat retires just its resources", {skip:process.platform !== "linux" || process.getuid?.() !== 0}, async t => {
  const fixture = await fs.mkdtemp(path.join(os.tmpdir(),"ordinary-native-test-"));
  Object.assign(process.env,{CHAT_DATA_DIR:fixture,CHAT_DB_PATH:path.join(fixture,"db"),AGENT_CWD:fixture,
    AI_CHAT_ROOT:fixture,METIS_ORDINARY_BROWSER_MODE:"native-private",METIS_BROWSER_MAX_CONTEXTS:"4"});
  t.after(() => fs.rm(fixture,{recursive:true,force:true}));
  // Mock only immutable operator files and Chromium. Namespace/pipe behavior is
  // exercised separately in the native fixture. No live profiles or browser.
  const realLstat=fs.lstat.bind(fs);
  t.mock.method(fs,"lstat",async (name:string,...args:[]) => {
    if (name.startsWith("/opt/metis-ordinary-browser")) {
      return {uid:0,mode:0o755,isFile:()=>name.endsWith(".py"),isDirectory:()=>!name.endsWith(".py")};
    }
    return realLstat(name,...args);
  });
  const launched:FixtureContext[]=[];
  let rejectNext = false;
  t.mock.method(chromium,"launchPersistentContext",async (profile:string,opts:{chromiumSandbox:boolean}) => {
    assert.equal(profile,""); assert.equal(opts.chromiumSandbox,true);
    if (rejectNext) throw Error("synthetic native startup failure");
    const context=new FixtureContext(); launched.push(context); return context as unknown as BrowserContext;
  });
  const {performBrowserAction,closeBrowserSession}=await import("../server/workspaces/server-browser");
  const open=(chat:string) => performBrowserAction("owner",chat,{action:"new_tab",internalFast:true});
  t.after(async () => {await closeBrowserSession("owner","a"); await closeBrowserSession("owner","b");});
  await open("a"); await open("a"); await open("b");
  assert.deepEqual(launched.map(c=>c.pages().length),[2,1]);
  await closeBrowserSession("owner","a");
  assert.deepEqual(launched.map(c=>c.closed),[true,false]);
  await open("a");
  assert.equal(launched.length,3);
  assert.equal(launched[1].pages().length,1);
  await closeBrowserSession("owner","a");
  rejectNext=true;
  await assert.rejects(open("a"),/Browser action failed/); // public error is deliberately redacted
  rejectNext=false;
  await open("a"); // failed startup returned its tab/context reservations
  assert.deepEqual(launched.map(c=>c.closed),[true,false,true,false]);
  assert.equal(await fs.stat(path.join(fixture,"browser-profiles")).then(()=>true,()=>false),false);
});

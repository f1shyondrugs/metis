import assert from "node:assert/strict";
import { test, before, after } from "node:test";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "playwright";
import { BrowserBudget } from "../server/workspaces/browser-capacity";

const dir = mkdtempSync(join(tmpdir(), "metis-browser-lifecycle-"));
Object.assign(process.env, {
  CHAT_DATA_DIR:dir, CHAT_DB_PATH:join(dir,"chat.sqlite"), AGENT_CWD:dir, AI_CHAT_ROOT:dir,
  METIS_BROWSER_IDLE_MS:"1000", METIS_BROWSER_MAX_CONTEXTS:"2", METIS_BROWSER_MAX_TABS:"3",
  METIS_BROWSER_MAX_STARTS:"1",
});
let observedCookie = "";
const originServer = createServer((req,res) => {
  if(req.url === "/download") {
    res.setHeader("Content-Disposition", 'attachment; filename="fixture.txt"');
    res.write("slow ");
    void sleep(1300).then(()=>res.end("asset"));
    return;
  }
  observedCookie = req.headers.cookie ?? "";
  res.setHeader("Set-Cookie","lifecycle=confirmed; Max-Age=600; Path=/");
  res.setHeader("Content-Type","text/html");
  res.end('<title>Fixture</title><a href="/download">Download</a>');
});
let url: string;
type BrowserModule = typeof import("../server/workspaces/server-browser");
let captureBrowserFrame: BrowserModule["captureBrowserFrame"],
  cleanupBrowserSessions: BrowserModule["cleanupBrowserSessions"],
  closeBrowserSession: BrowserModule["closeBrowserSession"],
  performBrowserAction: BrowserModule["performBrowserAction"],
  setBrowserViewport: BrowserModule["setBrowserViewport"];
before(async () => {
  await new Promise<void>(resolve => originServer.listen(0,"127.0.0.1",resolve));
  url = `http://127.0.0.1:${(originServer.address() as {port:number}).port}/`;
  ({captureBrowserFrame,cleanupBrowserSessions,closeBrowserSession,performBrowserAction,setBrowserViewport}
    = await import("../server/workspaces/server-browser"));
});
const navigate = (owner:string,chat:string) => performBrowserAction(owner,chat,{action:"navigate",url,includeScreenshot:false});
after(async () => {
  for (const [owner,chat] of [["alice","a"],["alice","b"],["bob","a"],["recovery","a"]]) await closeBrowserSession(owner,chat).catch(()=>{});
  originServer.closeAllConnections();
  await new Promise<void>(resolve=>originServer.close(()=>resolve()));
  rmSync(dir,{recursive:true,force:true});
});

test("global admission reserves concurrent starts, tabs and PDF pressure before launching", async () => {
  const size = 1024**3;
  const ample = {totalBytes:8*size,availableBytes:6*size,constraints:[{limitBytes:3*size,usedBytes:size}]};
  const budget = new BrowserBudget(async () => ample);
  const routes = await Promise.allSettled(Array.from({length:15},()=>budget.reserve("context")));
  const winner = routes.find(x=>x.status==="fulfilled");
  assert(winner?.status==="fulfilled");
  assert.equal(routes.filter(x=>x.status==="fulfilled").length,1);
  await assert.rejects(budget.reserve("pdf"), {code:"browser_capacity"});
  winner.value.started();
  const pdf = await budget.reserve("pdf"); pdf.started();
  await assert.rejects(budget.reserve("pdf"), {code:"browser_capacity"});
  const tabs = await Promise.allSettled(Array.from({length:8},()=>budget.reserve("tab")));
  assert.equal(tabs.filter(x=>x.status==="fulfilled").length,3);
  for (const row of tabs) if(row.status==="fulfilled") row.value.release();
  pdf.release(); winner.value.release();
  ample.constraints[0].usedBytes = 2.8*size;
  await assert.rejects(budget.reserve("context"), {code:"browser_capacity"});
});

test("passive capture and viewport never launch or keep a context alive; reload keeps the profile", async t => {
  const launch = chromium.launchPersistentContext.bind(chromium);
  t.after(() => closeBrowserSession("alice","a"));
  let starts = 0;
  let closed = 0;
  t.mock.method(chromium, "launchPersistentContext", async (...args:Parameters<typeof launch>)=>{
    starts++;
    const context = await launch(...args);
    context.on("close",()=>closed++);
    return context;
  });
  assert.equal(await captureBrowserFrame("alice","a"),null);
  assert.equal(await setBrowserViewport("alice","a",880,620),null);
  assert.equal(starts,0);
  assert.equal((await navigate("alice","a")).title,"Fixture");
  for(let i=0;i<5;i++){
    await sleep(220);
    await setBrowserViewport("alice","a",880,620);
    const frame = await captureBrowserFrame("alice","a");
    assert.ok(frame && frame.data.length>0);
  }
  await cleanupBrowserSessions();
  assert.equal(closed,1);
  assert.equal(await captureBrowserFrame("alice","a"),null);
  assert.equal(starts,1);
  await assert.rejects(performBrowserAction("alice","a",{action:"scroll"}), {code:"browser_inactive"});
  observedCookie = "";
  await navigate("alice","a");
  assert.match(observedCookie, /lifecycle=confirmed/);
  await closeBrowserSession("alice","a");
  assert.equal(closed,2);
});

test("startup failure releases admission and a timed-out close cannot hand the same profile to a parallel start", {
  skip: process.platform !== "linux",
}, async t => {
  const launch = chromium.launchPersistentContext.bind(chromium);
  let attempts = 0;
  let hung = false, disconnected = false;
  t.mock.method(chromium, "launchPersistentContext", async(...args:Parameters<typeof launch>) => {
    attempts++;
    if(attempts===1) throw Error("synthetic start failure");
    const context = await launch(...args);
    if(attempts===2) {
      context.once("close",()=>{disconnected=true;});
      t.mock.method(context,"close",()=>{hung=true;return new Promise(()=>{});});
    }
    return context;
  });
  await assert.rejects(navigate("recovery","a"));
  await navigate("recovery","a");
  const closing = closeBrowserSession("recovery","a");
  while (!hung) await sleep(25);
  await navigate("bob","a");
  const parallel = navigate("recovery","a");
  await sleep(200);
  assert.equal(attempts,3,"the other profile is usable, but the closing profile is not reused");
  await closing;
  assert.equal((await parallel).title,"Fixture");
  assert.equal(disconnected,true,"the timed-out driver's physical browser was reaped");
  assert.ok(await captureBrowserFrame("bob","a"),"another owner's browser must survive");
  await closeBrowserSession("bob","a");
  await closeBrowserSession("recovery","a");
});

test("tab saturation does not launch a new empty owner profile", async t => {
  const launch = chromium.launchPersistentContext.bind(chromium);
  let starts = 0;
  t.mock.method(chromium, "launchPersistentContext", async (...args:Parameters<typeof launch>) => {
    starts++;
    return launch(...args);
  });
  t.after(() => closeBrowserSession("slots", "chat"));
  await navigate("slots", "chat");
  await performBrowserAction("slots","chat",{action:"new_tab",includeScreenshot:false});
  await performBrowserAction("slots","chat",{action:"new_tab",includeScreenshot:false});
  await assert.rejects(navigate("unopened","chat"), {code:"browser_capacity"});
  assert.equal(starts,1);
});

test("a slow download and its save survive idle cleanup; closing another chat preserves the owner context", async () => {
  await navigate("alice","a");
  await navigate("alice","b");
  await closeBrowserSession("alice","b");
  assert.ok(await captureBrowserFrame("alice","a"));
  const download = performBrowserAction("alice","a",{action:"download",selector:"a",downloadPath:dir,includeScreenshot:false});
  await sleep(1100);
  await cleanupBrowserSessions();
  const saved = await download;
  assert.equal(saved.downloadFilename,"fixture.txt");
  assert.equal(readFileSync(join(dir,"fixture.txt"),"utf8"),"slow asset");
  assert.ok(await captureBrowserFrame("alice","a"));
  await closeBrowserSession("alice","a");
});

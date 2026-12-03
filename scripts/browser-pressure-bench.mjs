import assert from "node:assert/strict";
import fs from "node:fs";
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";

const root = "/sandbox-src", out = "/io", data = out + "/instance";
const origin = "http://127.0.0.1:39170";
const pageMiB = Number(process.env.METIS_BENCH_PAGE_MIB || 160);
const contractsOnly = process.env.METIS_BENCH_MODE === "contracts";
assert(Number.isInteger(pageMiB) && pageMiB >= 4 && pageMiB <= 200);
assert(!fs.existsSync(data), "a fresh fixture directory is required");
for (const dir of ["home", "workspace", "mcp"]) fs.mkdirSync(data + "/" + dir, { recursive: true });
Object.assign(process.env, {
  HOME: data + "/home", NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1",
  NEXT_DIST_DIR: ".next-a", AI_CHAT_ROOT: root, AI_CHAT_SERVER_SOURCE_DIR: root,
  AI_CHAT_SKILL_ROOT: root, AI_CHAT_INSTALL_DIR: root, CHAT_DATA_DIR: data,
  CHAT_DB_PATH: data + "/chat.sqlite", AGENT_CWD: data + "/workspace",
  AI_CHAT_MCP_STATE_DIR: data + "/mcp", AI_CHAT_SECRETS_KEY: randomBytes(32).toString("hex"),
  AI_CHAT_INTERNAL_TOKEN: randomBytes(48).toString("hex"), AI_CHAT_INTERNAL_ORIGIN: origin,
  AI_CHAT_PUBLIC_URL: origin, PORT: "39170", AI_CHAT_HOST: "127.0.0.1",
});
process.chdir(root);
const load = async (name) => {
  const m = await import(root + "/server/" + name + ".ts");
  return { ...m.default, ...m };
};
const [auth, store, health] = await Promise.all([load("auth/auth"), load("db/db-store"), load("runtime/worker-health")]);
// Production worker is in a separate cgroup. Isolate the Web limit and keep
// its liveness dependency constant rather than including a second runtime.
health.writeWorkerHeartbeat();
const heartbeat = setInterval(health.writeWorkerHeartbeat, 4_000);
const { default: WebSocket } = await import(root + "/node_modules/ws/wrapper.mjs");
const accounts = Array.from({ length: 3 }, (_, i) => {
  const name = "fixture-" + i, password = randomBytes(30).toString("hex");
  const user = auth.createUser(name, password);
  const cookie = "ai_chat_auth=" + auth.authenticateUser(name, password).token;
  return { cookie, userId:user.id, ids: Array.from({ length: 3 }, (_, j) => store.createChat("Fixture " + j, undefined, user.id).id) };
});
if (contractsOnly) {
  const account = accounts[0];
  const chat = store.getChat(account.ids[0], account.userId);
  const ts = new Date().toISOString();
  chat.workspaces = [{ id:"fixture-plan", type:"plan", name:"Fixture PDF", content:"# Fixture", version:1, createdAt:ts, updatedAt:ts }];
  store.saveChat(chat);
}
const fixture = createServer((req, res) => {
  if (req.url === "/favicon.svg") {
    res.setHeader("Content-Type","image/svg+xml");
    res.end('<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="#326"/></svg>');
    return;
  }
  if (req.url === "/download") {
    res.setHeader("Content-Disposition", 'attachment; filename="fixture.txt"');
    res.end("synthetic download"); return;
  }
  res.setHeader("Content-Type","text/html");
  res.end('<title>Metis fixture</title><link rel="icon" href="/favicon.svg"><h1>Local synthetic fixture</h1><a href="/download">Download</a>' +
    '<script>const MiB=1024**2;const a=new Uint8Array('+pageMiB+'*MiB);for(let i=0;i<a.length;i+=4096)a[i]=i%255;window.fixtureData=a</script>' +
    '<p>Synthetic load</p>'.repeat(250));
});
await new Promise(r => fixture.listen(39171, "127.0.0.1", r));
const file = (name) => fs.readFileSync("/sys/fs/cgroup/" + name,"utf8").trim();
assert.equal(file("memory.max"), "4294967296");
assert.equal(file("memory.swap.max"), "0");
assert.equal(file("cpu.max"), "200000 100000");
for(let i=0;i<100 && !fs.existsSync(out+"/go");i++) await sleep(100);
assert.equal(file("memory.high"), "3221225472");
const log = fs.openSync(out + "/app.log","a");
const preload = "import fs from 'node:fs';let timer=setInterval(()=>fs.writeFileSync('/io/node-memory.json',JSON.stringify(process.memoryUsage())),500);timer.unref();";
const app = spawn(process.execPath, ["--import", "data:text/javascript," + encodeURIComponent(preload), "--import", "tsx", root+"/server.mjs"],
  { cwd: root, stdio: ["ignore", log, log] });
const snapshots = [], requests = [], browser = [], sockets = new Set(), previews = [];
let phase = "startup";
const kv = (s) => Object.fromEntries([...s.matchAll(/^(\w+) (\d+)$/gm)].map(([,k,v])=>[k,+v]));
const optional = (p) => { try { return fs.readFileSync(p,"utf8"); } catch { return ""; } };
function sample() {
  let chromePssKiB = 0, chromeProcesses = 0, browserRoots = 0, unreadablePss = 0;
  for (const pid of file("cgroup.procs").split(/\s+/)) {
    const comm = optional("/proc/"+pid+"/comm");
    if (!/^(chrome|chromium|headless_shell)\b/.test(comm)) continue;
    chromeProcesses++;
    const args = optional("/proc/"+pid+"/cmdline").split("\0");
    if (!args.some(a => a.startsWith("--type=")) && args.some(a => a.startsWith("--user-data-dir="))) browserRoots++;
    const pss = optional("/proc/"+pid+"/smaps_rollup").match(/^Pss:\s+(\d+)/m);
    if (pss) chromePssKiB += +pss[1]; else unreadablePss++;
  }
  let node; try { node = JSON.parse(fs.readFileSync(out+"/node-memory.json","utf8")); } catch {}
  snapshots.push({ phase, at: Date.now(), current: +file("memory.current"), events: kv(file("memory.events")),
    psi: file("memory.pressure"), pidsEvents: kv(file("pids.events")), node, chromeProcesses, browserRoots, chromePssKiB, unreadablePss });
  fs.appendFileSync(out+"/samples.ndjson", JSON.stringify(snapshots.at(-1))+"\n");
}
const sampleTimer = setInterval(sample,500);
async function request(path, account, body, track = false, timeout = 7_000) {
  const at = performance.now(), startedPhase = phase;
  let status, response;
  try {
    const r = await fetch(origin+path, { signal: AbortSignal.timeout(timeout), method: body ? "POST" : "GET",
      headers: { origin, ...(account && { cookie: account.cookie }), ...(body && { "content-type":"application/json" }) },
      body: body && JSON.stringify(body) });
    status = r.status;
    response = path.startsWith("/api/") ? await r.json() : (await r.text()).length;
  } catch (e) { status = e.name; }
  finally { if(track) requests.push({ phase: startedPhase, path: path.split("?")[0], status, ms: performance.now()-at }); }
  return { status, response };
}
async function action(account, chatId, name, extra = {}) {
  const at = performance.now();
  const r = await request("/api/browser", account, { chatId, action: name, ...extra }, false, 10_000);
  browser.push({ phase, name, status:r.status, ms:performance.now()-at,
    tabs:r.response?.tabs?.length, code:r.response?.code, error:r.response?.error });
  return r;
}
function preview(account, chatId, reconnect = false) {
  const ws = new WebSocket(origin.replace("http","ws") + "/api/browser/stream?chatId=" + chatId +
    "&frameAck=1&fps=2&width=960&height=720", { headers: { origin, cookie:account.cookie } });
  sockets.add(ws);
  const stats = { phase, reconnect, frames:0, states:[], errors:0 };
  previews.push(stats);
  let sequence;
  ws.on("message",(value,binary) => {
    if(binary) {
      stats.frames++;
      if(ws.readyState===1 && sequence) ws.send(JSON.stringify({type:"frame_ack",sequence}));
    } else {
      const m=JSON.parse(value.toString());
      if(m.type==="frame") sequence=m.sequence;
      if(m.type==="session" || m.type==="error") stats.states.push(m.status || m.code || m.message);
    }
  });
  ws.on("error",()=>stats.errors++);
  ws.on("close",()=>sockets.delete(ws));
  return { ws, stats };
}
const close = () => { for(const s of sockets) s.terminate(); sockets.clear(); };
function step(name) { phase=name; sample(); console.log("PHASE",phase); }
async function traffic(ms) {
  const end = performance.now() + ms;
  await Promise.all(Array.from({length:3}, async (_,i) => {
    do {
      await Promise.all([request("/",accounts[i],undefined,true),request("/api/chats?limit=10",accounts[i],undefined,true),
        request("/api/status",accounts[i],undefined,true)]);
      await sleep(400);
    } while (performance.now()<end);
  }));
}
const percentile=(xs,p)=>xs.sort((a,b)=>a-b)[Math.max(0,Math.ceil(p*xs.length)-1)];
async function until(description, predicate, timeout = 9_000) {
  const deadline = performance.now() + timeout;
  while (performance.now() < deadline) {
    if (predicate()) return;
    await sleep(50);
  }
  throw new Error(description);
}
let failure, pdf;
try {
  let ready = false;
  for(let i=0;i<80;i++) {
    if((await request("/api/system/version",null,undefined,false,1200)).status===200){ready=true;break;}
    if(app.exitCode!==null) break;
    await sleep(250);
  }
  assert(ready, "test server did not start");
  for(const a of accounts) assert.equal((await request("/api/chats",a)).status,200);
  step("idle"); await traffic(3_000);
  if (contractsOnly) {
    const a=accounts[0], id=a.ids[0], nav={url:"http://127.0.0.1:39171/page"};
    step("expiration");
    let stream = preview(a,id);
    await until("first passive preview did not report inactivity",()=>stream.stats.states.includes("inactive"));
    sample();
    assert.equal(snapshots.at(-1).browserRoots,0);
    assert.equal((await action(a,id,"navigate",nav)).status,200);
    await until("preview did not wake after navigation",()=>stream.stats.frames>0);
    sample();
    assert.equal(snapshots.at(-1).browserRoots,1);
    const keepTrying = setInterval(()=>{
      close();
      stream=preview(a,id,true);
    },600);
    try {
      await until("reconnecting preview kept the browser alive",()=>snapshots.at(-1).browserRoots===0);
    } finally { clearInterval(keepTrying); }
    await until("preview did not report the expired session",()=>stream.stats.states.includes("inactive"));
    sample();
    assert.equal(snapshots.at(-1).chromeProcesses,0);
    assert.equal((await action(a,id,"scroll")).response.code,"browser_inactive");
    assert.equal((await action(a,id,"navigate",nav)).status,200);
    await until("explicit reopen did not resume the preview",()=>stream.stats.frames>0);
    close(); await action(a,id,"close"); await sleep(3_000);
    step("pdf");
    const pdfBody=JSON.stringify({chatId:id, workspaceId:"fixture-plan", name:"Fixture PDF",
      format:"pdf", content:"# Offline fixture\n\n" + "- A synthetic test paragraph and formatted example.\n".repeat(900)});
    const pdfResults=await Promise.all(Array.from({length:3},async()=>{
      const res=await fetch(origin+"/api/workspace-export",{signal:AbortSignal.timeout(45_000),
        method:"POST",headers:{origin,cookie:a.cookie,"content-type":"application/json"},body:pdfBody});
      const bytes=Buffer.from(await res.arrayBuffer());
      return { status:res.status, size:bytes.length, pdf:bytes.subarray(0,5).toString()==="%PDF-",...(res.status!==200 && {body:bytes.toString()}) };
    }));
    pdf=pdfResults;
    assert.equal(pdfResults.filter(r=>r.status===200 && r.pdf).length,1);
    assert.equal(pdfResults.filter(r=>r.status===503 && r.body?.includes("PDF export is busy")).length,2);
    step("post-pdf"); await sleep(4_000); sample();
    assert.equal(snapshots.at(-1).chromeProcesses,0);
    console.log("CONTRACTS_OK");
  }
  for (let cycle=1;!contractsOnly && cycle<=2;cycle++) {
    step("passive-"+cycle);
    for(const a of accounts) preview(a,a.ids[0]);
    await sleep(4_000);
    step("mixed-"+cycle);
    const load = traffic(18_000);
    const nav = {url:"http://127.0.0.1:39171/page"};
    const titles = await Promise.all(accounts.map(async a => {
      for(const id of a.ids) {
        for(let attempt=0;attempt<3;attempt++) {
          const r = await action(a,id,"navigate",nav);
          if(r.status===200) { assert.equal(r.response.title,"Metis fixture"); break; }
          if(!["browser_capacity","BROWSER_CAPACITY"].includes(r.response?.code)) break;
          await sleep(2_000);
        }
      }
    }));
    void titles;
    await load;
    step("reconnect-"+cycle);
    close(); for(const a of accounts) preview(a,a.ids[0],true);
    await sleep(4_000);
    step("cleanup-"+cycle);
    close(); await Promise.all(accounts.map(async a => { for(const id of a.ids) await action(a,id,"close"); }));
    await sleep(9_000);
    sample();
  }
} catch (e) { failure = e.message; console.error(e); process.exitCode = 1; }
finally {
  clearInterval(sampleTimer); clearInterval(heartbeat); close(); fixture.close();
  const summary = Object.fromEntries([...new Set(snapshots.map(x=>x.phase))].map(p=>{
    const ss=snapshots.filter(s=>s.phase===p), rr=requests.filter(r=>r.phase===p), last=ss.at(-1), first=ss[0];
    const byRoute=Object.fromEntries([...new Set(rr.map(r=>r.path))].map(path=>{
      const rows=rr.filter(r=>r.path===path); return [path,{ count:rows.length,p95:percentile(rows.map(r=>r.ms),.95),failures:rows.filter(r=>r.status!==200).length }];
    }));
    return [p,{ peak:Math.max(...ss.map(s=>s.current)),end:last.current, browserRoots:last.browserRoots,
      chromeProcesses:last.chromeProcesses, chromePssPeakKiB:Math.max(...ss.map(s=>s.chromePssKiB)),unreadablePss:Math.max(...ss.map(s=>s.unreadablePss)),
      node:last.node, events:Object.fromEntries(Object.entries(last.events).map(([k,v])=>[k,v-first.events[k]])),psiStart:first.psi,psiEnd:last.psi,byRoute }];
  }));
  fs.writeFileSync(out+"/report.json",JSON.stringify({ failure, pageMiB, summary, requests, browser, previews, snapshots, pdf },null,2));
  app.kill("SIGTERM");
}

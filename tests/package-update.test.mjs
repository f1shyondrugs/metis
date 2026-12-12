import http from "node:http";
import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as tar from "tar";
import { startDetachedProcess,windowsHostOperation,windowsStopProbe } from "../scripts/package-windows-service.mjs";
import {scheduledUpdateScript} from "../scripts/package-windows-task.mjs";
import { once } from "node:events";
import { spawn,spawnSync,execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { hostPreflightWarnings,activatePackage,assertFreeSpaceForPackage,requiredUpdateBytes,extractVerifiedPackage,downloadVerified,packageAssetName,atomicJson,acquireUpdateLock,snapshotDatabase,shortCause,waitForPackageHealth, removeOrphanedSlots, ORPHAN_SLOT_MIN_AGE_MS } from "../scripts/package-update-core.mjs";
import { createRequire } from "node:module";
const require=createRequire(import.meta.url);
const {resolveService}=require("../scripts/run-installed-service.cjs");
const tag="v1.2.3";
function seedPrevious(f) {
  const active = "v1.0.0-" + process.platform + "-" + process.arch + "-old";
  const root = path.join(fs.realpathSync(f.root), ".metis-releases", active);
  fs.mkdirSync(path.dirname(root), { recursive: true });
  fs.cpSync(f.payload, root, { recursive: true });
  const file = path.join(root, "package-manifest.json");
  const manifest = { ...JSON.parse(fs.readFileSync(file, "utf8")), tag: "v1.0.0", commit: "old-commit" };
  atomicJson(file, manifest);
  return { pointer: { schemaVersion: 1, active }, root, manifest };
}
async function fixture(){
  const home=fs.mkdtempSync(path.join(os.tmpdir(),"metis-package-test-"));
  const root=path.join(home,"install"),data=path.join(home,"data"),payload=path.join(home,"payload");
  fs.mkdirSync(root);fs.mkdirSync(data);fs.mkdirSync(payload);
  for(const file of ["next.config.mjs","server.mjs","worker.ts","node_modules/tsx/dist/cli.mjs","lib/mcp-core/gateway-core.mjs",".next/BUILD_ID",process.platform==="win32"?".runtime/node.exe":".runtime/node"]){
    fs.mkdirSync(path.dirname(path.join(payload,file)),{recursive:true});
    fs.writeFileSync(path.join(payload,file),file===".next/BUILD_ID"?"test-build":"fixture");
  }
  fs.writeFileSync(path.join(payload,"package-manifest.json"),JSON.stringify({schemaVersion:1,tag,platform:process.platform,arch:process.arch,nodeMajor:22,buildId:"test-build",commit:"abc123"}));
  const archive=path.join(home,"package.tgz");
  await tar.c({file:archive,cwd:home,gzip:true},["payload"]);
  const events=[];
  const manager={preflight:async()=>events.push("preflight"),stop:async()=>events.push("stop"),start:async()=>events.push("start"),health:async()=>{events.push("health");return true;}};
  return {root,data,home,payload,archive,events,manager,close:()=>fs.rmSync(home,{recursive:true,force:true})};
}
test("Windows updater uses an independent task with current identity and no implicit elevation",()=>{
 const taskName="MetisUpdate-00000000-0000-0000-0000-000000000001";
 const source=scheduledUpdateScript({command:"node.exe",args:["C:/install/scripts/package-update-runner.mjs"],logFile:"C:/User's folder/update.log",installRoot:"C:/install",packageUpdate:true,taskName});
 assert.ok(source.includes("-UserId $sid")&&source.includes("if($elevated){'Highest'}else{'Limited'}"));
 assert.ok(source.includes("SessionId -eq 0"));
 assert.ok(!source.includes("-Password")&&!source.includes("S4U"));
 assert.ok(source.includes("Start-ScheduledTask"));
});
test("Windows task registration syntax is valid without creating a task",{skip:process.platform!=="win32"},()=>{
 const source=scheduledUpdateScript({command:"node.exe",args:["runner.mjs"],logFile:"C:/test/update.log",installRoot:"C:/test",packageUpdate:true,taskName:"MetisUpdate-00000000-0000-0000-0000-000000000001"});
 const encoded=Buffer.from(source,"utf16le").toString("base64");
 const check="$t=$null;$e=$null;[Management.Automation.Language.Parser]::ParseInput([Text.Encoding]::Unicode.GetString([Convert]::FromBase64String('"+encoded+"')),[ref]$t,[ref]$e)|Out-Null;if($e.Count){$e|ForEach-Object{$_.Message};exit 1};'TASK_SCRIPT_PARSE_OK'";
 assert.match(execFileSync("powershell.exe",["-NoProfile","-NonInteractive","-Command",check],{encoding:"utf8",windowsHide:true}),/TASK_SCRIPT_PARSE_OK/);
});
test("Windows scheduler children survive the updater action, without inherited time limits",{skip:process.platform!=="win32"||process.env.GITHUB_ACTIONS!=="true"},async()=>{
 const f=await fixture(),name="MetisUpdateFixture-"+crypto.randomUUID();
 const entry=path.join(f.home,"task-child.cjs"),pidFile=path.join(f.home,"child.pid"),parentFile=path.join(f.home,"parent.pid"),ended=path.join(f.home,"parent-ended"),stop=path.join(f.home,"stop");
 const q=value=>"'"+value.replaceAll("'","''")+"'";
 const run=script=>execFileSync("powershell.exe",["-NoProfile","-NonInteractive","-EncodedCommand",Buffer.from("$ProgressPreference='SilentlyContinue';"+script,"utf16le").toString("base64")],{encoding:"utf8",windowsHide:true,timeout:15000});
 const alive=pid=>{try{process.kill(pid,0);return true;}catch{return false;}};
 try{
  fs.writeFileSync(entry,"const fs=require('node:fs');fs.writeFileSync("+JSON.stringify(pidFile)+",String(process.pid));setInterval(()=>{if(fs.existsSync("+JSON.stringify(stop)+"))process.exit(0)},100);setTimeout(()=>process.exit(0),15000);");
  const action="[IO.File]::WriteAllText("+q(parentFile)+",[string]$PID);$arg='\"'+"+q(entry)+"+'\"';Start-Process -FilePath "+q(process.execPath)+" -ArgumentList $arg -WindowStyle Hidden;Unregister-ScheduledTask -TaskName "+q(name)+" -Confirm:$false;[IO.File]::WriteAllText("+q(ended)+",'ended')";
  const encoded=Buffer.from(action,"utf16le").toString("base64");
  run("$ErrorActionPreference='Stop';$id=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value;$p=New-ScheduledTaskPrincipal -UserId $id -LogonType S4U -RunLevel Limited;$a=New-ScheduledTaskAction -Execute 'powershell.exe' -Argument '-NoProfile -NonInteractive -EncodedCommand "+encoded+"';$s=New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero);Register-ScheduledTask -TaskName "+q(name)+" -Action $a -Principal $p -Settings $s|Out-Null;Start-ScheduledTask -TaskName "+q(name));
  const deadline=Date.now()+10000;
  while(Date.now()<deadline&&(!fs.existsSync(pidFile)||!fs.existsSync(ended)))await new Promise(resolve=>setTimeout(resolve,100));
  assert.ok(fs.existsSync(pidFile)&&fs.existsSync(ended),"scheduled fixture must run and unregister its own definition");
  const parent=Number(fs.readFileSync(parentFile,"utf8")),child=Number(fs.readFileSync(pidFile,"utf8"));
  while(Date.now()<deadline&&alive(parent))await new Promise(resolve=>setTimeout(resolve,100));
  assert.equal(alive(parent),false);assert.equal(alive(child),true,"the new host must outlive its updater action");
  run("Unregister-ScheduledTask -TaskName "+q(name)+" -Confirm:$false -ErrorAction SilentlyContinue;exit 0");
  await new Promise(resolve=>setTimeout(resolve,200));
  assert.equal(alive(child),true,"removing the updater task definition must not terminate its new host");
 }finally{
  fs.writeFileSync(stop,"stop");
  try{run("Unregister-ScheduledTask -TaskName "+q(name)+" -Confirm:$false -ErrorAction SilentlyContinue;exit 0");}catch{}
  await new Promise(resolve=>setTimeout(resolve,300));f.close();
 }
});
test("a detached service start resolves on spawn, not service termination",async()=>{
 const child=await startDetachedProcess(process.execPath,["-e","setInterval(()=>{},1000)"]);
 try{assert.ok(child.pid);assert.equal(child.exitCode,null);}
 finally{child.kill();}
});
test("Windows shutdown waits for only the scoped host processes without killing them",async()=>{
 const f=await fixture();try{
  let checks=0;const calls=[];
  await windowsHostOperation(f.root,"stop",{sleep:async()=>{},run:async(command,args)=>{
    calls.push({command,args});
    if(command==="powershell.exe")return{stdout:++checks===1?"1":"0"};
    return{stdout:""};
  }});
  assert.equal(checks,2);assert.ok(calls[0].args.includes("--stop"));
  assert.ok(calls.every(call=>!call.command.includes("taskkill")));
  const script=windowsStopProbe(f.root);
  assert.ok(script.includes("Get-CimInstance")&&script.includes("ProcessId -ne "+process.pid));
  assert.ok(!script.includes("Stop-Process"));
 }finally{f.close();}
});
test("native Windows stop probe parses and ignores unrelated installations",{skip:process.platform!=="win32"},async()=>{
 const f=await fixture();let child;
 const probe=()=>execFileSync("powershell.exe",["-NoProfile","-NonInteractive","-Command",windowsStopProbe(f.root)],{encoding:"utf8",windowsHide:true,timeout:10000}).trim();
 try{
  assert.equal(probe(),"0");
  const entry=path.join(f.root,"server.mjs");fs.writeFileSync(entry,"setInterval(()=>{},1000)");
  child=spawn(process.execPath,[entry],{stdio:"ignore",windowsHide:true});await once(child,"spawn");
  assert.equal(probe(),"1","only this installation's service child must be counted");
  const exited=once(child,"exit");child.kill();await exited;child=undefined;
  assert.equal(probe(),"0");
 }finally{if(child)child.kill();f.close();}
});
test("SQLite snapshots include WAL rows, stay private and replace one bounded backup",async()=>{
 const f=await fixture();try{
  const {DatabaseSync}=await import("node:sqlite"),source=path.join(f.data,"db.sqlite"),target=path.join(f.data,"backup.sqlite");
  const db=new DatabaseSync(source);db.exec("PRAGMA journal_mode=WAL;CREATE TABLE records(value TEXT);INSERT INTO records VALUES ('first')");
  try{
   await snapshotDatabase(source,target);
   let copy=new DatabaseSync(target,{readOnly:true});assert.equal(copy.prepare("SELECT count(*) n FROM records").get().n,1);copy.close();
   db.exec("INSERT INTO records VALUES ('second')");await snapshotDatabase(source,target);
   copy=new DatabaseSync(target,{readOnly:true});assert.equal(copy.prepare("SELECT count(*) n FROM records").get().n,2);copy.close();
   assert.ok(!fs.existsSync(target+".new"));
   if(process.platform!=="win32")assert.equal(fs.statSync(target).mode&0o777,0o600);
  }finally{db.close();}
 }finally{f.close();}
});
test("an owned live update lock is never stolen and releases only its own lock",async()=>{
 const f=await fixture();try{
  const lock=path.join(f.home,"lock"),release=acquireUpdateLock(lock);
  assert.throws(()=>acquireUpdateLock(lock),/already running/);
  assert.ok(fs.existsSync(lock));release();assert.ok(!fs.existsSync(lock));
 }finally{f.close();}
});
test("asset names bind exact tag, OS and architecture",()=>{
  assert.equal(packageAssetName(tag,"linux","arm64"),"metis-server-v1.2.3-linux-arm64.tar.gz");
  assert.throws(()=>packageAssetName("../escape"),/Unsupported/);
  assert.throws(()=>packageAssetName(tag,"freebsd","x64"),/Unsupported/);
});
test("complete package switches pointer only after preflight and retains user data",async()=>{
  const f=await fixture();try{
    fs.writeFileSync(path.join(f.root,"user-notes.txt"),"keep");
    const result=await activatePackage({installRoot:f.root,dataDir:f.data,tag,archive:f.archive,manager:f.manager});
    assert.deepEqual(f.events,["preflight","stop","start","health"]);
    assert.equal(fs.readFileSync(path.join(f.root,"user-notes.txt"),"utf8"),"keep");
    const launch=resolveService(f.root,"app",{CHAT_DATA_DIR:f.data,SECRET_FIXTURE:"not-exported"});
    assert.equal(launch.cwd,result.active);assert.equal(launch.env.CHAT_DATA_DIR,f.data);
    assert.equal(launch.env.AI_CHAT_INSTALL_DIR,fs.realpathSync(f.root));
    assert.equal(launch.env.NEXT_DIST_DIR,".next");
    assert.ok(launch.env.GIT_CEILING_DIRECTORIES.includes(fs.realpathSync(f.root)));
    assert.equal(JSON.parse(fs.readFileSync(path.join(f.data,"metis-package-transaction.json"))).phase,"complete");
  }finally{f.close();}
});
test("relative persistent paths stay anchored to the stable install, not a new code release",async()=>{
 const f=await fixture();try{
  const launch=resolveService(f.root,"app",{CHAT_DATA_DIR:"custom-data",CHAT_DB_PATH:"state/chat.sqlite",AI_CHAT_MCP_STATE_DIR:"mcp-state"});
  assert.equal(launch.env.CHAT_DATA_DIR,path.join(fs.realpathSync(f.root),"custom-data"));
  assert.equal(launch.env.CHAT_DB_PATH,path.join(fs.realpathSync(f.root),"state/chat.sqlite"));
  assert.equal(launch.env.AI_CHAT_MCP_STATE_DIR,path.join(fs.realpathSync(f.root),"mcp-state"));
 }finally{f.close();}
});
test("package Git identity never inherits the bootstrap parent checkout",async()=>{
  const f=await fixture();try{
    for(const args of [["init","-q"],["config","user.name","fixture"],["config","user.email","fixture@example.invalid"]]){
      const result=spawnSync("git",args,{cwd:f.root,encoding:"utf8"});assert.equal(result.status,0,result.stderr);
    }
    fs.writeFileSync(path.join(f.root,"tracked"),"fixture");
    assert.equal(spawnSync("git",["add","tracked"],{cwd:f.root}).status,0);
    assert.equal(spawnSync("git",["commit","-qm","fixture"],{cwd:f.root}).status,0);
    const result=await activatePackage({installRoot:f.root,dataDir:f.data,tag,archive:f.archive,manager:f.manager});
    const launch=resolveService(f.root,"app",{PATH:process.env.PATH,CHAT_DATA_DIR:f.data});
    const git=spawnSync("git",["rev-parse","HEAD"],{cwd:result.active,env:launch.env,encoding:"utf8"});
    assert.notEqual(git.status,0,"a packaged app must use its release manifest, not the old checkout");
  }finally{f.close();}
});
test("preflight failure never stops services or switches the pointer",async()=>{
  const f=await fixture();try{
    f.manager.preflight=async()=>{throw Error("wrong native ABI");};
    await assert.rejects(activatePackage({installRoot:f.root,dataDir:f.data,tag,archive:f.archive,manager:f.manager}),/native ABI/);
    assert.deepEqual(f.events,[]);assert.ok(!fs.existsSync(path.join(f.root,".metis-release.json")));
  }finally{f.close();}
});
test("bad health restores old pointer before restarting and verifies rollback",async()=>{
  const f=await fixture();try{
    const { pointer: old, root, manifest } = seedPrevious(f);
    atomicJson(path.join(f.root,".metis-release.json"),old);
    f.manager.health = async (target, identity) => {
      if (target !== root) { f.events.push("new-health"); return false; }
      f.events.push("old-health");
      assert.deepEqual(identity, manifest);
      return true;
    };
    await assert.rejects(activatePackage({installRoot:f.root,dataDir:f.data,tag,archive:f.archive,manager:f.manager}),/health/);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(f.root,".metis-release.json"))),old);
    assert.deepEqual(f.events,["preflight","stop","start","new-health","stop","start","old-health"]);
  }finally{f.close();}
});
test("health failure names the cause and says the previous version was restored",async()=>{
  const f=await fixture();try{
    const { pointer: old, root } = seedPrevious(f);
    atomicJson(path.join(f.root,".metis-release.json"),old);
    f.manager.health = async (target) => {
      if (target !== root) { f.manager.healthCause="/api/status returned HTTP 503 token=abc123secret"; return false; }
      return true;
    };
    let caught;
    await activatePackage({installRoot:f.root,dataDir:f.data,tag,archive:f.archive,manager:f.manager}).catch(error=>{caught=error;});
    assert.ok(caught&&!(caught instanceof AggregateError));
    assert.match(caught.message,/health/);
    assert.match(caught.message,/HTTP 503/);
    assert.match(caught.message,/previous version was restored/);
    assert.ok(!caught.message.includes("abc123secret"),"secrets must not reach the message");
  }finally{f.close();}
});
test("waitForPackageHealth reports why the probe failed",async()=>{
  const causes=[];
  const ok=await waitForPackageHealth(1,{tag},{attempts:1,report:cause=>causes.push(cause)});
  assert.equal(ok,false);
  assert.equal(causes.length,1);
  assert.ok(causes[0]&&causes[0].length>0);
});
test("several failed services are all named with their service in the final message",async()=>{
  const manifest={tag,commit:"a".repeat(40)};
  const json=(response,status,body)=>{response.writeHead(status,{"content-type":"application/json"});response.end(JSON.stringify(body));};
  let state={status:503,body:{worker:{ok:false},mcp:{ok:false}}};
  const server=http.createServer((request,response)=>{
    if(request.url==="/api/status")return json(response,state.status,state.body);
    if(request.url==="/api/system/version")return json(response,200,{release:manifest});
    response.end('<script src="/_next/static/app.js"></script>');
  });
  await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
  const probe=async()=>{const causes=[];assert.equal(await waitForPackageHealth(server.address().port,manifest,{attempts:1,report:cause=>causes.push(cause)}),false);assert.equal(causes.length,1);return causes[0];};
  const f=await fixture();
  try{
    const all="app: /api/status returned HTTP 503; worker: worker is not healthy; mcp: MCP gateway is not healthy";
    assert.equal(await probe(),all);
    state={status:200,body:{worker:{ok:false},mcp:{ok:false}}};
    assert.equal(await probe(),"worker: worker is not healthy; mcp: MCP gateway is not healthy");
    state={status:502,body:{}};
    assert.equal(await probe(),"app: /api/status returned HTTP 502","no service claims without service details");
    const { pointer: old, root } = seedPrevious(f);
    atomicJson(path.join(f.root,".metis-release.json"),old);
    f.manager.health=async target=>{if(target===root)return true;f.manager.healthCause=all;return false;};
    let caught;
    await activatePackage({installRoot:f.root,dataDir:f.data,tag,archive:f.archive,manager:f.manager}).catch(error=>{caught=error;});
    assert.ok(caught.message.includes("("+all+")"),caught.message);
    assert.match(caught.message,/previous version was restored/);
  }finally{server.close();server.closeAllConnections();f.close();}
});
test("failed service stop keeps the original error and removes the new slot",async()=>{
  const f=await fixture();try{
    const { pointer: old } = seedPrevious(f);
    atomicJson(path.join(f.root,".metis-release.json"),old);
    const slots=()=>fs.readdirSync(path.join(f.root,".metis-releases")).sort();
    const before=slots();
    f.manager.stop=async()=>{f.events.push("stop");throw Error("systemctl stop metis-ai.service failed: unit is masked");};
    let caught;
    await activatePackage({installRoot:f.root,dataDir:f.data,tag,archive:f.archive,manager:f.manager}).catch(error=>{caught=error;});
    assert.ok(caught&&!(caught instanceof AggregateError),"the original error must not be wrapped in a rollback failure");
    assert.match(caught.message,/unit is masked/);
    assert.deepEqual(slots(),before,"the new slot must be removed");
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(f.root,".metis-release.json"))),old);
    assert.deepEqual(f.events,["preflight","stop","start"],"no second stop, only a best-effort restart");
  }finally{f.close();}
});
test("failed rollback names both the update cause and the rollback cause",async()=>{
  const f=await fixture();try{
    const { pointer: old, root } = seedPrevious(f);
    atomicJson(path.join(f.root,".metis-release.json"),old);
    f.manager.health=async target=>target!==root?false:false;
    let caught;
    await activatePackage({installRoot:f.root,dataDir:f.data,tag,archive:f.archive,manager:f.manager}).catch(error=>{caught=error;});
    assert.ok(caught instanceof AggregateError);
    assert.match(caught.message,/New native release failed health checks/);
    assert.match(caught.message,/Rollback health check failed/);
  }finally{f.close();}
});
test("shortCause strips control characters and secret-looking tokens and truncates",()=>{
  const text=shortCause(Error("boom\n\u0000 token=abc123 Authorization:Bearer-xyz "+"x".repeat(500)),120);
  assert.ok(text.length<=120);assert.ok(!/abc123|Bearer-xyz|\n/.test(text));assert.match(text,/^boom /);
});
test("interrupted activation recovers the durable old pointer before new staging",async()=>{
  const f=await fixture();try{
    const { pointer: old } = seedPrevious(f);
    atomicJson(path.join(f.root,".metis-release.json"),{schemaVersion:1,active:"v1.1.0-linux-x64-crashed"});
    atomicJson(path.join(f.data,"metis-package-transaction.json"),{schemaVersion:1,installRoot:fs.realpathSync(f.root),phase:"activated",previousPointer:old});
    await activatePackage({installRoot:f.root,dataDir:f.data,tag,archive:f.archive,manager:f.manager});
    assert.deepEqual(f.events.slice(0,3),["stop","start","health"]);
  }finally{f.close();}
});
test("escaping symlinks and extraction size limits are rejected without writing outside staging",async()=>{
  const f=await fixture();try{
    fs.symlinkSync("../../outside",path.join(f.payload,"escape"));
    await tar.c({file:f.archive,cwd:f.home,gzip:true},["payload"]);
    await assert.rejects(extractVerifiedPackage(f.archive,path.join(f.home,"stage")),/Escaping/);
    fs.unlinkSync(path.join(f.payload,"escape"));
    await tar.c({file:f.archive,cwd:f.home,gzip:true},["payload"]);
    await assert.rejects(extractVerifiedPackage(f.archive,path.join(f.home,"stage"),{maxBytes:1}),/limit/);
    assert.ok(!fs.existsSync(path.join(f.home,"outside")));
  }finally{f.close();}
});
test("SHA256 is checked while streaming; mismatches leave no partial download",async()=>{
  const f=await fixture();try{
    const bytes=Buffer.from("verified-package");
    const digest=createHash("sha256").update(bytes).digest("hex");
    const output=path.join(f.home,"download");
    await downloadVerified("https://example.test/package",output,digest,{fetcher:async()=>new Response(bytes)});
    assert.deepEqual(fs.readFileSync(output),bytes);fs.unlinkSync(output);
    await assert.rejects(downloadVerified("https://example.test/package",output,"0".repeat(64),{fetcher:async()=>new Response(bytes)}),/SHA256/);
    assert.ok(!fs.existsSync(output));
    await assert.rejects(downloadVerified("https://example.test/package",output,"0".repeat(64),{fetcher:async()=>new Response(bytes)}),error=>{
      assert.ok(error.message.includes("expected "+"0".repeat(12)),error.message);
      assert.ok(error.message.includes("actual "+digest.slice(0,12)),error.message);
      assert.ok(!error.message.includes(digest),"only the first 12 hex chars are shown");
      assert.match(error.message,/running version was not changed/);
      return true;
    });
  }finally{f.close();}
});

test("truncated downloads are discarded and re-fetched instead of being checked as complete",async()=>{
  const f=await fixture();try{
    const bytes=Buffer.from("complete-package-bytes");
    const digest=createHash("sha256").update(bytes).digest("hex");
    const output=path.join(f.home,"download");
    let calls=0;
    await downloadVerified("https://example.test/package",output,digest,{attempts:2,fetcher:async()=>{calls++;return calls===1?new Response(bytes.subarray(0,5),{headers:{"content-length":String(bytes.length)}}):new Response(bytes,{headers:{"content-length":String(bytes.length)}});}});
    assert.equal(calls,2);assert.deepEqual(fs.readFileSync(output),bytes);fs.unlinkSync(output);
    await assert.rejects(downloadVerified("https://example.test/package",output,digest,{attempts:1,expectedSize:bytes.length+10,fetcher:async()=>new Response(bytes)}),/download is incomplete \(22 of 32 bytes\).*running version was not changed/);
    assert.ok(!fs.existsSync(output));
  }finally{f.close();}
});
test("free-space preflight names required and available space before any download",()=>{
  const gib=1024**3;
  assert.equal(requiredUpdateBytes(gib),5*gib+512*1024**2);
  assert.throws(()=>assertFreeSpaceForPackage("/data",gib,{statfs:()=>({bavail:1000,bsize:1024**2})}),error=>error.code==="DISK_FULL"&&/Not enough free disk space.*5632 MiB required.*1000 MiB available in \/data.*running version was not changed/.test(error.message));
  assert.doesNotThrow(()=>assertFreeSpaceForPackage("/data",gib,{statfs:()=>({bavail:10*1024,bsize:1024**2})}));
  assert.doesNotThrow(()=>assertFreeSpaceForPackage("/data",undefined,{statfs:()=>{throw Error("must not be called");}}));
  assert.doesNotThrow(()=>assertFreeSpaceForPackage("/data",gib,{statfs:()=>{throw Error("unsupported");}}));
});

function stallingBody(first){
  let timer;
  return new ReadableStream({start(c){c.enqueue(first);},cancel(){clearTimeout(timer);}});
}
test("a stalled package download aborts after the idle window with UPDATE_DOWNLOAD_INCOMPLETE and leaves no partial file",async()=>{
  const f=await fixture();try{
    const output=path.join(f.home,"download");
    const started=Date.now();
    await assert.rejects(downloadVerified("https://example.test/package",output,"0".repeat(64),{attempts:1,idleTimeoutMs:80,fetcher:async()=>new Response(stallingBody(new Uint8Array(4)))}),
      error=>error.code==="UPDATE_DOWNLOAD_INCOMPLETE"&&/Download stalled: no data received for \d+ s \(4 of \d+ bytes received|Download stalled: no data received/.test(error.message)&&/Check your network and retry/.test(error.message));
    assert.ok(Date.now()-started<5000);
    assert.ok(!fs.existsSync(output));
  }finally{f.close();}
});
test("a download whose server never answers times out in the connect phase",async()=>{
  const f=await fixture();try{
    const output=path.join(f.home,"download");
    await assert.rejects(downloadVerified("https://example.test/package",output,"0".repeat(64),{attempts:1,connectTimeoutMs:60,fetcher:(url,init)=>new Promise((_,reject)=>init.signal.addEventListener("abort",()=>reject(init.signal.reason)))}),
      error=>error.code==="UPDATE_DOWNLOAD_INCOMPLETE"&&/did not start sending/.test(error.message));
    assert.ok(!fs.existsSync(output));
  }finally{f.close();}
});
test("a slow but steady download is never aborted by a total timeout",async()=>{
  const f=await fixture();try{
    const bytes=Buffer.from("slow-but-steady-package");
    const digest=createHash("sha256").update(bytes).digest("hex");
    const output=path.join(f.home,"download");
    const body=new ReadableStream({async start(c){for(const b of bytes){await new Promise(r=>setTimeout(r,15));c.enqueue(Uint8Array.of(b));}c.close();}});
    await downloadVerified("https://example.test/package",output,digest,{attempts:1,idleTimeoutMs:200,fetcher:async()=>new Response(body)});
    assert.deepEqual(fs.readFileSync(output),bytes);
  }finally{f.close();}
});

test("host preflight warns about a missing memory cgroup controller and an unsynchronized clock without throwing",()=>{
  const synced=()=>"yes\n";
  assert.deepEqual(hostPreflightWarnings({platform:"linux",readFile:()=>"cpuset cpu io memory pids\n",timedatectl:synced}),[]);
  const cgroup=hostPreflightWarnings({platform:"linux",readFile:()=>"cpuset cpu io pids\n",timedatectl:synced});
  assert.deepEqual(cgroup.map(w=>w.code),["MEMORY_CGROUP_DISABLED"]);
  assert.match(cgroup[0].message,/cgroup_disable=memory/);
  const clock=hostPreflightWarnings({platform:"linux",readFile:()=>"memory\n",timedatectl:()=>"no\n"});
  assert.deepEqual(clock.map(w=>w.code),["CLOCK_UNSYNCHRONIZED"]);
  assert.equal(hostPreflightWarnings({platform:"linux",readFile:()=>"pids",timedatectl:()=>"no"}).length,2);
});

test("host preflight stays silent when the probes are unavailable or the host is not Linux",()=>{
  const broken=()=>{throw new Error("unavailable");};
  assert.deepEqual(hostPreflightWarnings({platform:"linux",readFile:broken,timedatectl:broken}),[]);
  assert.deepEqual(hostPreflightWarnings({platform:"linux",readFile:()=>"memory",timedatectl:()=>""}),[]);
  assert.deepEqual(hostPreflightWarnings({platform:"darwin",readFile:()=>"pids",timedatectl:()=>"no"}),[]);
  assert.deepEqual(hostPreflightWarnings({platform:"win32"}),[]);
});

function makeSlot(releases,name,ageMs=2*ORPHAN_SLOT_MIN_AGE_MS){
  const directory=path.join(releases,name);
  fs.mkdirSync(directory,{recursive:true});
  fs.writeFileSync(path.join(directory,"package-manifest.json"),"{}");
  const time=new Date(Date.now()-ageMs);
  fs.utimesSync(directory,time,time);
  return directory;
}
test("orphan cleanup removes only old, unreferenced slots and logs each removal",()=>{
  const home=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),"metis-orphan-")));
  try{
    const releases=path.join(home,".metis-releases"),outside=path.join(home,"outside");
    const active=makeSlot(releases,"v1.0.0-active"),previous=makeSlot(releases,"v0.9.0-previous");
    const target=makeSlot(releases,"v1.1.0-journal"),young=makeSlot(releases,"v1.2.0-young",0),busy=makeSlot(releases,"v1.3.0-busy");
    const orphan=makeSlot(releases,"v1.4.0-orphan"),staging=makeSlot(releases,"staging-00000000-0000-4000-8000-000000000000");
    const other=makeSlot(releases,"backups");
    makeSlot(outside,"v9.0.0-external");
    fs.symlinkSync(path.join(outside,"v9.0.0-external"),path.join(releases,"v9.0.0-link"));
    fs.symlinkSync(path.join(outside,"v9.0.0-external"),path.join(orphan,"escape"));
    const time=new Date(Date.now()-2*ORPHAN_SLOT_MIN_AGE_MS);fs.utimesSync(orphan,time,time);
    const events=[];
    const options={releases,pointer:{active:path.basename(active),previous:path.basename(previous)},journal:{phase:"rollback-failed",target:path.basename(target)},record:(...event)=>events.push(event),references:[busy+"/server.mjs"]};
    for(const unsure of [{references:null},{pointer:null},{pointer:{active:"../outside"}}]){
      assert.deepEqual(removeOrphanedSlots({...options,...unsure}).removed,[]);
    }
    assert.ok(fs.existsSync(orphan)&&fs.existsSync(staging));
    const result=removeOrphanedSlots(options);
    assert.deepEqual(result.removed.sort(),[path.basename(staging),path.basename(orphan)].sort());
    for(const kept of [active,previous,target,young,busy,other,path.join(releases,"v9.0.0-link"),path.join(outside,"v9.0.0-external","package-manifest.json")])assert.ok(fs.existsSync(kept),kept);
    assert.deepEqual(events.map(event=>event[0]),["orphan-removed","orphan-removed"]);
    assert.ok(events.every(event=>/: left by an earlier update/.test(event[2])));
  }finally{fs.rmSync(home,{recursive:true,force:true});}
});
test("the next update removes the slot left behind by a failed rollback",{skip:process.platform!=="linux"},async()=>{
  const f=await fixture();try{
    const { pointer: old, root } = seedPrevious(f);
    atomicJson(path.join(f.root,".metis-release.json"),old);
    f.manager.health=async()=>false;
    await assert.rejects(activatePackage({installRoot:f.root,dataDir:f.data,tag,archive:f.archive,manager:f.manager}),AggregateError);
    const releases=path.dirname(root);
    const left=fs.readdirSync(releases).filter(name=>name.startsWith(tag+"-"));
    assert.equal(left.length,1);
    const time=new Date(Date.now()-2*ORPHAN_SLOT_MIN_AGE_MS);fs.utimesSync(path.join(releases,left[0]),time,time);
    const records=[];
    f.manager.health=async()=>true;
    const result=await activatePackage({installRoot:f.root,dataDir:f.data,tag,archive:f.archive,manager:f.manager,record:(...event)=>records.push(event)});
    assert.ok(!fs.existsSync(path.join(releases,left[0])),"orphaned slot must be removed");
    assert.ok(fs.existsSync(result.active)&&fs.existsSync(root));
    assert.equal(records.filter(event=>event[0]==="orphan-removed").length,1);
  }finally{f.close();}
});

test("an assertion thrown outside any try/catch during a lookup or download becomes an update error",()=>{
  // Child process: node:test installs its own uncaughtException handling.
  const core=new URL("../scripts/package-update-core.mjs",import.meta.url).href;
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"metis-escaped-"));
  try{
    const script=`
      import { downloadVerified,fetchUpdateResource } from ${JSON.stringify(core)};
      const fetcher=()=>{setImmediate(()=>{throw Object.assign(Error("assert(!this.paused)"),{code:"ERR_ASSERTION"});});return new Promise(()=>{});};
      const results=[];
      const report=error=>results.push({code:error.code,message:error.message});
      await fetchUpdateResource("release metadata","https://updates.example.test/r?sig=abc",{},{fetcher}).catch(report);
      await downloadVerified("https://updates.example.test/p?sig=abc",${JSON.stringify(path.join(dir,"p.tar.gz"))},"0".repeat(64),{fetcher,attempts:1}).catch(report);
      results.push({listeners:process.listenerCount("uncaughtException")});
      console.log(JSON.stringify(results));`;
    const child=spawnSync(process.execPath,["--input-type=module","-e",script],{encoding:"utf8",timeout:60000});
    assert.equal(child.status,0,child.stderr);
    const [lookup,download,after]=JSON.parse(child.stdout.trim().split("\n").at(-1));
    assert.equal(lookup.code,"UPDATE_LOOKUP_FAILED");
    assert.equal(download.code,"UPDATE_DOWNLOAD_INCOMPLETE");
    for(const error of [lookup,download]){
      assert.match(error.message,/ERR_ASSERTION: assert\(!this\.paused\)/);
      assert.match(error.message,/running version was not changed/);
      assert.doesNotMatch(error.message,/sig=abc|\n\s+at /);
    }
    assert.equal(after.listeners,0);
    assert.ok(!fs.existsSync(path.join(dir,"p.tar.gz")));
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

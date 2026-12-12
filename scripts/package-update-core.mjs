import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { randomUUID, createHash } from "node:crypto";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import * as tar from "tar";
import { liveProcessReferences, pruneManagedReleases } from "../public/install/release-retention.mjs";

export const packageAssetName=(tag,platform=process.platform,arch=process.arch)=>{
  if(!/^v\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?$/.test(tag)||!["linux","darwin","win32"].includes(platform)||!["x64","arm64"].includes(arch))throw Error("Unsupported native release target");
  return `metis-server-${tag}-${platform}-${arch}.tar.gz`;
};
export function atomicJson(file,value){
  const temp=file+"."+randomUUID()+".tmp";
  let fd;
  try{
    fd=fs.openSync(temp,"wx",0o600);
    fs.writeFileSync(fd,JSON.stringify(value,null,2)+"\n");fs.fsyncSync(fd);
    fs.closeSync(fd);fd=undefined;
    fs.renameSync(temp,file);
    if(process.platform!=="win32"){
      const directory=fs.openSync(path.dirname(file),"r");
      try{fs.fsyncSync(directory);}catch(error){if(!["EINVAL","ENOTSUP"].includes(error.code))throw error;}finally{fs.closeSync(directory);}
    }
  }finally{if(fd!==undefined)fs.closeSync(fd);fs.rmSync(temp,{force:true});}
}
export async function snapshotDatabase(database,target){
  if(!fs.existsSync(database))return false;
  const {DatabaseSync,backup}=await import("node:sqlite");
  if(typeof backup!=="function")throw Error("Node 22.16 or newer is required for consistent database backups");
  const temporary=target+".new";fs.rmSync(temporary,{force:true});
  const fd=fs.openSync(temporary,"wx",0o600);fs.closeSync(fd);
  const db=new DatabaseSync(database,{readOnly:true});
  try{await backup(db,temporary);fs.chmodSync(temporary,0o600);fs.renameSync(temporary,target);}
  finally{db.close();fs.rmSync(temporary,{force:true});}
  return true;
}
const mib=value=>Math.ceil(value/1024**2)+" MiB";
export function requiredUpdateBytes(packageBytes){return packageBytes*5+512*1024**2;}
export function assertFreeSpaceForPackage(directory,packageBytes,{statfs=fs.statfsSync}={}){
  if(!Number.isSafeInteger(packageBytes)||packageBytes<=0)return;
  let available;
  try{const space=statfs(directory);available=space.bavail*space.bsize;}catch{return;}
  const required=requiredUpdateBytes(packageBytes);
  if(available<required)throw Object.assign(Error("Not enough free disk space for the update: "+mib(required)+" required (download, unpacked build, rollback copy and reserve), "+mib(available)+" available in "+directory+". Free up space and run the update again. The running version was not changed."),{code:"DISK_FULL"});
}
export const MEMORY_CGROUP_DISABLED_MESSAGE="The kernel memory cgroup controller is disabled, so systemd cannot enforce memory limits (MemoryMax). Metis still works; on Raspberry Pi OS remove cgroup_disable=memory from /boot/firmware/cmdline.txt and reboot to enable it.";
export const CLOCK_UNSYNCHRONIZED_MESSAGE="The system clock is not synchronized. Without a correct time, HTTPS downloads and update checks can fail (Raspberry Pi has no battery-backed clock). Check network access to a time server (timedatectl status).";
// Non-blocking host hints for low-resource Linux machines. Never throws and never stops an update.
export function hostPreflightWarnings({platform=process.platform,controllersFile=process.env.METIS_CGROUP_CONTROLLERS_FILE||"/sys/fs/cgroup/cgroup.controllers",readFile=file=>fs.readFileSync(file,"utf8"),timedatectl=()=>execFileSync("timedatectl",["show","-p","NTPSynchronized","--value"],{encoding:"utf8",timeout:5000,stdio:["ignore","pipe","ignore"]})}={}){
  if(platform!=="linux")return [];
  const warnings=[];
  try{if(!readFile(controllersFile).split(/\s+/).includes("memory"))warnings.push({code:"MEMORY_CGROUP_DISABLED",message:MEMORY_CGROUP_DISABLED_MESSAGE});}catch{}
  try{if(/^(?:no|false)$/i.test(String(timedatectl()).trim()))warnings.push({code:"CLOCK_UNSYNCHRONIZED",message:CLOCK_UNSYNCHRONIZED_MESSAGE});}catch{}
  return warnings;
}
export function shortCause(error,max=200){ return String(error?.message||error||"unknown error").replace(/[\u0000-\u001f\u007f]+/g," ").replace(/(authorization|token|password|secret|credential)[^\s,;]*/gi,"[redacted]").replace(/\s+/g," ").trim().slice(0,max); }
export function assertSystemdAvailable({platform=process.platform,exists=fs.existsSync}={}){
  if(platform!=="linux"||exists("/run/systemd/system"))return;
  throw Object.assign(Error("systemd is not running on this host (container, WSL or another init system), but the native updater stops and starts Metis through systemctl. Nothing was stopped or changed. Run the update on a systemd host, or replace the build and restart the Metis services with your own supervisor."),{code:"SYSTEMD_MISSING"});
}
function describeFetchFailure(what,error,response){
  const fail=(code,message)=>Object.assign(Error(message+" The running version was not changed."),{code});
  if(response){
    const limited=response.status===429||(response.status===403&&(response.headers.get("x-ratelimit-remaining")==="0"||response.headers.has("retry-after")));
    if(limited){
      const reset=Number(response.headers.get("x-ratelimit-reset"));
      const wait=Number(response.headers.get("retry-after"))||(Number.isFinite(reset)&&reset>0?Math.max(1,Math.ceil(reset-Date.now()/1000)):0);
      return fail("UPDATE_RATE_LIMITED","GitHub is rate-limiting this server ("+what+", HTTP "+response.status+"). Wait "+(wait?(wait<90?wait+" seconds":"about "+Math.ceil(wait/60)+" minutes"):"a few minutes")+" and try again.");
    }
    if(response.status===404)return fail("UPDATE_NOT_FOUND","GitHub has no "+what+" for this release (HTTP 404). The release may have been removed or is not published yet.");
    return fail("UPDATE_LOOKUP_FAILED","GitHub could not provide the "+what+" (HTTP "+response.status+"). Try again in a few minutes.");
  }
  const timedOut=error?.name==="TimeoutError"||error?.name==="AbortError";
  const detail=timedOut?"the request timed out":String(error?.cause?.code||error?.cause?.message||error?.message||"unknown network error").replace(/(authorization|token|password|secret)[^\s,;]*/gi,"[redacted]");
  return fail("UPDATE_OFFLINE","Could not reach GitHub to fetch the "+what+" ("+detail+"). Check this server's internet connection, DNS and proxy settings, then try again.");
}
// undici can throw from inside its socket handlers (seen on Node 22: AssertionError assert(!this.paused)), where no
// try/catch reaches it. Only lookups and downloads run under this guard: nothing has been stopped or changed yet.
async function guardTransport(controller,task){
  let onEscaped;
  const escaped=new Promise((_,reject)=>{onEscaped=error=>{reject(error);controller.abort(error);};process.on("uncaughtException",onEscaped);});
  try{return await Promise.race([task(),escaped]);}
  finally{process.removeListener("uncaughtException",onEscaped);}
}
// Code and message of the underlying failure, without URL query strings (release asset URLs are signed).
function transportCause(error){
  const cause=error?.cause||error;
  const text=[typeof cause?.code==="string"?cause.code:"",cause?.message||String(cause||"unknown error")].filter(Boolean).join(": ");
  return shortCause(text.replace(/\?[^\s)"']+/g,"?[redacted]"),120);
}
export async function fetchUpdateResource(what,url,init,{fetcher=fetch,read}={}){
  const controller=new AbortController();
  const signal=init?.signal?AbortSignal.any([init.signal,controller.signal]):controller.signal;
  try{
    return await guardTransport(controller,async()=>{
      let response;
      try{response=await fetcher(url,{...init,signal});}catch(error){throw describeFetchFailure(what,error);}
      if(!response.ok)throw describeFetchFailure(what,undefined,response);
      return read?await read(response):response;
    });
  }catch(error){
    if(error?.code?.startsWith?.("UPDATE_"))throw error;
    throw Object.assign(Error("GitHub could not provide the "+what+" ("+transportCause(error)+"). The running version was not changed. Try again in a few minutes.",{cause:error}),{code:"UPDATE_LOOKUP_FAILED"});
  }
}
export function explainClaudeProvisionFailure(error){
  if(!/needs operator provisioning/.test(String(error?.message)))return error;
  return Object.assign(Error("This update needs the Claude helper to be prepared by an operator with root rights, and the updater does not escalate privileges on its own. Nothing was stopped or changed. Run 'sudo bash metis-install.sh --prepare-claude' in a terminal on this server (it prepares only Claude and does not update the app), then start this update again. Details: docs/CLAUDE-NATIVE-INSTALL.md.",{cause:error}),{code:"CLAUDE_PROVISION_REQUIRED"});
}
export const DOWNLOAD_CONNECT_TIMEOUT_MS=30*1000;
export const DOWNLOAD_IDLE_TIMEOUT_MS=60*1000;
function downloadStalled(phase,seconds,bytes,wanted){
  const progress=bytes?" ("+bytes+(wanted?" of "+wanted:"")+" bytes received)":"";
  const what=phase==="connect"?"Download timed out: GitHub did not start sending the package within "+seconds+" s":"Download stalled: no data received for "+seconds+" s"+progress;
  return Object.assign(Error(what+". The partial file was discarded and the running version was not changed. Check your network and retry."),{code:"UPDATE_DOWNLOAD_INCOMPLETE",retry:true});
}
export async function downloadVerified(url,file,expected,{fetcher=fetch,maxBytes=2*1024**3,attempts=3,expectedSize,connectTimeoutMs=DOWNLOAD_CONNECT_TIMEOUT_MS,idleTimeoutMs=DOWNLOAD_IDLE_TIMEOUT_MS,retryDelayMs=1000}={}){
  if(!/^[a-f0-9]{64}$/i.test(expected))throw Error("Missing package SHA256");
  if(new URL(url).protocol!=="https:")throw Error("HTTPS is required for release assets");
  for(let attempt=1;attempt<=attempts;attempt++){
    // No total timeout: a 788 MB package on a slow line may take long. Only a missing response or a silent stream aborts.
    const controller=new AbortController();let timer,stalled,bytes=0,wanted=0;
    const arm=(phase,ms)=>{clearTimeout(timer);timer=setTimeout(()=>{stalled=downloadStalled(phase,Math.max(1,Math.round(ms/1000)),bytes,wanted);controller.abort(stalled);},ms);};
    try{
      await guardTransport(controller,async()=>{
        arm("connect",connectTimeoutMs);
        const response=await fetcher(url,{signal:controller.signal,redirect:"follow"});
        if(!response.ok){const error=Object.assign(new Error("Release asset HTTP "+response.status),{retry:response.status===429||response.status>=500});throw error;}
        if(!response.body)throw Error("Empty package response");
        const announced=Number(response.headers?.get?.("content-length"));const encoded=response.headers?.get?.("content-encoding");
        wanted=Number.isSafeInteger(expectedSize)&&expectedSize>0?expectedSize:(!encoded&&Number.isSafeInteger(announced)&&announced>0?announced:0);
        const hash=createHash("sha256");
        const guard=new Transform({transform(chunk,_,done){bytes+=chunk.length;arm("idle",idleTimeoutMs);if(bytes>maxBytes)return done(Error("Package download exceeds limit"));hash.update(chunk);done(null,chunk);}});
        arm("idle",idleTimeoutMs);
        await pipeline(Readable.fromWeb(response.body),guard,fs.createWriteStream(file,{flags:"wx",mode:0o600}),{signal:controller.signal});
        clearTimeout(timer);
        if(wanted&&bytes!==wanted)throw Object.assign(Error("The package download is incomplete ("+bytes+" of "+wanted+" bytes). The partial file was discarded and the running version was not changed."),{retry:true,code:"UPDATE_DOWNLOAD_INCOMPLETE"});
        const actual=hash.digest("hex").toLowerCase();if(actual!==expected.toLowerCase())throw Error("Package SHA256 mismatch (expected "+expected.toLowerCase().slice(0,12)+"…, actual "+actual.slice(0,12)+"…). The running version was not changed.");
      });
      return;
    }catch(caught){
      clearTimeout(timer);
      const error=stalled||caught;
      fs.rmSync(file,{force:true});
      const retry=error.retry||["ETIMEDOUT","ECONNRESET","EAI_AGAIN","ENOTFOUND","UND_ERR_CONNECT_TIMEOUT"].includes(error.cause?.code||error.code)||error.name==="TimeoutError";
      if(!retry||attempt===attempts){
        // Coded errors, checksum mismatches and local file errors keep their own classification.
        if(error.code?.startsWith?.("UPDATE_")||/SHA256/.test(error.message)||["EACCES","EPERM","ENOSPC","ENOENT","EROFS","EEXIST","EDQUOT","EIO","EMFILE"].includes(error.code))throw error;
        throw Object.assign(Error("The package download failed ("+transportCause(error)+"). The partial file was discarded and the running version was not changed. Check your network and retry.",{cause:error}),{code:"UPDATE_DOWNLOAD_INCOMPLETE"});
      }
      await new Promise(resolve=>setTimeout(resolve,attempt*retryDelayMs));
    }finally{clearTimeout(timer);}
  }
}
export async function extractVerifiedPackage(archive,destination,{maxBytes=12*1024**3,maxEntries=500000}={}){
  let size=0,count=0;const links=new Set(),names=[],seen=new Set();
  const parser=new tar.Parser({strict:true,onReadEntry(entry){
    try {
    const name=entry.path.replace(/\/$/,"");
    if(++count>maxEntries)throw Error("Package entry count exceeds limit");
    if(name==="payload" && entry.type==="Directory"){entry.resume();return;}
    if(name.includes("\\")||name.includes(":")||name.includes("\0")||!name.startsWith("payload/")||name.split("/").some(part=>!part||part===".."||part==="."))throw Error("Unsafe package entry");
    if(!["File","Directory","SymbolicLink"].includes(entry.type))throw Error("Unsupported package entry type");
    size+=entry.size||0;if(size>maxBytes)throw Error("Extracted package exceeds limit");
    if(entry.type==="SymbolicLink"){
      if(path.posix.isAbsolute(entry.linkpath)||entry.linkpath.includes("\\")||entry.linkpath.includes(":"))throw Error("Unsafe package symlink");
      const target=path.posix.normalize(path.posix.join(path.posix.dirname(name),entry.linkpath));
      if(!target.startsWith("payload/"))throw Error("Escaping package symlink");
      links.add(process.platform==="win32"?name.toLowerCase():name);
    }
    const key=process.platform==="win32"?name.toLowerCase():name;
    if(seen.has(key))throw Error("Duplicate package entry");seen.add(key);
    names.push(key);
    entry.resume();
    }catch(error){parser.abort(error);}
  }});
  await pipeline(fs.createReadStream(archive),parser);
  for(const name of names)for(let parent=path.posix.dirname(name);parent!=="."&&parent!=="payload";parent=path.posix.dirname(parent))if(links.has(parent))throw Error("Entry traverses a package symlink");
  fs.mkdirSync(destination,{recursive:false,mode:0o700});
  await tar.x({file:archive,cwd:destination,strip:1,strict:true,preservePaths:false,preserveOwner:false,noChmod:false});
}
export function validatePackage(root,{tag,platform=process.platform,arch=process.arch}){
  const manifest=JSON.parse(fs.readFileSync(path.join(root,"package-manifest.json"),"utf8"));
  if(manifest.schemaVersion!==1||manifest.tag!==tag||manifest.platform!==platform||manifest.arch!==arch||manifest.nodeMajor!==22||!manifest.buildId||!/^[A-Za-z0-9_-]{1,128}$/.test(manifest.buildId))throw Error("Native package identity mismatch");
  if(fs.existsSync(path.join(root,"next.config.ts")))throw Error("Native package must not install a compiler at startup");
  for(const file of ["next.config.mjs","server.mjs","worker.ts","node_modules/tsx/dist/cli.mjs","lib/mcp-core/gateway-core.mjs",".next/BUILD_ID",platform==="win32"?".runtime/node.exe":".runtime/node"]){
    if(!fs.statSync(path.join(root,file)).isFile())throw Error("Incomplete native package");
  }
  if(fs.readFileSync(path.join(root,".next/BUILD_ID"),"utf8").trim()!==manifest.buildId)throw Error("Package build identity mismatch");
  return manifest;
}
function readLockOwner(lock){
  const directory=fs.lstatSync(lock),file=path.join(lock,"owner.json");
  if(!directory.isDirectory()||directory.isSymbolicLink())throw Error("Update lock is not a directory");
  const entry=fs.lstatSync(file);
  if(!entry.isFile()||entry.isSymbolicLink()||entry.size>1024)throw Error("Invalid update lock owner");
  return JSON.parse(fs.readFileSync(file,"utf8"));
}
export function acquireUpdateLock(lock){
  try{fs.mkdirSync(lock);}
  catch(error){
    if(error.code!=="EEXIST")throw error;
    const owner=readLockOwner(lock);
    if(!Number.isSafeInteger(owner.pid)||owner.pid<1)throw Error("Update lock needs inspection");
    try{process.kill(owner.pid,0);throw Error("A native package update is already running");}
    catch(probe){if(probe.code!=="ESRCH")throw probe;}
    const stale=lock+".stale-"+randomUUID();fs.renameSync(lock,stale);fs.rmSync(stale,{recursive:true});fs.mkdirSync(lock);
  }
  const token=randomUUID();atomicJson(path.join(lock,"owner.json"),{pid:process.pid,token});
  return()=>{
    const owner=readLockOwner(lock);
    if(owner.pid===process.pid&&owner.token===token)fs.rmSync(lock,{recursive:true});
  };
}
export async function waitForPackageHealth(port, manifest, { attempts = 60, report = () => {} } = {}) {
  port = Number(port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error("Invalid web port");
  const origin = "http://127.0.0.1:" + port;
  const get = pathname => fetch(origin + pathname, { signal: AbortSignal.timeout(3000), redirect: "error" });
  let causes = [["app", "no health probe ran"]];
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      const [status, version, home] = await Promise.all([get("/api/status"), get("/api/system/version"), get("/")]);
      const state = await status.json().catch(() => null), identity = await version.json().catch(() => null), html = await home.text();
      const asset = html.match(/\/_next\/static\/[^"'<>\s]+\.js/)?.[0];
      if (status.ok && state?.worker?.ok && state.mcp?.ok && version.ok && identity && home.ok && asset &&
          (!manifest || (identity.release?.tag === manifest.tag && identity.release?.commit === manifest.commit))) {
        const script = await get(asset);
        if (script.ok && (await script.arrayBuffer()).byteLength > 0) return true;
        causes = [["app", "front-end asset returned HTTP " + script.status]];
      } else {
        // One cause per service, so a broken worker or gateway is not hidden behind the first web app failure.
        const app = !status.ok ? "/api/status returned HTTP " + status.status : !state ? "/api/status returned no JSON"
          : !version.ok ? "/api/system/version returned HTTP " + version.status : !identity ? "/api/system/version returned no JSON"
          : !home.ok ? "home page returned HTTP " + home.status : !asset ? "home page has no front-end asset"
          : manifest && identity.release?.tag !== manifest.tag ? "running release tag differs from the update"
          : manifest && identity.release?.commit !== manifest.commit ? "running release identity differs from the update" : null;
        // An error status without service details says nothing about worker or gateway.
        const reported = service => state && (status.ok || state[service]) && !state[service]?.ok;
        causes = [app && ["app", app], reported("worker") && ["worker", "worker is not healthy"], reported("mcp") && ["mcp", "MCP gateway is not healthy"]].filter(Boolean);
      }
    } catch (error) { causes = [["app", "health probe failed: " + (error?.cause?.code || error?.code || error?.name || "error")]]; /* Startup and rollback can briefly refuse connections. */ }
    if (attempt + 1 < attempts) await new Promise(resolve => setTimeout(resolve, 1000));
  }
  report(causes.slice(0, 3).map(([service, cause]) => service + ": " + shortCause(cause, 80)).join("; "));
  return false;
}

function readPreviousRelease(releases, pointer, platform, arch) {
  if (!pointer) return [null, null]; // V2 bootstrap installations can roll back to the original source.
  if (pointer.schemaVersion !== 1 || !/^v[0-9][A-Za-z0-9_.-]+$/.test(pointer.active)) {
    throw Error("Invalid native release pointer");
  }
  const root = path.join(releases, pointer.active);
  if (fs.realpathSync(root) !== root) throw Error("Symlinked native release");
  const { tag } = JSON.parse(fs.readFileSync(path.join(root, "package-manifest.json"), "utf8"));
  packageAssetName(tag, platform, arch);
  return [root, validatePackage(root, { tag, platform, arch })];
}

// Longer than any extraction and preflight, so a younger directory may still belong to a running update.
export const ORPHAN_SLOT_MIN_AGE_MS=60*60*1000;
// Removes slot and staging directories that an earlier run left behind (for example after a failed rollback).
// Call only while holding the update lock. Anything doubtful stays: no readable pointer, unknown process state,
// pointer or unfinished-journal targets, young or in-use directories, symlinks and unknown names.
export function removeOrphanedSlots({releases,pointer,journal,record=()=>{},minAgeMs=ORPHAN_SLOT_MIN_AGE_MS,now=Date.now(),references=liveProcessReferences()}){
  const result={removed:[],skipped:[]};
  const slot=name=>typeof name==="string"&&/^v[0-9][A-Za-z0-9_.-]+$/.test(name);
  if(!slot(pointer?.active)||(pointer.previous&&!slot(pointer.previous)))return{...result,reason:"No valid release pointer"};
  const unfinished=journal&&!["complete","rolled-back","preparing"].includes(journal.phase);
  const keep=unfinished&&typeof journal.target==="string"?[path.join(releases,journal.target)]:[];
  for(const [pattern,requiredFiles] of [[/^v[0-9][A-Za-z0-9_.-]+$/,["package-manifest.json"]],[/^staging-[a-f0-9-]{36}$/,[]]]){
    const pruned=pruneManagedReleases({root:releases,active:path.join(releases,pointer.active),previous:pointer.previous?path.join(releases,pointer.previous):null,keep,pattern,requiredFiles,minAgeMs,now,references,
      onRemove:name=>{result.removed.push(name);record("orphan-removed",undefined,name+": left by an earlier update, not the active, previous or an unfinished release, not in use");}});
    if(pruned.reason)return{...result,reason:pruned.reason};
    result.skipped.push(...pruned.skipped);
  }
  return result;
}

export async function activatePackage({installRoot,dataDir,tag,archive,manager,platform=process.platform,arch=process.arch,record=()=>{}}){
  installRoot=fs.realpathSync(installRoot);
  const releases=path.join(installRoot,".metis-releases");
  fs.mkdirSync(releases,{recursive:true,mode:0o755});
  if(fs.realpathSync(releases)!==releases)throw Error("Symlinked release storage");
  const releaseLock=acquireUpdateLock(path.join(releases,".update.lock"));
  const pointer=path.join(installRoot,".metis-release.json");
  const journal=path.join(dataDir,"metis-package-transaction.json");
  let old = null;
  let lastJournal = null;
  let previousRelease = [null, null];
  const stage=path.join(releases,"staging-"+randomUUID());
  let target,changed=false,stopped=false,stopping=false;
  const save=phase=>{atomicJson(journal,{schemaVersion:1,installRoot,phase,previousPointer:old,target:target?path.basename(target):null,updatedAt:new Date().toISOString()});record(phase);};
  try{
    old = fs.existsSync(pointer) ? JSON.parse(fs.readFileSync(pointer, "utf8")) : null;
    // A previous interrupted activation must be recovered before another request.
    if(fs.existsSync(journal)){
      const previous=JSON.parse(fs.readFileSync(journal,"utf8"));
      lastJournal=previous;
      if(!["complete","rolled-back","preparing"].includes(previous.phase)){
        if(previous.installRoot!==installRoot||previous.schemaVersion!==1)throw Error("Update journal target mismatch");
        const rollback=previous.previousPointer;
        const rollbackRelease = readPreviousRelease(releases, rollback, platform, arch);
        await manager.stop();
        if(rollback)atomicJson(pointer,rollback);else fs.rmSync(pointer,{force:true});
        await manager.start();
        if(!await manager.health(...rollbackRelease))throw Error("Interrupted-update rollback health check failed");
        old=rollback;record("recovered");
        lastJournal={...previous,phase:"rolled-back"};
      }
    }
    previousRelease = readPreviousRelease(releases, old, platform, arch);
    packageAssetName(tag,platform,arch);
    if(old){
      try{
        const cleaned=removeOrphanedSlots({releases,pointer:old,journal:lastJournal,record});
        const kept=cleaned.reason||(cleaned.skipped.length?"Kept recent or in-use directories: "+cleaned.skipped.join(", "):"");
        if(kept)record("cleanup-deferred",undefined,kept);
      }catch(cleanupError){record("cleanup-deferred",undefined,shortCause(cleanupError));}
    }
    save("preparing");
    await extractVerifiedPackage(archive,stage);
    const manifest=validatePackage(stage,{tag,platform,arch});
    await manager.preflight(stage,manifest);
    target=path.join(releases,tag+"-"+platform+"-"+arch+"-"+randomUUID().slice(0,8));
    // Package code contains no configuration/credentials and must be readable
    // by separately isolated agent OS users. Staging stays private until verified.
    fs.chmodSync(stage,0o755);
    fs.renameSync(stage,target);save("prepared");
    // All download/extraction/native checks finish before touching any service.
    stopping=true;await manager.stop();stopped=true;save("stopped");
    await manager.snapshot?.();
    changed=true;
    atomicJson(pointer,{schemaVersion:1,active:path.basename(target),previous:old?.active||null});
    save("activated");
    await manager.start();
    manager.healthCause=undefined;
    if(!await manager.health(target,manifest))throw Error("New native release failed health checks"+(manager.healthCause?" ("+shortCause(manager.healthCause,300)+")":""));
    save("complete");
    return{active:target,previous:old?.active?path.join(releases,old.active):installRoot,manifest};
  }catch(error){
    // A failed stop keeps its own error: the rollback would only repeat the failing stop. Best-effort restart in case some services already stopped.
    if(stopping&&!stopped){try{await manager.start();}catch{}}
    if(stopped){
      try{
        await manager.stop();
        if(changed){if(old)atomicJson(pointer,old);else fs.rmSync(pointer,{force:true});}
        await manager.start();
        if(!await manager.health(...previousRelease))throw Error("Rollback health check failed");
        save("rolled-back");changed=false;
        error.message+="; the previous version was restored";
      }catch(rollbackError){save("rollback-failed");throw new AggregateError([error,rollbackError],"Native update failed ("+shortCause(error,300)+") and rollback needs recovery ("+shortCause(rollbackError)+")");}
    }
    if(target && !changed)fs.rmSync(target,{recursive:true,force:true});
    throw error;
  }finally{
    fs.rmSync(stage,{recursive:true,force:true});
    releaseLock();
  }
}

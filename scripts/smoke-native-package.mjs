import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import net from "node:net";
import { randomBytes } from "node:crypto";
import { spawn,execFile,execFileSync } from "node:child_process";
import {promisify} from "node:util";
import { extractVerifiedPackage,validatePackage } from "./package-update-core.mjs";
const archive=path.resolve(process.argv[2]);
const temp=fs.mkdtempSync(path.join(os.tmpdir(),"metis-native-smoke-"));
const payload = path.join(temp, "extracted");
const install = path.join(temp, "install");
const data = path.join(temp, "data"), home = path.join(temp, "home");
fs.mkdirSync(data);fs.mkdirSync(home);
const children=[];
const execute=promisify(execFile);
async function freePort(){const server=net.createServer();await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));const port=server.address().port;await new Promise(resolve=>server.close(resolve));return port;}
try{
  await extractVerifiedPackage(archive, payload);
  const tag = JSON.parse(fs.readFileSync(path.join(payload, "package-manifest.json"), "utf8")).tag;
  const manifest = validatePackage(payload, { tag });
  const windows = process.platform === "win32";
  const bundled = path.join(payload, ".runtime", windows ? "node.exe" : "node");
  const bootstrap = windows ? path.join(temp, "node.exe") : bundled;
  if (windows) {
    fs.copyFileSync(bundled, bootstrap);
    if (!fs.statSync(path.join(payload, ".runtime", "MetisHost.exe")).isFile()) throw Error("No CI-built Windows service host");
  }
  const root = execFileSync(bootstrap, [path.join(payload, "scripts/native-install-bootstrap.mjs"), install, tag],
    { encoding: "utf8", timeout: 60000 }).trim();
  if (fs.existsSync(path.join(install, ".git")) || fs.existsSync(path.join(install, "node_modules"))) {
    throw Error("Fresh package installer created a source checkout");
  }
  const pointer = JSON.parse(fs.readFileSync(path.join(install, ".metis-release.json"), "utf8"));
  if (root !== path.join(install, ".metis-releases", pointer.active) || pointer.previous !== null) throw Error("Wrong initial package slot");
  console.log("NATIVE_INSTALL_INITIAL_SLOT_OK");
  const packageBefore=fs.readFileSync(path.join(root,"package.json"));
  const lockBefore=fs.readFileSync(path.join(root,"pnpm-lock.yaml"));
  const port=await freePort(),mcp=await freePort();
  const env={PATH:process.env.PATH,HOME:home,USERPROFILE:home,SYSTEMROOT:process.env.SYSTEMROOT,APPDATA:home,LOCALAPPDATA:home,TEMP:temp,TMP:temp,NODE_ENV:"production",
    AI_CHAT_ROOT:install,AI_CHAT_INSTALL_DIR:install,CHAT_DATA_DIR:data,PORT:String(port),MCP_PORT:String(mcp),AI_CHAT_HOST:"127.0.0.1",AI_CHAT_PUBLIC_URL:"http://127.0.0.1:"+port,
    NEXT_DIST_DIR:".next",AI_CHAT_ALLOW_ROOT_AGENTS:"false",AI_CHAT_AGENT_CWD:home,METIS_DOCKER:"0",
    AI_CHAT_INTERNAL_ORIGIN:"http://127.0.0.1:"+port,MCP_PUBLIC_URL:"http://127.0.0.1:"+mcp,MCP_BEARER_TOKEN:randomBytes(32).toString("hex")};
  // Preserve OS runtime metadata, not the CI account's credentials/config.
  for(const key of ["SystemRoot","WINDIR","SystemDrive","ComSpec","ProgramFiles","ProgramFiles(x86)","CommonProgramFiles","CommonProgramFiles(x86)","PATHEXT"]){
    if(process.env[key])env[key]=process.env[key];
  }
  if(process.platform==="win32"){
    env.PSModulePath=[path.join(process.env.SystemRoot,"System32","WindowsPowerShell","v1.0","Modules"),path.join(process.env.ProgramFiles,"WindowsPowerShell","Modules")].join(";");
    await execute("powershell.exe",["-NoProfile","-NonInteractive","-Command","$ProgressPreference='SilentlyContinue';Import-Module Microsoft.PowerShell.Security -ErrorAction Stop;'POWERSHELL_SECURITY_READY'"],{env,cwd:root,timeout:30000,windowsHide:true,maxBuffer:65536});
    console.log("WINDOWS_OS_SECURITY_CONTEXT_READY");
  }
  const node = path.join(install, ".runtime", windows ? "node.exe" : "bin/node");
  const launcher = path.join(install, "scripts", "run-installed-service.cjs");
  let output="";
  function start(args){
    const child=spawn(node,args,{cwd:root,env,detached:process.platform!=="win32",windowsHide:true,stdio:["ignore","pipe","pipe"]});
    child.stdout.on("data",chunk=>{output=(output+chunk).slice(-16000);});child.stderr.on("data",chunk=>{output=(output+chunk).slice(-16000);});
    children.push(child);
  }
  // Cold setup secures its token inside a SQLite transaction. Finish that once
  // before concurrent workers open the brand-new database (updates retain it).
  start([launcher, "app"]);
  const bootstrapEnd=Date.now()+90000;let bootstrapped=false;
  while(Date.now()<bootstrapEnd){
    if(children.some(child=>child.exitCode!==null))throw Error("Packaged app bootstrap exited: "+output);
    try{const version=await fetch("http://127.0.0.1:"+port+"/api/system/version",{signal:AbortSignal.timeout(2000)});if(version.ok){bootstrapped=true;break;}}catch{}
    await new Promise(resolve=>setTimeout(resolve,500));
  }
  if(!bootstrapped)throw Error("Packaged cold bootstrap did not finish: "+output);
  start([launcher, "mcp"]);
  start([launcher, "worker"]);
  const end=Date.now()+90000;let healthy=false;
  while(Date.now()<end){
    if(children.some(child=>child.exitCode!==null))throw Error("Packaged process exited: "+output);
    try{
      const response=await fetch("http://127.0.0.1:"+port+"/api/status",{signal:AbortSignal.timeout(2000)});
      const status=await response.json();
      if(response.ok&&status.worker?.ok&&status.mcp?.ok){
        const identity=await(await fetch("http://127.0.0.1:"+port+"/api/system/version")).json();
        if(identity.release?.tag!==manifest.tag||identity.release?.commit!==manifest.commit)throw Error("Served package identity mismatch");
        const html=await(await fetch("http://127.0.0.1:"+port+"/")).text();
        const asset=html.match(/\/_next\/static\/[^"'<>\s]+\.js/)?.[0];
        if(asset&&(await fetch("http://127.0.0.1:"+port+asset)).ok){healthy=true;break;}
      }
    }catch{}
    await new Promise(resolve=>setTimeout(resolve,500));
  }
  if(!healthy)throw Error("Packaged app/worker/gateway did not become healthy: "+output);
  if(!packageBefore.equals(fs.readFileSync(path.join(root,"package.json")))||!lockBefore.equals(fs.readFileSync(path.join(root,"pnpm-lock.yaml"))))throw Error("The native runtime attempted to install dependencies at startup");
  console.log("NATIVE_PACKAGE_REAL_APP_WORKER_GATEWAY_AND_ASSET_OK");
  console.log("NO_RUNTIME_DEPENDENCY_INSTALL_OK");
}finally{
  for(const child of children)if(child.pid)try{
    if(process.platform==="win32")execFileSync("taskkill.exe",["/PID",String(child.pid),"/T","/F"],{stdio:"ignore",windowsHide:true});
    else process.kill(-child.pid,"SIGTERM");
  }catch{}
  await new Promise(resolve=>setTimeout(resolve,500));
  for(const child of children)if(child.pid&&child.exitCode===null)try{if(process.platform!=="win32")process.kill(-child.pid,"SIGKILL");}catch{}
  fs.rmSync(temp,{recursive:true,force:true});
}

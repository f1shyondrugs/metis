import fs from "node:fs";
import path from "node:path";
import {spawn,execFile} from "node:child_process";
import {promisify} from "node:util";
const exec=promisify(execFile);
const env={PATH:"/usr/sbin:/usr/bin:/sbin:/bin",HOME:"/root"};
const overrides=["METIS_CLAUDE_CLI_SIGN_IN_URL","METIS_CLAUDE_CLI_ENROLL_SOCKET","METIS_CLAUDE_CODE_CLI"];

function rootControlled(file) {
  for(let p=file;;p=path.dirname(p)){
    const s=fs.lstatSync(p);
    if(s.uid!==0 || (s.mode&0o022) || (p===file?!s.isFile():!s.isDirectory()))return false;
    if(p==="/")return true;
  }
}
function configured(contents,key){
  const value=contents.split(/\r?\n/).find(s=>s.startsWith(key+"="))?.slice(key.length+1).trim();
  return value?.replace(/^["']|["']$/g,"");
}
export async function provisionClaude({stage,installed,service,root,data,archive,checksum}){
  if(!fs.existsSync(path.join(stage,"scripts/claude-native-install.py")))return; // pre-feature release
  const dotenv=fs.existsSync(path.join(root,".env"))?fs.readFileSync(path.join(root,".env"),"utf8"):"";
  if(overrides.some(k=>process.env[k]?.trim()||configured(dotenv,k)))return;
  const control=async(...args)=>(await exec("/usr/bin/systemctl",args,{env})).stdout.trim();
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,62}$/.test(service)) throw Error("Invalid native Claude installation name");
  const home=path.join("/usr/local/lib/metis-claude-native",service);
  const marker=path.join(home,"owner.json");
  const registered=fs.existsSync(marker)&&rootControlled(marker)?JSON.parse(fs.readFileSync(marker)):null;
  if(registered && (registered.install!==root||registered.service!==service))throw Error("Native Claude registration belongs to another installation");
  const publicUrl=configured(dotenv,"MCP_PUBLIC_URL")||process.env.MCP_PUBLIC_URL;
  const port=publicUrl?(new URL(publicUrl).port||"80"):configured(dotenv,"MCP_PORT")||process.env.MCP_PORT||String(registered?.mcpPort??8787);
  if(!/^[1-9][0-9]{0,4}$/.test(port)||Number(port)>65535||
     (publicUrl && ![ "http://127.0.0.1:"+port,"http://127.0.0.1:"+port+"/" ].includes(publicUrl)))
    throw Error("Expected an explicit loopback MCP gateway");
  const dir=configured(dotenv,"AI_CHAT_MCP_STATE_DIR")||process.env.AI_CHAT_MCP_STATE_DIR||
    path.join(data||configured(dotenv,"CHAT_DATA_DIR")||path.join(root,"data"),"mcp-state");
  const pointer=path.join(dir,"active-endpoint.json");
  const gateway=fs.existsSync(pointer)?pointer:registered?.gatewayFile||null;
  const peerUid=async()=>{
    const user=await control("show","-p","User","--value",service+".service");
    return (await exec("/usr/bin/id",["-u",user||"root"],{env})).stdout.trim();
  };
  if(registered){
    const same=[["scripts/claude-native-install.py","operator.py"],["services/claude-native/bridge.py","bridge.py"],
      ["services/claude-native/runtime.py","runtime.py"]].every(([source,target])=>{
      if(!fs.existsSync(path.join(home,target)))return false;
      const dest=fs.realpathSync(path.join(home,target));
      return dest.startsWith(home+"/")&&rootControlled(dest)&&fs.readFileSync(path.join(stage,source)).equals(fs.readFileSync(dest));
    });
    if(same && await control("is-active","metis-claude-"+service+".socket").catch(()=>"")==="active"){
      const peer=await peerUid();
      try{
        await exec("/usr/bin/python3",["-I","-B",path.join(home,"operator.py"),"check",
          "--service",service,"--install-dir",root,"--peer-uid",peer,"--mcp-port",port,...(gateway?["--gateway-file",gateway]:[])],{cwd:"/",env,timeout:35000});
        return;
      }catch{ /* repair using the authenticated package, or require operator maintenance below */ }
    }
  }
  const action=path.join(installed,"public/install/linux.sh");
  if(process.getuid()!==0||!rootControlled(path.join(installed,"scripts/claude-native-update.mjs"))||!rootControlled(action)||!rootControlled(path.join(installed,"scripts/package-update-runner.mjs")))
    throw Error("Native Claude needs operator provisioning from a trusted root-owned payload before this update; see docs/CLAUDE-NATIVE-INSTALL.md");
  const peer=await peerUid();
  const fd=fs.openSync(archive,"r");
  try{
    await new Promise((resolve,reject)=>{
      // The prepared CLI follows the managed Claude runtime that OAuth chats use.
      const managed=path.join(data||configured(dotenv,"CHAT_DATA_DIR")||path.join(root,"data"),"agent-runtimes","claude");
      const child=spawn("/bin/bash",[action,"--stage-claude-release",checksum,service,root,peer,port,...(gateway?[gateway]:[])],
        {cwd:"/",env:{...env,METIS_CLAUDE_MANAGED_RUNTIME:managed},stdio:[fd,"inherit","inherit"]});
      child.on("error",reject);
      child.on("exit",(code)=>code===0?resolve():reject(Error("Native Claude provisioning failed before service activation")));
    });
  }finally{fs.closeSync(fd);}
}

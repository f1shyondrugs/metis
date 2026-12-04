import { readShellSource } from "./helpers/read-shell-implementation.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import {mkdtempSync,readFileSync} from "node:fs";
import os from "node:os";import path from "node:path";
import {resolveSetupStep} from "../features/onboarding/setup-step";
const root=path.join(import.meta.dirname,".."),data=mkdtempSync(path.join(os.tmpdir(),"metis-onboard-"));
Object.assign(process.env,{CHAT_DATA_DIR:data,CHAT_DB_PATH:path.join(data,"test.sqlite"),AGENT_CWD:data,AI_CHAT_ROOT:data,CHAT_PASSWORD:"must-not-become-a-user"});
delete process.env.METIS_AI_BOOTSTRAP_PASSWORD;
const file=(name:string)=>readFileSync(path.join(root,name),"utf8");

test("admin-only setup keeps the existing protected bootstrap and completion contracts",()=>{
 const api=file("app/api/setup/route.ts"),wizard=file("features/onboarding/setup-wizard.tsx"),helper=file("server/auth/setup.ts"),urlStep=file("features/onboarding/setup-public-url-check.tsx");
 assert.match(api,/bootstrapSetupAccount/);assert.match(api,/markSetupComplete/);
 for(const text of ["Operator setup token","data/setup-token","AI_CHAT_SETUP_TOKEN",'action: "bootstrap", setupToken','action: "complete"','setSetupToken("")'])assert(wizard.includes(text),text);
 assert(helper.includes("setup_complete"));
 assert.match(wizard, /Run agents as/);
 assert.match(wizard, /osUsername: agentAccount/);
 assert.doesNotMatch(wizard, /Default workspace|Workspace directory|Workspace path/i);
 assert.match(wizard, /<SetupDisclosure label="Optional setup">[\s\S]*?<SetupPublicUrlCheck[\s\S]*?<SetupTranscriptImport[\s\S]*?<\/SetupDisclosure>/);
 assert.match(urlStep, /action: "check-public-url"/);
 assert.doesNotMatch(urlStep, /setupToken/);
 assert.doesNotMatch(wizard,/ProviderSetupDialog|OsUserField|makeAdmin|addPerson/);
 assert(!wizard.includes("/api/admin/users"));
});
test("legacy progress cannot restore removed user/provider setup screens",()=>{
 for(const saved of [undefined,null,"welcome","people","provider","ready","admin","complete","invalid"]){
  assert.equal(resolveSetupStep(false,saved),"admin");assert.equal(resolveSetupStep(true,saved),"public-url");
 }
});
test("onboarding keeps the shared stage and provider access inside the ordinary UI",()=>{
 const wizard=file("features/onboarding/setup-wizard.tsx"),stage=file("features/onboarding/onboarding-stage.tsx"),shell=readShellSource();
 assert.match(wizard,/OnboardingStage/);assert.match(stage,/mountOnboardingMotion/);
 assert.doesNotMatch(wizard,/ProviderSetupDialog/);
 assert(shell.includes("open={providerSetupOpen}"));assert(shell.includes("setProviderSetupOpen(true)"));
});
test("empty-instance onboarding remains before sign-in and legacy installs still bypass first-run",()=>{
 const shell=readShellSource(),status=file("app/api/status/route.ts");
 const start=shell.indexOf("setupStatus?.needed && !setupStatus.hasUsers");
 assert(start>=0&&shell.indexOf("if (!authed)",start)>start);
 assert(shell.includes("setupStatus.needed && authed"));assert(status.includes("setup: getSetupStatus"));
 assert(file("server/auth/setup.ts").includes("return userCount() > 0"));
});
test("CHAT_PASSWORD does not seed an admin or replace operator verification",async()=>{
 assert(!file("install/linux.sh").includes("CHAT_PASSWORD"));
 const {getDatabase}=await import("../server/db/sqlite"),{getSetupStatus}=await import("../server/auth/setup");
 assert.equal(Number((getDatabase().prepare("SELECT COUNT(*) AS n FROM users").get() as {n:number}).n),0);
 assert.equal(getSetupStatus().needed,true);
});

test("Server Variables saves a verified public share address only for a host admin",async(t)=>{
 const [auth,db,route,settings,proof,{default:dns},{default:https},{EventEmitter}]=await Promise.all([
  import("../server/auth/auth"),import("../server/db/sqlite"),import("../app/api/admin/system/server-variables/route"),
  import("../server/settings/public-base-settings"),import("../server/settings/public-base-check"),
  import("node:dns/promises"),import("node:https"),import("node:events"),
 ]);
 const password="synthetic-address-fixture";
 const admin=auth.createUser("address-admin",password),member=auth.createUser("address-member",password);
 db.getDatabase().prepare("UPDATE users SET is_admin=CASE WHEN id=? THEN 1 ELSE 0 END WHERE id IN (?,?)").run(admin.id,admin.id,member.id);
 const session=(name:string)=>"ai_chat_auth="+auth.authenticateUser(name,password)!.token;
 const host=session(admin.username),regular=session(member.username);
 const oldBase=settings.getPublicBaseUrl();
 function req(cookie?:string,publicUrl="https://metis-settings.example",origin:string|null="http://localhost") {
  return new Request("http://localhost/api/admin/system/server-variables",{
   method:"POST",body:JSON.stringify({publicUrl}),
   headers:{"content-type":"application/json",...(origin?{origin}:{}),...(cookie?{cookie}:{})},
  });
 }
 assert.equal((await route.POST(req())).status,401);
 assert.equal((await route.POST(req(regular))).status,403);
 assert.equal((await route.POST(req(host,undefined,null))).status,403);
 assert.equal((await route.POST(req(host,undefined,"https://other.example"))).status,403);
 assert.equal((await route.POST(req(host,"bad address"))).status,400);
 assert.deepEqual(await (await route.POST(req(host,"http://127.0.0.1:3100"))).json(),{check:{state:"unsafe_url"}});
 assert.deepEqual(settings.getPublicBaseUrl(),oldBase);

 t.mock.method(dns,"lookup",async()=>[{address:"93.184.216.34",family:4}]);
 let verified=false;
 t.mock.method(https,"request",(target:URL,_options:unknown,respond:(response:unknown)=>void)=>{
  const outbound=Object.assign(new EventEmitter(),{end(){
   const challenge=target.searchParams.get("challenge")!;
   respond({statusCode:204,headers:{"x-metis-instance-proof":verified?proof.signPublicBaseChallenge(challenge):"a".repeat(64)},destroy(){}});
  }});
  return outbound;
 });
 assert.deepEqual(await (await route.POST(req(host))).json(),{check:{state:"other_instance"}});
 assert.deepEqual(settings.getPublicBaseUrl(),oldBase);
 verified=true;
 const saved=await route.POST(req(host));
 assert.equal(saved.headers.get("cache-control"),"private, no-store");
 assert.deepEqual(await saved.json(),{check:{state:"verified"},base:{state:"configured",url:"https://metis-settings.example"}});
 assert.deepEqual(settings.getPublicBaseUrl(),{state:"configured",url:"https://metis-settings.example"});
});

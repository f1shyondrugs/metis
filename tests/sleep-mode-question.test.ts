import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after, before } from "node:test";
import { setTimeout as delay } from "node:timers/promises";

const dir = mkdtempSync(path.join(os.tmpdir(), "metis-sleep-question-"));
Object.assign(process.env, {
  CHAT_DATA_DIR: dir, CHAT_DB_PATH: path.join(dir, "chat.sqlite"),
  AGENT_CWD: dir, AI_CHAT_ROOT: dir, MCP_BEARER_TOKEN: "sleep-fixture-only",
});
delete process.env.AI_CHAT_JOB_ID;
delete process.env.AI_CHAT_WORKER_ID;
delete process.env.AI_CHAT_JOB_LEASE_TOKEN;
delete process.env.AI_CHAT_TEST_BYPASS_LEASE;
const loaded = Promise.all([
  import("../server/auth/auth"), import("../server/db/db-store"), import("../server/db/db-jobs"),
  import("../server/account/notification-store"), import("../server/runtime/sleep-mode-policy"),
  import("../app/api/internal/mcp-question/route"), import("../app/api/notifications/route"),
]);
let auth!: Awaited<typeof loaded>[0];
let store!: Awaited<typeof loaded>[1];
let jobs!: Awaited<typeof loaded>[2];
let prefs!: Awaited<typeof loaded>[3];
let policy!: Awaited<typeof loaded>[4];
let route!: Awaited<typeof loaded>[5];
let owner: string, other: string;
before(async () => {
  [auth,store,jobs,prefs,policy,route] = await loaded;
  owner = auth.createUser("sleep-owner", "fixture-password").id;
  other = auth.createUser("sleep-other", "fixture-password").id;
});
after(() => rmSync(dir, { recursive:true, force:true }));

function fixture(name: string) {
  const chat = store.createChat(name, undefined, owner);
  const job = jobs.enqueueJob({ chatId:chat.id, userId:owner, message:"Task" });
  const lease = jobs.claimNextJob({workerId:"sleep-fixture-worker"});
  assert.equal(lease?.id,job.id);
  assert.ok(lease.leaseToken);
  const headers: Record<string,string> = {
    authorization:"Bearer sleep-fixture-only","content-type":"application/json",
    "x-ai-chat-id":chat.id,"x-ai-chat-user-id":owner,"x-ai-chat-job-id":job.id,
    "x-ai-chat-worker-id":"sleep-fixture-worker","x-ai-chat-lease-token":lease.leaseToken,
  };
  return {chat,job,call: (body:object, extra?:Record<string,string>, signal?:AbortSignal) =>
    route.POST(new Request("http://localhost/api/internal/mcp-question", {
      method:"POST",headers:{...headers,...extra},body:JSON.stringify(body),signal,
    }))};
}

const ordinary = { title:"Choose a layout", questions:[{ key:"layout", question:"Preferred layout?", type:"text" }] };

test("Sleep Mode is opt-in and account-scoped; guidance never grants approval", () => {
  assert.equal(policy.sleepModeActive(owner),false);
  assert.equal(policy.sleepModeRunInstruction(other),"");
  prefs.setNotificationPrefs(owner,{sleepMode:true});
  assert.equal(policy.sleepModeActive(owner),true);
  assert.match(policy.sleepModeRunInstruction(owner),/not approval/);
  assert.match(policy.sleepModeRunInstruction(owner),/protected credential flows/);
  assert.equal(policy.sleepModeActive(other),false);
  assert.equal(policy.sleepModeRunInstruction(undefined),"");
});

test("Sleep Mode may only be changed on the authenticated account and compatible origin", async () => {
  const notifications=(await loaded)[6];
  const login=auth.authenticateUser("sleep-owner", "fixture-password");
  assert.ok(login?.token);
  const call=(origin:string)=>notifications.PATCH(new Request("http://localhost/api/notifications", {
    method:"PATCH",headers:{cookie:"ai_chat_auth="+login.token,origin,"content-type":"application/json"},
    body:JSON.stringify({sleepMode:true}),
  }));
  prefs.setNotificationPrefs(owner,{sleepMode:false});
  assert.equal((await call("https://unrelated.invalid")).status,403);
  assert.equal(policy.sleepModeActive(owner),false);
  assert.equal((await call("http://localhost")).status,200);
  assert.equal(policy.sleepModeActive(owner),true);
  assert.equal(policy.sleepModeActive(other),false);
});

test("sleeping ordinary questions leave the current leased run and chat unblocked", async () => {
  prefs.setNotificationPrefs(owner,{sleepMode:true});
  const f=fixture("Ordinary question");
  try {
    const before=jobs.getJob(f.job.id)?.status;
    const response=await f.call(ordinary);
    assert.equal(response.status,409);
    assert.equal((await response.json()).code,"sleep_mode");
    assert.equal(jobs.getJob(f.job.id)?.status,before);
    assert.ok(!store.getChat(f.chat.id,owner)?.pendingQuestion);
    const credentials=await f.call({questions:[{key:"password",question:"Password",type:"text"}]});
    assert.equal(credentials.status,400);
    assert.ok(!store.getChat(f.chat.id,owner)?.pendingQuestion);
  } finally { jobs.updateJob(f.job.id,{status:"cancelled"}); }
});

test("sleeping still requires the existing mandatory mode confirmation; it does not grant it", async () => {
  prefs.setNotificationPrefs(owner,{sleepMode:true});
  const f=fixture("Mandatory mode decision"), controller=new AbortController();
  const promise=f.call({ ...ordinary, title:"Switch this chat's mode?" },{"x-ai-chat-control-tool":"request_mode_change"},controller.signal);
  try {
    let pending=store.getChat(f.chat.id,owner)?.pendingQuestion;
    for(let i=0;!pending&&i<100;i++){await delay(20);pending=store.getChat(f.chat.id,owner)?.pendingQuestion;}
    assert.ok(pending?.questionId);
    assert.equal(jobs.getJob(f.job.id)?.status,"waiting_input");
    assert.ok(!pending.ordinaryUploads);
  } finally {
    controller.abort();
    const response=await promise;
    assert.equal(response.status,499);
    jobs.updateJob(f.job.id,{status:"cancelled"});
  }
});

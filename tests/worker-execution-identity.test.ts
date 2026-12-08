import assert from "node:assert/strict";
import { test } from "node:test";
import fs from "node:fs/promises";
import {mkdtempSync} from "node:fs";
import os from "node:os";
import path from "node:path";
import {createServer} from "node:http";
import type {AgentJob} from "../server/chats/jobs";

const temp=mkdtempSync(path.join(os.tmpdir(),"metis-worker-proof-qa-"));
Object.assign(process.env,{NODE_ENV:"production",CHAT_DATA_DIR:temp,CHAT_DB_PATH:path.join(temp,"qa.db"),
  AI_CHAT_ROOT:temp,AI_CHAT_INSTALL_DIR:temp,AGENT_CWD:temp,METIS_NATIVE_ISOLATION:"1",
  MCP_BEARER_TOKEN:"qa-only-internal-key"});
test.after(()=>fs.rm(temp,{recursive:true,force:true}));

test("worker proof uses only a local, nonredirecting broker and is checked against the exact run", async (t) => {
  const values: Record<string, unknown> = {
    ownerId:"qa-owner",chatId:"qa-chat",jobId:"qa-job",
    identity:{username:"qa-user",uid:59126,gid:59126,workspaceRoot:"/home/qa-user",home:"/home/qa-user"}
  };
  let action: "ok"|"redirect" = "ok";
  let observed = false, redirects = 0;
  const server = createServer((req,res)=>{
    if (req.url === "/redirect") {redirects++; res.writeHead(204).end();return;}
    assert.equal(req.method,"POST");
    assert.equal(req.url,"/api/internal/worker-execution-identity");
    assert.equal(req.headers.authorization,"Bearer qa-only-internal-key");
    assert.equal(req.headers["x-ai-chat-lease-token"],"qa-only-lease");
    assert.equal(req.headers["x-ai-chat-user-id"],"qa-owner");
    observed = true;
    if(action==="redirect"){res.writeHead(307,{Location:"/redirect"}).end();return;}
    res.writeHead(200,{"content-type":"application/json"}).end(JSON.stringify(values));
  });
  await new Promise<void>(r=>server.listen(0,"127.0.0.1",r));
  t.after(()=>new Promise<void>(r=>{server.closeAllConnections();server.close(()=>r());}));
  const addr=server.address(); assert(addr && typeof addr==="object");
  Object.assign(process.env,{AI_CHAT_INTERNAL_ORIGIN:`http://127.0.0.1:${addr.port}`,MCP_BEARER_TOKEN:"qa-only-internal-key",
    AI_CHAT_WORKER_ID:"qa-worker",AI_CHAT_JOB_LEASE_TOKEN:"qa-only-lease"});
  const {requestWorkerExecutionIdentity}=await import("../server/runtime/worker-execution-identity");
  const job={id:"qa-job",chatId:"qa-chat",userId:"qa-owner"} as AgentJob;
  assert.equal((await requestWorkerExecutionIdentity(job)).uid,59126);
  assert(observed);
  values.ownerId="not-owner";
  await assert.rejects(requestWorkerExecutionIdentity(job),/does not match/);
  values.ownerId=job.userId;
  action="redirect";
  await assert.rejects(requestWorkerExecutionIdentity(job));
  assert.equal(redirects,0);
  delete process.env.AI_CHAT_JOB_LEASE_TOKEN;
  await assert.rejects(requestWorkerExecutionIdentity(job),/current job lease/);
});

test("internal identity route rejects inactive leases, cross-chat claims and missing bearer before reaching OS mapping", async () => {
  // This route can never succeed in this synthetic DB: no host user or credentials are provisioned.
  const {createUser}=await import("../server/auth/auth");
  const {createChat}=await import("../server/db/db-store");
  const {enqueueJob,claimNextJob}=await import("../server/db/db-jobs");
  const {POST}=await import("../app/api/internal/worker-execution-identity/route");
  const owner=createUser("worker-proof-fixture","throwaway-fixture-password").id;
  const {id:chatId}=createChat("proof fixture",undefined,owner);
  const j=enqueueJob({chatId,userId:owner,modelId:"compatible::qa",message:"Synthetic fixture",attachments:[]});
  const lease=claimNextJob({workerId:"qa-worker"});
  assert(lease && lease.id===j.id && lease.leaseToken);
  const headers={Authorization:"Bearer qa-only-internal-key","x-ai-chat-id":chatId,"x-ai-chat-user-id":owner,
    "x-ai-chat-job-id":j.id,"x-ai-chat-worker-id":"qa-worker","x-ai-chat-lease-token":lease.leaseToken};
  for(const delta of [{"Authorization":"Bearer wrong"},{"x-ai-chat-id":"foreign-chat"},{"x-ai-chat-user-id":"foreign-owner"},
    {"x-ai-chat-lease-token":"stale"},{"x-ai-chat-worker-id":"unrelated"},{}] as Record<string,string>[]) {
    const result=await POST(new Request("http://127.0.0.1/api/internal/worker-execution-identity",{method:"POST",headers:{...headers,...delta}}));
    assert.equal(result.status,403);
    assert.deepEqual(await result.json(),{error:"Execution identity unavailable"});
  }
});

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";

const root = mkdtempSync(path.join(os.tmpdir(), "metis-btw-context-"));
Object.assign(process.env, {
  AI_CHAT_ROOT: root, CHAT_DATA_DIR: root, CHAT_DB_PATH: path.join(root, "chat.sqlite"),
  AGENT_CWD: root, CHAT_PASSWORD: "", METIS_AI_BOOTSTRAP_PASSWORD: "",
  MCP_BEARER_TOKEN: "synthetic-btw-context-token", AI_CHAT_INTERNAL_ORIGIN: "http://127.0.0.1:1",
});
delete process.env.AI_CHAT_TEST_BYPASS_LEASE;
const setup = Promise.all([
  import("../server/auth/auth"), import("../server/db/db-store"), import("../server/db/sqlite"),
  import("../server/db/db-jobs"), import("../app/api/chats/[id]/side-question/route"),
  import("../app/api/internal/run-context/route"), import("../server/chats/run-context"),
]);
after(async () => { (await setup)[2].getDatabase().close(); rmSync(root, { recursive: true, force: true }); });

test("run context reaches its own native tool/model boundary without altering the chat, job or queue", async t => {
  const [auth, chats, db, jobs, publicRoute, internalRoute, inbox] = await setup;
  const owner = auth.createUser("btw-context-owner", "synthetic-password");
  const stranger = auth.createUser("btw-context-stranger", "synthetic-password");
  const chat = chats.createChat("Main task", undefined, owner.id);
  const decoy = chats.createChat("Another task", undefined, owner.id);
  const token = auth.createUserSession(owner.id).token, otherToken = auth.createUserSession(stranger.id).token;
  chats.saveChat({ ...chat, sessionState: { modeId: "agent", goal: "Keep going", input: "Keep this draft" } });
  const queued = jobs.enqueueJob({ chatId: chat.id, userId: owner.id, message: "Original task" });
  const lease = jobs.claimNextJob({ workerId: "btw-worker" })!;
  assert.equal(lease.id, queued.id);
  const before = chats.getChat(chat.id, owner.id);
  const beforeJob = jobs.getJob(lease.id);
  const send = (payload: unknown, cookie = token, origin = "http://localhost", chatId = chat.id) =>
    publicRoute.POST(new Request("http://localhost/api/chats/" + chatId + "/side-question", {
      method: "POST", headers: { "content-type": "application/json", cookie: "ai_chat_auth=" + cookie, origin },
      body: JSON.stringify(payload),
    }), { params: Promise.resolve({ id: chatId }) });
  const payload = { requestId: randomUUID(), jobId: lease.id, context: "Fixture constraint: report only the confirmed serial number." };
  assert.equal((await send(payload, otherToken)).status, 404);
  assert.equal((await send(payload, token, "https://foreign.test")).status, 403);
  assert.equal((await send({ ...payload, jobId: "different-run" })).status, 409);
  assert.equal((await send({ ...payload, question: "Side question" })).status, 400);
  const shared = chats.createChat("Incognito", undefined, owner.id, undefined, { incognito: true });
  assert.equal((await send(payload, token, "http://localhost", shared.id)).status, 404);

  const nativeHeaders = {
    authorization: "Bearer " + process.env.MCP_BEARER_TOKEN,
    "x-ai-chat-id": chat.id, "x-ai-chat-user-id": owner.id, "x-ai-chat-job-id": lease.id,
    "x-ai-chat-worker-id": lease.leaseOwner!, "x-ai-chat-lease-token": lease.leaseToken!,
  };
  const getContext = (headers: Record<string,string>) =>
    internalRoute.POST(new Request("http://127.0.0.1:1/api/internal/run-context", { method:"POST", headers }));
  const gateway = await import("../packages/mcp-gateway/src/dispatch/gateway-core.mjs");
  const nativeToolResult = { content: [{ type: "text", text: "original tool payload" }] };
  let release!: () => void;
  const tool = new Promise<typeof nativeToolResult>(resolve => { release = () => resolve(nativeToolResult); });
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const req = new Request(input, init);
    assert.equal(new URL(req.url).pathname, "/api/internal/run-context");
    return internalRoute.POST(req);
  });
  const gatewayContext = { jobId: lease.id, chatId: chat.id, userId: owner.id, workerId: lease.leaseOwner, leaseToken: lease.leaseToken };
  const buffered = gateway.dispatchNativeRunTool("read_file", {}, { context: gatewayContext }, () => tool);
  assert.equal((await send(payload)).status, 202);
  assert.equal((await send(payload)).status, 202);
  assert.equal((await send({ ...payload, context:"Replacement text" })).status, 409);

  assert.equal((await getContext({ ...nativeHeaders, "x-ai-chat-id": decoy.id })).status, 401);
  assert.equal((await getContext({ ...nativeHeaders, "x-ai-chat-user-id": stranger.id })).status, 401);
  assert.equal((await getContext({ ...nativeHeaders, "x-ai-chat-lease-token": "stale" })).status, 401);
  release();
  const result = await buffered;
  assert.deepEqual(result.content[0], nativeToolResult.content[0]);
  assert.match(result.content[1]?.text || "", /Continue the original task/);
  assert.ok(result.content[1]?.text.includes(payload.context));
  assert.equal(result.content.length, 2);
  assert.deepEqual(await gateway.dispatchNativeRunTool("read_file", {}, {context: gatewayContext}, async () => nativeToolResult), nativeToolResult);

  Object.assign(process.env, { AI_CHAT_JOB_ID:lease.id, AI_CHAT_WORKER_ID:lease.leaseOwner, AI_CHAT_JOB_LEASE_TOKEN:lease.leaseToken });
  t.after(() => { for (const key of ["AI_CHAT_JOB_ID","AI_CHAT_WORKER_ID","AI_CHAT_JOB_LEASE_TOKEN"]) delete process.env[key]; });
  assert.ok(inbox.readWorkerBtwContext(lease.id, chat.id, owner.id)?.includes(payload.context));
  assert.equal(inbox.readWorkerBtwContext(lease.id,decoy.id,owner.id),undefined);
  assert.equal(inbox.readWorkerBtwContext(lease.id,chat.id,stranger.id),undefined);
  assert.deepEqual(chats.getChat(chat.id, owner.id), before);
  assert.deepEqual(jobs.getJob(lease.id), beforeJob);

  for(let n=0;n<5;n++) assert.equal((await send({...payload,requestId:randomUUID(),context:"Additional note " + n})).status,202);
  assert.equal((await send({...payload,requestId:randomUUID()})).status,429);
  jobs.updateJob(lease.id,{status:"completed"},{control:true});
  assert.equal(db.getDatabase().prepare("SELECT COUNT(*) AS count FROM run_context_notes").get()?.count,0);
  assert.equal((await send(payload)).status,409);
  const following = jobs.enqueueJob({chatId:chat.id,userId:owner.id,message:"Future turn"});
  assert.notEqual(following.id,lease.id);
  t.after(() => { jobs.cancelAgentJob(following.id,owner.id); });
  assert.equal((await send(payload)).status,409);
  assert.equal(db.getDatabase().prepare("SELECT COUNT(*) AS count FROM run_context_notes").get()?.count,0);
});

test("an inline question seen at a real delivery boundary is not scheduled again at completion",async t=>{
  const [auth,chats,db,jobs,api,internal,inbox]=await setup;
  const owner=auth.createUser("btw-inline-boundary","synthetic-password"), token=auth.createUserSession(owner.id).token;
  for (const kind of ["sdk","native"] as const) {
    const chat=chats.createChat("Inline "+kind,undefined,owner.id);
    const queued=jobs.enqueueJob({chatId:chat.id,userId:owner.id,message:"Original task"});
    const lease=jobs.claimNextJob({workerId:"btw-"+kind})!;
    assert.equal(queued.id,lease.id);
    const question="How many samples for "+kind+"?";
    const files=await import("../server/workspaces/file-upload-store");
    const file=files.createUpload(owner.id,{name:"sample.txt",mimeType:"text/plain",size:6});
    await files.appendUpload(owner.id,file.id,0,new Response("sample").body);
    files.completeUpload(owner.id,file.id);
    const r=await api.POST(new Request("http://localhost/api/chats/"+chat.id+"/side-question",{method:"POST",
      headers:{cookie:"ai_chat_auth="+token,origin:"http://localhost","content-type":"application/json"},
      body:JSON.stringify({jobId:lease.id,requestId:randomUUID(),question,uploadIds:[file.id]})}),{params:Promise.resolve({id:chat.id})});
    assert.equal(r.status,202);
    if (kind==="sdk") {
      Object.assign(process.env,{AI_CHAT_JOB_ID:lease.id,AI_CHAT_WORKER_ID:lease.leaseOwner,AI_CHAT_JOB_LEASE_TOKEN:lease.leaseToken});
      try {const context=inbox.readWorkerBtwContext(lease.id,chat.id,owner.id); assert.ok(context?.includes(question) && context.includes(file.id));}
      finally {for(const k of ["AI_CHAT_JOB_ID","AI_CHAT_WORKER_ID","AI_CHAT_JOB_LEASE_TOKEN"])delete process.env[k];}
    } else {
      const offer=()=>internal.POST(new Request("http://localhost/api/internal/run-context",{method:"POST",headers:{
        Authorization:"Bearer "+process.env.MCP_BEARER_TOKEN,"x-ai-chat-id":chat.id,"x-ai-chat-user-id":owner.id,
        "x-ai-chat-job-id":lease.id,"x-ai-chat-worker-id":lease.leaseOwner!,"x-ai-chat-lease-token":lease.leaseToken!}}));
      const {context}=await (await offer()).json();
      assert.ok(context.includes(question) && context.includes(file.id));
      assert.equal((await (await offer()).json()).context,undefined);
    }
    assert.equal(jobs.commitWithUserInputContinuation(lease.id,()=>{jobs.updateJob(lease.id,{status:"completed"});}),"completed");
    assert.equal(db.getDatabase().prepare("SELECT COUNT(*) AS n FROM run_context_notes WHERE job_id=?").get(lease.id)?.n,0);
  }
});

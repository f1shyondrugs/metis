import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

test("goal-only PATCH preserves a newer draft in a second session and stays account-scoped", async t => {
  const root = mkdtempSync(path.join(tmpdir(), "metis-goal-command-"));
  Object.assign(process.env, { AI_CHAT_ROOT:root, AGENT_CWD:root, CHAT_DATA_DIR:root,
    CHAT_DB_PATH:path.join(root,"chat.sqlite"), CHAT_PASSWORD:"", METIS_AI_BOOTSTRAP_PASSWORD:"", CHAT_LEGACY_HEADER_AUTH:"false" });
  for(const key of ["AI_CHAT_JOB_ID","AI_CHAT_WORKER_ID","AI_CHAT_JOB_LEASE_TOKEN"]) delete process.env[key];
  const [auth,store,sqlite,route] = await Promise.all([
    import("../server/auth/auth"),import("../server/db/db-store"),import("../server/db/sqlite"),import("../app/api/chats/[id]/route"),
  ]);
  t.after(()=>{sqlite.getDatabase().close();rmSync(root,{recursive:true,force:true});});
  const owner=auth.createUser("goal-owner","synthetic-owner-password");
  const other=auth.createUser("goal-foreign","synthetic-foreign-password");
  const cookie=(id:string)=>auth.CHAT_COOKIE+"="+auth.createUserSession(id).token;
  const a=cookie(owner.id), b=cookie(owner.id), foreign=cookie(other.id);
  assert.notEqual(a,b);
  const chat=store.createChat("Synthetic goal",undefined,owner.id);
  const url="http://fixture/api/chats/"+chat.id;
  const params={params:Promise.resolve({id:chat.id})};
  const patch=(session:string,sessionState:object)=>route.PATCH(new Request(url,{
    method:"PATCH",headers:{cookie:session,"content-type":"application/json"},body:JSON.stringify({sessionState})
  }),params);
  assert.equal((await patch(b,{input:"Newer draft from second session",browserUrl:"https://fixture.invalid/"})).status,200);
  const goal={goal:"Check the fixtures",goalReferences:[]};
  assert.equal((await patch(foreign,goal)).status,404);
  assert.equal((await patch(a,goal)).status,200);
  const response=await route.GET(new Request(url,{headers:{cookie:b}}),params);
  assert.equal(response.status,200);
  const saved=(await response.json()).chat;
  assert.equal(saved.sessionState.goal,goal.goal);
  assert.equal(saved.sessionState.input,"Newer draft from second session");
  assert.equal(saved.sessionState.browserUrl,"https://fixture.invalid/");
  assert.deepEqual(saved.messages,[],"setting a goal does not create or send a message");
  assert.equal((await patch(a,{goal:null,goalReferences:[]})).status,200);
  assert.equal(store.getChat(chat.id,owner.id)?.sessionState?.goal,undefined);
  assert.equal(store.getChat(chat.id,owner.id)?.sessionState?.input,"Newer draft from second session");
});

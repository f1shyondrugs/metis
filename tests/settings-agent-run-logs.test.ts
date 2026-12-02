import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";

const root = mkdtempSync(path.join(os.tmpdir(), "metis-run-log-"));
Object.assign(process.env, { CHAT_DATA_DIR:root, CHAT_DB_PATH:path.join(root,"chat.sqlite"),
  AI_CHAT_ROOT:root, AGENT_CWD:root, CHAT_LEGACY_HEADER_AUTH:"false",
  CHAT_PASSWORD:"", METIS_AI_BOOTSTRAP_PASSWORD:"" });
after(() => rmSync(root,{recursive:true,force:true}));

test("account logs expose only safe outcomes of the owner's personal non-incognito runs", async () => {
  const [auth,chats,db,route,projects] = await Promise.all([
    import("../server/auth/auth"), import("../server/db/db-store"), import("../server/db/sqlite"),
    import("../app/api/error-logs/summary/route"), import("../server/projects/projects"),
  ]);
  const owner=auth.createUser("synthetic-run-owner","synthetic-password"),
    other=auth.createUser("synthetic-run-other","synthetic-password");
  const mine=chats.createChat("Private prompt",undefined,owner.id),
    foreign=chats.createChat("Other private prompt",undefined,other.id),
    incognito=chats.createChat("Incognito prompt",undefined,owner.id,undefined,{incognito:true});
  const project=projects.createProject({ownerId:owner.id,name:"Synthetic project"});
  const team=chats.createChat("Project prompt",undefined,owner.id,undefined,{projectId:project.id});
  const now=Date.now()-1000;
  const insert=db.getDatabase().prepare(
    "INSERT INTO jobs(id,chat_id,user_id,data,status,updated_at) VALUES(?,?,?,?,?,?)");
  const seed=(chatId:string,userId:string,status:string,ts:number)=>
    insert.run(randomUUID(),chatId,userId,JSON.stringify({message:"secret prompt",result:"secret result"}),status,new Date(ts).toISOString());
  seed(mine.id,owner.id,"completed",now);
  seed(mine.id,owner.id,"cancelled",now-5);
  seed(mine.id,owner.id,"interrupted",now-10);
  seed(mine.id,owner.id,"error",now-15);
  seed(mine.id,owner.id,"running",now+1);
  seed(mine.id,other.id,"completed",now+2);
  seed(foreign.id,owner.id,"completed",now+3);
  seed(foreign.id,other.id,"completed",now+4);
  seed(incognito.id,owner.id,"completed",now+5);
  seed(team.id,owner.id,"completed",now+6);
  seed(mine.id,owner.id,"completed",now-8*86_400_000);
  seed(mine.id,owner.id,"completed",now+60_000);
  const token=auth.createUserSession(owner.id).token;
  const read=(query:string,authenticated=true)=>route.GET(new Request("http://fixture/api/error-logs/summary?"+query,{
    headers:authenticated?{cookie:auth.CHAT_COOKIE+"="+token}:{},
  }));
  const expected = ["info","info","warn","error"].map((level,i)=>({ts:now-i*5,level,source:"agent-runs"}));
  assert.equal((await read("source=agent-runs",false)).status,401);
  const response=await read("source=agent-runs&userId="+other.id);
  assert.equal(response.status,200);
  assert.match(response.headers.get("cache-control")!,/private.*no-store/);
  assert.deepEqual(await response.json(),{logs:expected});
  assert.deepEqual(await (await read("source=agent-runs&level=warn")).json(),{logs:[expected[2]]});
  assert.deepEqual(await (await read("source=agent-runs&details=1")).json(), {
    logs: expected.map((event, index) => ({ ...event, detail: { message: [
      "The agent run completed.",
      "The agent run was cancelled.",
      "The agent run was interrupted before it finished.",
      "The agent run failed. This event only reports the outcome.",
    ][index] } })),
  });
  assert.deepEqual(await (await read("source=agent-runs&level=info&limit=1")).json(),{logs:[expected[0]]});
  assert.deepEqual(await (await read("source=agent-runs&since="+(now+1))).json(),{logs:[]});
  const all=await (await read("")).json();
  assert.deepEqual(all.logs.filter((row:{source:string})=>row.source==="agent-runs"),expected);
});

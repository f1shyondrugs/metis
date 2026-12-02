import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("both browser HTTP methods preserve retryable capacity and inactive codes", async t => {
  const dir = mkdtempSync(join(tmpdir(),"metis-browser-http-"));
  Object.assign(process.env,{ CHAT_DATA_DIR:dir, CHAT_DB_PATH:join(dir,"chat.sqlite"), AI_CHAT_INTERNAL_TOKEN:"fixture-internal-token" });
  t.after(() => rmSync(dir,{recursive:true,force:true}));
  const auth = await import("../server/auth/auth");
  const route = await import("../app/api/browser/route");
  auth.createUser("fixture","synthetic-password");
  const cookie = "ai_chat_auth=" + auth.authenticateUser("fixture","synthetic-password")!.token;
  let outcome: {code:string;status:number};
  t.mock.method(globalThis,"fetch",async (url:string) => {
    assert.match(url,/\/__internal\/browser-engine$/);
    return Response.json({code:outcome.code,error:"Synthetic admission outcome"},{status:outcome.status});
  });
  const headers = {cookie,"content-type":"application/json"};
  for (outcome of [{code:"browser_capacity",status:429},{code:"browser_inactive",status:409}]) {
    const get = new Request("http://127.0.0.1/api/browser?chatId=fixture-chat",{headers});
    const post = new Request("http://127.0.0.1/api/browser",{headers,method:"POST",body:JSON.stringify({chatId:"fixture-chat",action:"navigate"})});
    for (const response of [await route.GET(get),await route.POST(post)]) {
      assert.equal(response.status,outcome.status);
      assert.equal(response.headers.get("retry-after"),outcome.status===429?"2":null);
      assert.deepEqual(await response.json(),{error:"Synthetic admission outcome",code:outcome.code});
    }
  }
});

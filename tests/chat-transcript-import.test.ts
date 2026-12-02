import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import { chatTranscriptSchema, decodeImportedChatText, encodeImportedChatText, localChatTranscriptMaxBytes, parseLocalChatTranscript } from "../features/chat/session/chat-transcript";

const root=mkdtempSync(path.join(os.tmpdir(),"metis-transcript-import-"));
Object.assign(process.env,{CHAT_DATA_DIR:root,CHAT_DB_PATH:path.join(root,"chat.sqlite"),AI_CHAT_ROOT:root,AGENT_CWD:root,
  CHAT_PASSWORD:"",CHAT_LEGACY_HEADER_AUTH:"false",METIS_AI_BOOTSTRAP_PASSWORD:""});
after(()=>rmSync(root,{recursive:true,force:true}));

const plain="A literal ![picture](https://example.invalid/track), www.example.invalid, <script>text</script>\n" + "```html-preview\nexample\n```";
const payload={format:"metis-chat-text-v1",title:"Reviewed fixture",messages:[{role:"user",text:"Größe checken."},{role:"assistant",text:plain}]};

test("portable input is strict and at-rest content has no active markup syntax",()=>{
  assert.ok(chatTranscriptSchema.safeParse(payload).success);
  for(const invalid of [
    {...payload,ownerId:"other"}, {...payload,messages:[{role:"developer",text:"Not allowed"}]},
    {...payload,messages:[{role:"assistant",text:"x",tools:[{name:"no"}]}]},
    {...payload,messages:[{role:"user",text:"é".repeat(16_385)}]},
    {...payload,messages:[{role:"user",text:"\uD800"}]},
  ]) assert.equal(chatTranscriptSchema.safeParse(invalid).success,false);
  assert.match(encodeImportedChatText(plain),/^[A-Za-z0-9%]+$/u);
  assert.equal(decodeImportedChatText(encodeImportedChatText(plain)),plain);
});

test("local file preview accepts Codex and Metis, never raw metadata or tools in the import payload", () => {
  const raw = [
    {type:"session_meta",payload:{cwd:"/private/cwd",id:"untrusted-metadata"}},
    {type:"response_item",payload:{type:"function_call",arguments:"must stay local"}},
    {type:"event_msg",payload:{type:"user_message",message:payload.messages[0].text}},
    {type:"event_msg",payload:{type:"agent_message",message:payload.messages[1].text}},
  ].map(line => JSON.stringify(line)).join("\n");
  const parsed = parseLocalChatTranscript("sample.JSONL", raw);
  assert.deepEqual(parsed, {...payload,title:"Codex transcript"});
  assert.equal(JSON.stringify(parsed).includes("must stay local"), false);
  assert.deepEqual(parseLocalChatTranscript("sample.json", JSON.stringify(payload)), payload);
  assert.equal(parseLocalChatTranscript("sample.txt", raw), null);
  assert.equal(parseLocalChatTranscript("sample.jsonl", "malformed"), null);
  assert.equal(localChatTranscriptMaxBytes("sample.jsonl"), 16 * 1024 * 1024);
  assert.equal(localChatTranscriptMaxBytes("sample.json"), 4 * 1024 * 1024);
});

test("authenticated, same-origin import creates just a private idle chat with ordered text",async()=>{
  const [auth, store, db, route]=await Promise.all([
    import("../server/auth/auth"),import("../server/db/db-store"),import("../server/db/sqlite"),import("../app/api/chats/import/route")
  ]);
  const owner=auth.createUser("import-owner","synthetic-password"),stranger=auth.createUser("import-stranger","synthetic-password");
  const cookie=auth.CHAT_COOKIE+"="+auth.createUserSession(owner.id).token;
  const request=(data:unknown,cookieValue=cookie,origin="http://fixture")=>new Request("http://fixture/api/chats/import",{
    method:"POST",headers:{"content-type":"application/json",cookie:cookieValue,origin},body:JSON.stringify(data),
  });
  assert.equal((await route.POST(request(payload,""))).status,401);
  assert.equal((await route.POST(request(payload,cookie,"http://elsewhere.invalid"))).status,403);
  assert.equal((await route.POST(request({...payload, projectId:"foreign"}))).status,400);
  assert.equal(db.getDatabase().prepare("SELECT COUNT(*) AS n FROM chats").get()?.n,0);
  const response=await route.POST(request(payload));
  assert.equal(response.status,201);
  const {chatId}=await response.json();
  const chat=store.getChat(chatId,owner.id);
  assert.ok(chat);
  assert.equal(chat.title,"Reviewed fixture");
  assert.equal(chat.ownerId,owner.id);
  assert.equal(chat.runStatus,"idle");
  assert.equal(chat.share,undefined);
  assert.equal(store.getChat(chatId,stranger.id),null);
  assert.deepEqual(chat.messages.map(m=>({role:m.role,text:decodeImportedChatText(m.content)})),payload.messages);
  assert.ok(chat.messages.every(m=>m.importedTextEncoding==="uri-component-v1"&&!m.tools?.length));
  assert.equal(db.getDatabase().prepare("SELECT COUNT(*) AS n FROM jobs").get()?.n,0);
});

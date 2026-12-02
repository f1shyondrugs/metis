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

const sessionId = "49fa2b17-7c54-49bf-b7e2-1ef4c1307422";
const sdk = (uuid: string, type: "user" | "assistant" | "system", content: unknown, extras: object = {}) => ({
  type, uuid, session_id: sessionId, message: { role: type, content }, ...extras,
});

test("Claude Agent SDK session JSON projects only visible main-thread text", () => {
  const records = [
    sdk("1", "user", "Check the results.", { metadata: "SDK_ONLY_META" }),
    sdk("2", "assistant", [
      { type: "thinking", thinking: "SDK_ONLY_REASONING" },
      { type: "text", text: "First paragraph." },
      { type: "tool_use", name: "example", input: { content: "SDK_ONLY_TOOL" } },
      { type: "text", text: plain },
    ]),
    sdk("3", "assistant", "SDK_ONLY_SUBAGENT", { parent_tool_use_id: "qa-parent" }),
    sdk("4", "assistant", "SDK_ONLY_NESTED", { parent_agent_id: "qa-agent" }),
    sdk("5", "user", [{ type: "tool_result", content: [{ type: "text", text: "SDK_ONLY_RESULT" }] }]),
    sdk("6", "system", "SDK_ONLY_SYSTEM"),
  ];
  const parsed = parseLocalChatTranscript("session.JSON", "\uFEFF" + JSON.stringify(records));
  assert.deepEqual(parsed, {
    format: "metis-chat-text-v1", title: "Claude Code transcript",
    messages: [{ role: "user", text: "Check the results." }, { role: "assistant", text: "First paragraph.\n\n" + plain }],
  });
  assert.doesNotMatch(JSON.stringify(parsed), /SDK_ONLY|49fa2b17|uuid/);
  assert.equal(parseLocalChatTranscript("session.jsonl", JSON.stringify(records)), null);
});

test("Claude SDK import rejects mixed sessions, malformed text and oversized output without a partial chat", () => {
  const first = sdk("1", "user", "Valid text.");
  for (const records of [
    [first, sdk("2", "assistant", "Another chat.", { session_id: "d210dc3e-e9c2-4146-82d1-4697f5d70a42" })],
    [first, sdk("1", "assistant", "Repeated message")],
    [first, sdk("2", "assistant", null)],
    [first, sdk("2", "assistant", "x", { message: { role: "user", content: "Wrong role" } })],
    [first, sdk("2", "assistant", [{ type: "text", text: 42 }])],
    [first, sdk("2", "assistant", "é".repeat(16_385))],
    [first, sdk("2", "assistant", "\uD800")],
    [sdk("only-tool", "user", [{ type: "tool_result", content: "No visible text" }])],
    Array.from({ length: 501 }, (_, n) => sdk(String(n), "user", "Text")),
  ]) assert.equal(parseLocalChatTranscript("session.json", JSON.stringify(records)), null);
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

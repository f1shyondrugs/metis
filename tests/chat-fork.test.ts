import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";

const root = mkdtempSync(path.join(os.tmpdir(), "metis-fork-test-"));
Object.assign(process.env, { AI_CHAT_ROOT:root, CHAT_DATA_DIR:root, CHAT_DB_PATH:path.join(root,"chat.sqlite"), AGENT_CWD:root, CHAT_PASSWORD:"", METIS_AI_BOOTSTRAP_PASSWORD:"" });
const fixtures = Promise.all([import("../server/auth/auth"), import("../server/db/db-store"), import("../server/db/sqlite"), import("../server/chats/uploads"), import("../app/api/chats/[id]/fork/route")]);
after(async () => { (await fixtures)[2].getDatabase().close(); rmSync(root, { recursive:true, force:true }); });
test("existing live attachment-limit errors have a safe diagnostic", async () => {
  const { projectApplicationLogDetail } = await import("../server/runtime/application-log-detail");
  assert.deepEqual(projectApplicationLogDetail("Fork attachments exceed the copy limit", "/api/chats/[id]/fork"), {
    message: "The request exceeded a size limit.", operation: "Fork conversation", code: "SIZE_LIMIT",
  });
});

const timestamp = "2026-11-29T16:00:00.000Z";
const msg = (id:string, role:"user"|"assistant", content:string) => ({id,role,content,createdAt:timestamp});
function request(token:string|undefined, messageId:unknown, headers:Record<string,string>={}, options: {includeAttachments?: unknown} = {}) {
  return new Request("http://localhost/api/chats/source/fork", {
    method:"POST",headers:{"Content-Type":"application/json",...(token?{cookie:"ai_chat_auth="+token}:{}),...headers},
    body:JSON.stringify({messageId, ...options}),
  });
}

test("forks through the chosen message into separate durable history with its own files and no run state", async () => {
  const [auth, store,, uploads, route] = await fixtures;
  const user = auth.createUser("fork-user", "fixture-password");
  const token = auth.authenticateUser("fork-user", "fixture-password")!.token;
  const chat = store.createChat("Original", undefined, user.id);
  const originalDirectory = uploads.chatUploadDir(chat.id, user.id);
  mkdirSync(originalDirectory, {recursive:true});
  const attachment = {id:"old-file",name:"source.txt",mimeType:"text/plain",kind:"file" as const,storedName:"fixture-source.txt",size:7};
  writeFileSync(path.join(originalDirectory,attachment.storedName), "example");
  const source = store.saveChat({...chat, agentId:"incumbent-session", runStatus:"running", queueMessage:"await draft",
    messages:[{...msg("initial","user","question"),attachments:[attachment]},msg("selected","assistant","answer"),msg("later","user","not copied")]});
  const response = await route.POST(request(token,"selected"), {params:Promise.resolve({id:chat.id})});
  assert.equal(response.status,201);
  const {chatId} = await response.json();
  assert.notEqual(chatId,chat.id);
  const fork = store.getChat(chatId,user.id)!;
  assert.deepEqual(fork.messages.map(x=>x.content),["question","answer"]);
  assert.ok(fork.messages.every(x=>!source.messages.some(y=>y.id===x.id)));
  assert.equal(fork.title,"Fork: Original");
  assert.equal(store.getChat(source.id,user.id)!.title,"Original");
  assert.equal(fork.agentId,undefined);
  assert.equal(fork.runStatus,undefined);
  assert.equal(fork.queueMessage,undefined);
  const copy = fork.messages[0].attachments?.[0];
  assert.ok(copy && copy.id!==attachment.id && copy.storedName!==attachment.storedName);
  assert.equal(readFileSync(uploads.resolveUploadPath(fork.id,copy.storedName,user.id)!,"utf8"),"example");
  assert.deepEqual(store.getChat(source.id,user.id)!.messages.map(x=>x.id),["initial","selected","later"]);
  assert.equal(store.getChat(source.id,user.id)!.agentId,"incumbent-session");
});

test("oversized attachment forks roll back, then an explicit text-only fork saves without writing files", async () => {
  const [auth, store,, uploads, route] = await fixtures;
  const { id } = auth.createUser("fork-limit", "fixture-password");
  const token = auth.createUserSession(id).token;
  const source = store.createChat("With attachments", undefined, id);
  const dir = uploads.chatUploadDir(source.id, id);
  mkdirSync(dir, { recursive: true });
  const first = { id:"small", name:"small.txt", mimeType:"text/plain", kind:"file" as const, storedName:"small.txt", size:6 };
  const last = { ...first, id:"large", name:"large.bin", storedName:"large.bin", size:64 * 1024 * 1024 };
  writeFileSync(path.join(dir, first.storedName), "sample");
  writeFileSync(path.join(dir, last.storedName), "");
  truncateSync(path.join(dir, last.storedName), last.size);
  store.saveChat({ ...source, messages:[
    { ...msg("first","user","files"), attachments:[first,last] },
    msg("selected","assistant","copy this answer"),
    msg("later","user","do not copy this message"),
  ] });
  const before = readdirSync(path.dirname(dir)).sort();
  const call = (options?: {includeAttachments?: unknown}) =>
    route.POST(request(token, "selected", {}, options), { params:Promise.resolve({id:source.id}) });
  assert.equal((await call({includeAttachments:"false"})).status, 400);
  const response = await call({includeAttachments:true});
  assert.equal(response.status, 413);
  assert.deepEqual(await response.json(), {
    code:"FORK_ATTACHMENT_LIMIT", error:"This fork exceeds the attachment limit of 100 files or 64 MiB.",
  });
  assert.equal(store.listChatsForUser(id).length, 1);
  assert.deepEqual(readdirSync(path.dirname(dir)).sort(), before);
  const textOnly = await call({includeAttachments:false});
  assert.equal(textOnly.status, 201);
  const {chatId} = await textOnly.json();
  const copy = store.getChat(chatId,id)!;
  assert.notEqual(copy.id, source.id);
  assert.equal(copy.title, "Fork: With attachments");
  assert.equal(store.getChat(source.id,id)?.title, "With attachments");
  assert.deepEqual(copy.messages.map(x=>x.content), ["files","copy this answer"]);
  assert.ok(copy.messages.every(x=>!x.attachments?.length));
  assert.equal(store.listChatsForUser(id).length,2);
  assert.deepEqual(readdirSync(path.dirname(dir)).sort(), before);
  assert.equal(readFileSync(path.join(dir, first.storedName),"utf8"), "sample");
  assert.deepEqual(store.getChat(source.id,id)?.messages[0].attachments, [first,last]);
});

test("foreign, incognito, unknown boundaries and cross-site requests never copy a chat", async () => {
  const [auth,store,,,route] = await fixtures;
  const owner = auth.createUser("fork-source", "fixture-password"), other = auth.createUser("fork-other", "fixture-password");
  const ownerToken = auth.authenticateUser("fork-source","fixture-password")!.token;
  const otherToken = auth.authenticateUser("fork-other","fixture-password")!.token;
  const chat = store.createChat("Protected",undefined,owner.id);
  store.saveChat({...chat,messages:[msg("first","user","Private text")]});
  const privateChat = store.createChat("Incognito",undefined,owner.id,undefined,{incognito:true});
  store.saveChat({...privateChat,messages:[msg("first","user","Private text")]});
  const call = (id:string,r:Request) => route.POST(r,{params:Promise.resolve({id})});
  assert.equal((await call(chat.id,request(otherToken,"first",{}, {includeAttachments:false}))).status,404);
  assert.equal((await call(chat.id,request(ownerToken,"missing"))).status,404);
  assert.equal((await call(privateChat.id,request(ownerToken,"first",{}, {includeAttachments:false}))).status,404);
  assert.equal((await call(chat.id,request(ownerToken,"first",{"sec-fetch-site":"cross-site"}))).status,403);
  assert.equal((await call(chat.id,request(undefined,"first"))).status,401);
  assert.equal(store.listChatsForUser(other.id).length,0);
  assert.equal(store.listChatsForUser(owner.id).length,1);
});

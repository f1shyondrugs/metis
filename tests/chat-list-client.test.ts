import assert from "node:assert/strict";
import test from "node:test";
import { ChatListClient } from "../features/chat/session/chat-list-client";
import type { ChatIndexEntry } from "../server/db/store";
import { isNearChatListEnd } from "../features/chat/session/chat-list-pagination";

const chat = (id: string): ChatIndexEntry => ({id,title:id,createdAt:"2026-01-01",updatedAt:"2026-01-01"});
const page = (ids: string[], nextCursor: string | null) => Response.json({chats:ids.map(chat),nextCursor});
async function idle(client: ChatListClient) {
  for (let i=0;i<100;i++) {
    await new Promise(resolve => setTimeout(resolve, 1));
    if (!client.getSnapshot().loading) return;
  }
  throw new Error("Client did not become idle");
}
test("loads one page, serializes duplicate scrolls, deduplicates and refreshes only loaded pages", async () => {
  const requests: string[] = [];
  const client = new ChatListClient(async input => {
    const url = String(input); requests.push(url);
    return url.includes("cursor=") ? page(["b","c"],null) : page(["a","b"],"next");
  });
  client.configure(true,null);
  await idle(client);
  assert.equal(requests.length,1);
  assert.equal(new URL(requests[0],"http://local").searchParams.get("limit"),"20");
  await Promise.all([client.loadMore(),client.loadMore(),client.loadMore()]);
  assert.equal(requests.length,2);
  assert.deepEqual(client.getSnapshot().chats.map(c=>c.id),["a","b","c"]);
  assert.equal(client.getSnapshot().nextCursor,null);
  await client.loadMore();
  assert.equal(requests.length,2);
  await client.refresh();
  assert.equal(requests.length,4);
  assert.deepEqual(client.getSnapshot().chats.map(c=>c.id),["a","b","c"]);
  client.dispose();
});

test("scope changes and sign-out abort stale results even if transport ignores abort", async () => {
  const pending: Array<{resolve:(response:Response)=>void; signal:AbortSignal}> = [];
  const client = new ChatListClient((_input,init) => new Promise(resolve=>pending.push({resolve,signal:init!.signal as AbortSignal})));
  client.configure(true,null);
  await Promise.resolve();
  client.configure(true,"project-b");
  await Promise.resolve();
  assert.equal(pending[0].signal.aborted,true);
  pending[1].resolve(page(["new"],null));
  await idle(client);
  pending[0].resolve(page(["stale"],"old"));
  await Promise.resolve(); await Promise.resolve();
  assert.deepEqual(client.getSnapshot().chats.map(c=>c.id),["new"]);
  client.configure(true,"project-b",null,"other-user"); await Promise.resolve();
  assert.deepEqual(client.getSnapshot().chats,[]);
  client.configure(true,"project-c",null,"other-user"); await Promise.resolve();
  assert.equal(pending[2].signal.aborted,true);
  client.configure(false,null);
  pending[2].resolve(page(["previous-account"],null));
  pending[3].resolve(page(["signed-out"],null));
  await Promise.resolve(); await Promise.resolve();
  assert.deepEqual(client.getSnapshot().chats,[]);
  client.dispose();
});

test("an in-flight child page stays with its branch when the active branch changes", async () => {
  let finish!: (response:Response)=>void;
  const client = new ChatListClient(async input => {
    const p = new URL(String(input),"http://fixture").searchParams;
    if (p.has("activeChatId")) return Response.json({ancestry:[chat(p.get("activeChatId")!)]});
    if (p.has("parentChatId")) return p.has("cursor") ? new Promise(resolve=>{finish=resolve;}) : page([], "children");
    return page(["first","second"],null);
  });
  client.configure(true,null,"first"); await idle(client);
  const obsolete = client.loadChildren("first"); await Promise.resolve();
  client.configure(true,null,"second");
  finish(Response.json({chats:[{...chat("late"),parentChatId:"first"}],nextCursor:null}));
  await obsolete; await idle(client);
  assert.deepEqual(client.getSnapshot().childCursors,{first:null,second:"children"});
  assert.equal(client.getSnapshot().chats.find(c=>c.id==="late")?.parentChatId,"first");
  client.dispose();
});

test("other-project indicators survive paging, refresh, project selection, and clear on sign-out", async () => {
  let indicator: "running" | "question" = "running";
  const client = new ChatListClient(async input => String(input).includes("cursor=") ? page(["b"],null)
    : Response.json({ chats:[chat("a")],nextCursor:"next",projectActivity:{"project-other":indicator} }));
  client.configure(true,"project-here");
  await idle(client);
  assert.deepEqual(client.getSnapshot().projectActivity,{"project-other":"running"});
  await client.loadMore();
  assert.deepEqual(client.getSnapshot().projectActivity,{"project-other":"running"});
  indicator = "question";
  await client.refresh();
  assert.deepEqual(client.getSnapshot().projectActivity,{"project-other":"question"});
  client.configure(true, "project-another"); await idle(client);
  assert.deepEqual(client.getSnapshot().projectActivity,{"project-other":"question"});
  client.configure(false,null);
  assert.deepEqual(client.getSnapshot().projectActivity,{});
  client.dispose();
});

test("background refresh never presents a pagination spinner; a real append does", async () => {
  const client = new ChatListClient(async input => String(input).includes("cursor=") ? page(["b"],null) : page(["a"],"next"));
  const snapshots: Array<{ loading: boolean; loadingMore: boolean }> = [];
  client.subscribe(() => snapshots.push(client.getSnapshot()));
  client.configure(true,null);
  await idle(client);
  await client.refresh();
  assert.ok(snapshots.some(state=>state.loading));
  assert.ok(snapshots.every(state=>!state.loadingMore));
  await client.loadMore();
  assert.ok(snapshots.some(state=>state.loadingMore));
  assert.equal(client.getSnapshot().loadingMore,false);
  client.dispose();
});

test("the sidebar only auto-loads on real scrolling near the end of an overflowing list", () => {
  assert.equal(isNearChatListEnd({scrollTop:0,scrollHeight:400,clientHeight:400}),false);
  assert.equal(isNearChatListEnd({scrollTop:0,scrollHeight:450,clientHeight:400}),false);
  assert.equal(isNearChatListEnd({scrollTop:100,scrollHeight:1000,clientHeight:400}),false);
  assert.equal(isNearChatListEnd({scrollTop:480,scrollHeight:1000,clientHeight:400}),true);
});

test("errors preserve loaded rows and cursor; retry works without automatic retry loops", async () => {
  let requests = 0, fail = true;
  const client = new ChatListClient(async input => {
    requests++;
    if (String(input).includes("cursor=")) {
      if (fail) return new Response("",{status:503});
      return page(["b"],null);
    }
    return page(["a"],"next");
  });
  client.configure(true,null); await idle(client);
  await client.loadMore();
  assert.equal(requests,2);
  assert.match(client.getSnapshot().error,/Failed to load/);
  assert.deepEqual(client.getSnapshot().chats.map(c=>c.id),["a"]);
  assert.equal(client.getSnapshot().nextCursor,"next");
  fail=false;
  await client.loadMore();
  assert.equal(client.getSnapshot().error,"");
  assert.deepEqual(client.getSnapshot().chats.map(c=>c.id),["a","b"]);
  client.dispose();
});

test("live refresh during scrolling is coalesced and applied after the page request", async () => {
  let finish: ((response:Response)=>void) | undefined;
  let requests=0;
  const client=new ChatListClient(async input=>{
    requests++;
    if (requests===2) return new Promise<Response>(resolve=>{finish=resolve;});
    return String(input).includes("cursor=")?page(["b"],null):page(["a"],"next");
  });
  client.configure(true,null);await idle(client);
  const more=client.loadMore(); await Promise.resolve();
  void client.refresh(); void client.refresh();
  finish!(page(["b"],null)); await more; await idle(client);
  assert.equal(requests,4);
  assert.deepEqual(client.getSnapshot().chats.map(c=>c.id),["a","b"]);
  client.dispose();
});

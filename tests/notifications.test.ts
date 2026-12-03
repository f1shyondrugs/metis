import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";

const dir = mkdtempSync(path.join(os.tmpdir(), "metis-notifications-"));
Object.assign(process.env,{CHAT_DATA_DIR:dir,CHAT_DB_PATH:path.join(dir,"test.sqlite"),AI_CHAT_ROOT:dir,AGENT_CWD:dir,AI_CHAT_PUBLIC_URL:"https://notices.example.test:8443/server/"});
delete process.env.AI_CHAT_TEST_BYPASS_LEASE;
process.env.MCP_BEARER_TOKEN = "isolated-test-token";

test("notification backend: owner boundaries, durable replay, ACK and API authentication", async t => {
  const store = await import("../server/account/notification-store");
  const remote = await import("../server/account/notification-remote");
  const observer = await import("../server/account/notification-observer");
  const db = (await import("../server/db/sqlite")).getDatabase();
  const now = new Date().toISOString();
  for (const owner of ["alice","bob"]) {
    db.prepare("INSERT INTO users(id,username,password_hash,created_at) VALUES (?,?,?,?)").run(owner,owner,"not-a-real-password",now);
    db.prepare("INSERT INTO chats(id,owner_id,data,created_at,updated_at) VALUES (?,?,?,?,?)").run(owner+"-chat",owner,JSON.stringify({id:owner+"-chat",title:owner==="alice"?"Release notes":"Private Bob chat"}),now,now);
    db.prepare("INSERT INTO jobs(id,chat_id,user_id,data,status,updated_at) VALUES (?,?,?,?,?,?)").run(owner+"-job",owner+"-chat",owner,JSON.stringify({id:owner+"-job",userId:owner,chatId:owner+"-chat"}),"running",now);
    db.prepare("INSERT INTO remote_clients(id,owner_id,name,created_at,updated_at) VALUES (?,?,?,?,?)").run(owner+"-pc",owner,owner+" PC",now,now);
    const token = owner+"-session";
    db.prepare("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES (?,?,?)").run(createHash("sha256").update(token).digest("hex"),owner,new Date(Date.now()+60000).toISOString());
  }
  // Existing history must not be published on first installation.
  db.prepare("INSERT INTO run_events(job_id,chat_id,user_id,event,data,created_at) VALUES (?,?,?,?,?,?)").run("alice-job","alice-chat","alice","done","{}",now);
  store.notificationDatabase();
  assert.equal(observer.observeNotificationEvents(),0);
  assert.equal(store.getNotificationFeed("alice",0).notifications.length,0);
  const event = (owner:string,kind:string,data:unknown={}) => db.prepare("INSERT INTO run_events(job_id,chat_id,user_id,event,data,created_at) VALUES (?,?,?,?,?,?)")
    .run(owner+"-job",owner+"-chat",owner,kind,JSON.stringify(data),now);
  await t.test("preferences reject foreign and revoked clients and default safely", () => {
    assert.deepEqual(store.getNotificationPrefs("alice"),{sleepMode:false,toastEnabled:true,browserEnabled:false,remoteEnabled:true,agentFinishedEnabled:true,showChatTitle:false,showServerDomain:false,remoteClientIds:["alice-pc"]});
    assert.throws(()=>store.setNotificationPrefs("alice",{remoteClientIds:["bob-pc"]}));
    assert.throws(()=>store.setNotificationPrefs("alice",{toastEnabled:"yes"}));
    assert.throws(()=>store.setNotificationPrefs("alice",{execute_command:"anything"}));
    store.setNotificationPrefs("alice",{remoteClientIds:["alice-pc","alice-pc"],browserEnabled:true});
    assert.deepEqual(store.getNotificationPrefs("alice").remoteClientIds,["alice-pc"]);
    db.prepare("UPDATE remote_clients SET revoked_at=? WHERE id='alice-pc'").run(now);
    assert.throws(()=>store.setNotificationPrefs("alice",{remoteClientIds:["alice-pc"]}));
    db.prepare("UPDATE remote_clients SET revoked_at=NULL WHERE id='alice-pc'").run();
  });
  await t.test("custom notifications are owner isolated, durable, paginated and chat validated", async () => {
    assert.throws(()=>store.createNotification("alice",{title:"x",chatId:"bob-chat"}));
    assert.throws(()=>store.createNotification("alice",{title:"x",url:"https://evil.invalid"}));
    const n=store.createNotification("alice",{title:"custom",body:"test",chatId:"alice-chat"},"custom-source");
    assert.equal(store.createNotification("alice",{title:"custom"},"custom-source").id,n.id);
    assert.equal(store.getNotificationFeed("alice").notifications.length,0);
    assert.equal(store.getNotificationFeed("alice",0).notifications.length,1);
    assert.equal(store.getNotificationFeed("bob",0).notifications.length,0);
    const {consumeNotificationFeed} = await import("../server/account/notification-feed");
    const response = {...store.getNotificationFeed("alice",0),clients:[]};
    const firstConsume = consumeNotificationFeed(response,0);
    assert.equal(firstConsume.notifications.length,1);
    assert.equal(consumeNotificationFeed(response,firstConsume.cursor).notifications.length,0);
    for(let i=0;i<101;i++)store.createNotification("bob",{title:"test"});
    const first=store.getNotificationFeed("bob",0);
    assert.equal(first.notifications.length,100); assert.equal(first.hasMore,true);
    assert.equal(store.getNotificationFeed("bob",first.cursor).notifications.length,1);
  });
  await t.test("observer drains bounded run events without browser; replay dedupes and redacts payloads", () => {
    event("alice","text",{text:"private output"});
    event("alice","done",{text:"private output"});
    event("alice","done",{text:"duplicate"});
    event("alice","question",{questionId:"q1",questions:[{question:"private question"}]});
    event("alice","question",{questionId:"q1"});
    event("alice","error",null);
    observer.observeNotificationEvents();
    const feed=store.getNotificationFeed("alice",0);
    assert.equal(feed.notifications.length,4);
    assert.doesNotMatch(JSON.stringify(feed),/private output|private question/);
    db.prepare("UPDATE notification_observer SET cursor=0").run();
    observer.observeNotificationEvents();
    assert.equal(store.getNotificationFeed("alice",0).notifications.length,4);
    // A mismatched event owner must not publish into either account.
    db.prepare("INSERT INTO run_events(job_id,chat_id,user_id,event,data,created_at) VALUES (?,?,?,?,?,?)")
      .run("alice-job","alice-chat","bob","done","{}",now);
    observer.observeNotificationEvents();
    assert.equal(store.getNotificationFeed("bob",0).notifications.length,100);
  });
  await t.test("waiting, cancelled and interrupted runs never emit completion; plans and reset alerts dedupe", () => {
    const before = store.getNotificationFeed("alice", 0).notifications.length;
    event("alice", "done", {status:"cancelled"});
    event("alice", "done", {status:"interrupted"});
    event("alice", "done", {status:"waiting_provider_limit"});
    event("alice", "status", {status:"waiting_provider_limit",resetAt:"unknown"});
    observer.observeNotificationEvents();
    assert.equal(store.getNotificationFeed("alice",0).notifications.length,before);
    const resetAt = new Date(Date.now()+5*3600000).toISOString();
    for(let i=0;i<2;i++) {
      event("alice","status",{status:"waiting_provider_limit",resetAt});
      event("alice","workspace",{workspace:{type:"plan",id:"plan-test",content:"private plan"}});
    }
    observer.observeNotificationEvents();
    const added=store.getNotificationFeed("alice",0).notifications.slice(before);
    assert.deepEqual(added.map(n=>n.title),["Provider limit reached","Plan ready"]);
    assert.doesNotMatch(JSON.stringify(added),/private plan/);
  });
  class FakeSocket extends EventEmitter {
    readyState=1;
    sent: Array<Record<string,unknown>>=[];
    send(raw:string){this.sent.push(JSON.parse(raw));}
    message(data:unknown){this.emit("message",JSON.stringify(data));}
  }
  await t.test("native capability, owner, matching ACK, timeout and replaced sessions", async () => {
    const socket=new FakeSocket();
    remote.bindNotificationSession(socket,"alice-pc","alice");
    const n=store.getNotificationFeed("alice",0).notifications[0];
    assert.equal(await remote.sendRemoteNotification("alice-pc","alice",n,10),false);
    socket.message({type:"heartbeat",nativeNotifications:true});
    assert.equal(remote.notificationCapability("alice-pc","bob"),false);
    assert.equal(await remote.sendRemoteNotification("alice-pc","bob",n,10),false);
    const result=remote.sendRemoteNotification("alice-pc","alice",n,50);
    const request=socket.sent.at(-1)!;
    socket.message({type:"notification_ack",requestId:request.requestId,notificationId:"wrong",ok:true});
    socket.message({type:"response",requestId:request.requestId,ok:true});
    socket.message({type:"notification_ack",requestId:request.requestId,notificationId:n.id,ok:true});
    assert.equal(await result,true);
    assert.equal(await remote.sendRemoteNotification("alice-pc","alice",n,5),false);
    const stale=remote.sendRemoteNotification("alice-pc","alice",n,50);
    const fresh=new FakeSocket();
    remote.bindNotificationSession(fresh,"alice-pc","alice");
    assert.equal(await stale,false);
    socket.message({type:"heartbeat",nativeNotifications:true});
    assert.equal(remote.notificationCapability("alice-pc","alice"),false);
    fresh.message({type:"heartbeat",nativeNotifications:true});
    socket.emit("close");
    assert.equal(remote.notificationCapability("alice-pc","alice"),true);
    db.prepare("UPDATE remote_clients SET revoked_at=? WHERE id='alice-pc'").run(now);
    assert.equal(remote.notificationCapability("alice-pc","alice"),false);
    db.prepare("UPDATE remote_clients SET revoked_at=NULL WHERE id='alice-pc'").run();
    fresh.emit("close");
  });
  await t.test("sleep mode mutes alerts only for its owner without replay or lost inbox history", async () => {
    const original = store.getNotificationPrefs("alice");
    const pending = store.createNotification("alice", { title: "Pending before sleep" });
    assert.equal(store.notificationDeliverySummary("alice", pending.id).status, "queued");
    assert.throws(() => store.setNotificationPrefs("alice", { sleepMode: "true" }));

    const sleep = store.setNotificationPrefs("alice", { sleepMode: true });
    assert.deepEqual(sleep, { ...original, sleepMode: true });
    assert.equal(store.getNotificationPrefs("alice").sleepMode, true);
    assert.equal(store.getNotificationPrefs("bob").sleepMode, false);
    const silent = store.createNotification("alice", { title: "Recorded during sleep" });
    assert.equal(store.notificationDeliverySummary("alice", silent.id).status, "disabled");
    const feed = store.getNotificationFeed("alice", pending.sequence);
    assert.equal(feed.cursor, silent.sequence);
    assert.deepEqual(feed.notifications, []);

    const socket = new FakeSocket();
    remote.bindNotificationSession(socket, "alice-pc", "alice");
    socket.message({ type: "heartbeat", nativeNotifications: true });
    assert.equal(await remote.sendRemoteNotification("alice-pc", "alice", pending, 20), false);
    assert.deepEqual(socket.sent, []);
    const other = store.createNotification("bob", { title: "Still delivered to other accounts" });
    assert.equal(store.notificationDeliverySummary("bob", other.id).status, "queued");

    assert.deepEqual(store.setNotificationPrefs("alice", { sleepMode: false }), original);
    assert.equal(store.notificationDeliverySummary("alice", pending.id).status, "not_queued");
    assert.equal(store.notificationDeliverySummary("alice", silent.id).status, "not_queued");
    const awake = store.createNotification("alice", { title: "After waking" });
    assert.equal(store.notificationDeliverySummary("alice", awake.id).status, "queued");
    assert.deepEqual(store.getNotificationFeed("alice", pending.sequence).notifications.map(record => record.id), [awake.id]);
    const { notificationInbox } = await import("../server/projects/project-sharing");
    assert.ok(notificationInbox("alice").notifications.some(record => (record as {id:string}).id === silent.id));
    socket.emit("close");
  });
  await t.test("1,200 older offline, removed or revoked deliveries do not delay the next dispatch", async () => {
    const owner = "backlog-owner";
    db.prepare("INSERT INTO users(id,username,password_hash,created_at) VALUES (?,?,?,?)").run(owner,owner,"synthetic",now);
    const register = db.prepare("INSERT INTO remote_clients(id,owner_id,name,status,created_at,updated_at,revoked_at) VALUES (?,?,?,?,?,?,?)");
    register.run("backlog-offline",owner,"Offline","online",now,now,null);
    register.run("backlog-revoked",owner,"Revoked","revoked",now,now,now);
    register.run("backlog-ready",owner,"Ready","offline",now,now,null);
    store.setNotificationPrefs(owner,{remoteClientIds:["backlog-offline","backlog-ready"]});
    const old = new Date(Date.now()-3600000).toISOString();
    const expired = new Date(Date.now()-25*3600000).toISOString();
    const seed = db.prepare("INSERT INTO notification_records(id,owner_id,title,body,created_at) VALUES (?,?,?,'',?)");
    const enqueue = db.prepare("INSERT INTO notification_deliveries(notification_id,client_id,acknowledged_at) VALUES (?,?,?)");
    db.exec("BEGIN");
    for (let i=0; i<1200; i++) {
      const id = "backlog-" + i;
      seed.run(id,owner,"Old",old);
      enqueue.run(id,["backlog-offline","backlog-gone","backlog-revoked"][i%3],null);
    }
    seed.run("backlog-history",owner,"Previously acknowledged",expired);
    enqueue.run("backlog-history","backlog-gone",now);
    seed.run("backlog-expired",owner,"Expired",expired);
    enqueue.run("backlog-expired","backlog-offline",null);
    db.exec("COMMIT");
    const fresh = store.createNotification(owner,{title:"Run completed"},`run:${owner}:done:synthetic-job`);
    const socket = new FakeSocket();
    remote.bindNotificationSession(socket,"backlog-ready",owner);
    socket.message({type:"heartbeat",nativeNotifications:true});
    const dispatch = observer.createNotificationDispatcher();
    const calls: [string,string][] = [];
    const send = async (target: {clientId:string}, notification: {id:string}) => {
      calls.push([target.clientId,notification.id]);
      return true;
    };
    await dispatch(undefined,send);
    assert.deepEqual(calls,[["backlog-ready",fresh.id]]);
    const pending = (clientId: string) => db.prepare("SELECT notification_id,attempts FROM notification_deliveries WHERE client_id=? AND acknowledged_at IS NULL").all(clientId);
    assert.equal(pending("backlog-gone").length,0);
    assert.equal(pending("backlog-revoked").length,0);
    const offline = pending("backlog-offline");
    assert.equal(offline.length,401);
    assert.ok(offline.every(row => row.attempts === 0 && row.notification_id !== "backlog-expired"));
    assert.equal(db.prepare("SELECT acknowledged_at FROM notification_deliveries WHERE notification_id='backlog-history'").get()?.acknowledged_at,now);
    assert.equal(db.prepare("SELECT count(*) AS n FROM notification_records WHERE owner_id=?").get(owner)?.n,1203);

    const reconnect = new FakeSocket();
    remote.bindNotificationSession(reconnect,"backlog-offline",owner);
    await dispatch(undefined,send);
    assert.equal(calls.length,1,"authenticated but not native-ready must not dispatch");
    reconnect.message({type:"heartbeat",nativeNotifications:true});
    await dispatch(undefined,send);
    assert.deepEqual(calls.at(-1),["backlog-offline","backlog-0"]);
    await dispatch(undefined,send);
    assert.deepEqual(calls.at(-1),["backlog-offline","backlog-3"]);
    store.setNotificationPrefs(owner,{remoteClientIds:["backlog-ready"]});
    store.setNotificationPrefs(owner,{remoteClientIds:["backlog-ready","backlog-offline"]});
    await dispatch(undefined,send);
    assert.equal(calls.length,3,"re-enabling must not replay withdrawn deliveries");
    socket.emit("close");
    reconnect.emit("close");
  });
  await t.test("dispatch rotates across more than 32 ready devices and skips superseded readiness without a retry",async () => {
    const owner = "fairness-owner";
    db.prepare("INSERT INTO users(id,username,password_hash,created_at) VALUES (?,?,?,?)").run(owner,owner,"synthetic",now);
    const ids = Array.from({length:33},(_,i)=>"fair-" + String(i).padStart(2,"0"));
    const register = db.prepare("INSERT INTO remote_clients(id,owner_id,name,created_at,updated_at) VALUES (?,?,?,?,?)");
    const bind = (clientId:string) => {
      const socket = new FakeSocket();
      remote.bindNotificationSession(socket,clientId,owner);
      socket.message({type:"heartbeat",nativeNotifications:true});
      return socket;
    };
    const sockets = ids.map(id => { register.run(id,owner,id,now,now); return bind(id); });
    try {
      store.createNotification(owner,{title:"First"});
      const second = store.createNotification(owner,{title:"Second"});
      const dispatch = observer.createNotificationDispatcher();
      const passes: string[] = [];
      const send = async ({clientId}: {clientId:string}) => { passes.push(clientId); return true; };
      await dispatch(undefined,send);
      assert.deepEqual(passes,ids.slice(0,32));
      passes.length=0;
      await dispatch(undefined,send);
      assert.deepEqual(passes,[ids[32],...ids.slice(0,31)]);

      const target = remote.readyNotificationSessions().find(target => target.clientId === ids[32])!;
      sockets.push(bind(target.clientId)); // No send against the stale snapshot.
      await dispatch([target]);
      const state = () => db.prepare("SELECT attempts,retry_at,acknowledged_at FROM notification_deliveries WHERE notification_id=? AND client_id=?").get(second.id,target.clientId);
      assert.equal(state()?.attempts,0);
      assert.equal(state()?.retry_at,0);
      const pass = dispatch(remote.readyNotificationSessions().filter(item=>item.clientId===target.clientId));
      await Promise.resolve();
      const request = sockets.at(-1)!.sent.at(-1)!;
      sockets.at(-1)!.message({type:"notification_ack",requestId:request.requestId,notificationId:second.id,ok:true});
      await pass;
      assert.equal(state()?.attempts,1);
      assert.ok(state()?.acknowledged_at);
    } finally {
      for (const socket of sockets) socket.emit("close");
    }
  });
  await t.test("outbox retries negative ACK, records positive ACK and honors disabled selection", async () => {
    // Keep this retry fixture below one batch; default enrollment is tested separately.
    store.setNotificationPrefs("bob",{remoteEnabled:false});
    const dispatch = observer.createNotificationDispatcher();
    const socket = new FakeSocket();
    remote.bindNotificationSession(socket,"alice-pc","alice");
    socket.message({type:"heartbeat",nativeNotifications:true});
    const pending = () => Number((db.prepare("SELECT count(*) AS n FROM notification_deliveries WHERE client_id='alice-pc' AND acknowledged_at IS NULL").get() as {n:number}).n);
    const total = pending();
    let sends=0;
    for (let i=0; i<total; i++) await dispatch(undefined,async()=>{sends++;return false;});
    assert.ok(sends>0);
    const negative=sends;
    await dispatch(undefined,async()=>{sends++;return true;});
    assert.equal(sends,negative);
    db.prepare("UPDATE notification_deliveries SET retry_at=0").run();
    for (let i=0; i<total; i++) await dispatch(undefined,async()=>{sends++;return true;});
    assert.equal(pending(),0);
    const positive=sends;
    await dispatch(undefined,async()=>{sends++;return true;});
    assert.equal(sends,positive);
    store.createNotification("alice",{title:"disabled"});
    store.setNotificationPrefs("alice",{remoteClientIds:[]});
    await dispatch(undefined,async()=>{sends++;return true;});
    assert.equal(sends,positive);
    socket.emit("close");
    // Records survive; disabling channels does not erase the browser feed.
    assert.equal(store.getNotificationFeed("alice",0).notifications.at(-1)?.title,"disabled");
  });
  await t.test("master and completion switches stop queued alerts, retain device choices and never replay muted history",async()=>{
    store.setNotificationPrefs("alice",{remoteEnabled:true,agentFinishedEnabled:true,remoteClient:{id:"alice-pc",enabled:true}});
    const finished=store.createNotification("alice",{title:"completed for settings"}, "run:alice:done:settings-job");
    const custom=store.createNotification("alice",{title:"custom for settings"});
    assert.equal(store.notificationDeliverySummary("alice",finished.id).queuedDevices,1);
    store.setNotificationPrefs("alice",{agentFinishedEnabled:false});
    assert.equal(store.notificationDeliverySummary("alice",finished.id).status,"disabled");
    assert.equal(store.notificationDeliverySummary("alice",custom.id).status,"queued");
    const muted=store.createNotification("alice",{title:"muted completion"},"run:alice:done:muted-job");
    assert.equal(store.notificationDeliverySummary("alice",muted.id).queuedDevices,0);
    store.setNotificationPrefs("alice",{remoteEnabled:false});
    assert.deepEqual(store.getNotificationPrefs("alice").remoteClientIds,["alice-pc"]);
    assert.equal(store.notificationDeliverySummary("alice",custom.id).queuedDevices,0);
    await observer.createNotificationDispatcher()();
    const offline=store.createNotification("alice",{title:"disabled custom"});
    assert.equal(store.notificationDeliverySummary("alice",offline.id).status,"disabled");
    store.setNotificationPrefs("alice",{remoteEnabled:true,agentFinishedEnabled:true});
    store.createNotification("alice",{title:"muted completion"},"run:alice:done:muted-job");
    assert.equal(store.notificationDeliverySummary("alice",muted.id).queuedDevices,0);
    const next=store.createNotification("alice",{title:"fresh"});
    assert.equal(store.notificationDeliverySummary("alice",next.id).status,"queued");
    store.setNotificationPrefs("alice",{remoteClient:{id:"alice-pc",enabled:false}});
    assert.equal(store.notificationDeliverySummary("alice",next.id).status,"no_devices");
    assert.equal(store.notificationDeliverySummary("alice",next.id).queuedDevices,0);
    assert.throws(()=>store.setNotificationPrefs("alice",{remoteClient:{id:"bob-pc",enabled:true}}));
    assert.throws(()=>store.setNotificationPrefs("alice",{remoteClient:{id:"alice-pc",enabled:true},remoteClientIds:[]}));
    store.setNotificationPrefs("alice",{remoteClient:{id:"alice-pc",enabled:true}});
    store.setNotificationPrefs("alice",{toastEnabled:false});
    assert.deepEqual(store.getNotificationPrefs("alice").remoteClientIds,["alice-pc"]);
    assert.equal(store.getNotificationPrefs("alice").remoteEnabled,true);
    store.setNotificationPrefs("alice",{remoteEnabled:false});
  });
  await t.test("individual device patches compose and global switches never erase choices", () => {
    db.prepare("INSERT INTO remote_clients(id,owner_id,name,created_at,updated_at) VALUES (?,?,?,?,?)").run("alice-laptop","alice","Laptop",now,now);
    store.setNotificationPrefs("alice",{remoteEnabled:true,remoteClient:{id:"alice-laptop",enabled:true}});
    assert.deepEqual(store.getNotificationPrefs("alice").remoteClientIds,["alice-pc","alice-laptop"]);
    store.setNotificationPrefs("alice",{remoteClient:{id:"alice-pc",enabled:false}});
    assert.deepEqual(store.getNotificationPrefs("alice").remoteClientIds,["alice-laptop"]);
    const n=store.createNotification("alice",{title:"Laptop only"});
    assert.equal(store.notificationDeliverySummary("alice",n.id).queuedDevices,1);
    store.setNotificationPrefs("alice",{remoteEnabled:false});
    assert.equal(store.notificationDeliverySummary("alice",n.id).queuedDevices,0);
    store.setNotificationPrefs("alice",{remoteEnabled:true});
    assert.equal(store.notificationDeliverySummary("alice",n.id).queuedDevices,0);
    store.setNotificationPrefs("alice",{remoteClient:{id:"alice-pc",enabled:true}});
    store.setNotificationPrefs("alice",{remoteClient:{id:"alice-laptop",enabled:false}});
    db.prepare("DELETE FROM remote_clients WHERE id='alice-laptop'").run();
    store.setNotificationPrefs("alice",{remoteEnabled:false});
  });
  await t.test("authenticated feed/prefs/custom route and strict owner selection", async () => {
    const api=await import("../app/api/notifications/route");
    const req=(method:string,body?:unknown,owner="alice",query="")=>new Request("http://isolated.invalid/api/notifications"+query,{
      method,headers:{"Cookie":"ai_chat_auth="+owner+"-session","Content-Type":"application/json"},...(body===undefined?{}:{body:JSON.stringify(body)})});
    assert.equal((await api.GET(new Request("http://isolated.invalid/api/notifications"))).status,401);
    assert.equal((await api.POST(new Request("http://isolated.invalid/api/notifications",{method:"POST",body:"{}"}))).status,401);
    assert.equal((await api.PATCH(new Request("http://isolated.invalid/api/notifications",{method:"PATCH",body:"{}"}))).status,401);
    assert.equal((await api.GET(req("GET",undefined,"alice","?after=-1"))).status,400);
    assert.equal((await api.PATCH(req("PATCH",{remoteClientIds:["bob-pc"]}))).status,400);
    assert.equal((await api.POST(req("POST",{title:"test",chatId:"bob-chat"}))).status,400);
    assert.equal((await api.POST(req("POST",{title:"route test"}))).status,201);
    const res=await api.GET(req("GET"));
    assert.equal(res.headers.get("cache-control"),"no-store");
    assert.equal((await res.json()).notifications.length,0);
    const feed=await (await api.GET(req("GET",undefined,"alice","?after=0"))).json();
    assert.ok(feed.notifications.some((n:{title:string})=>n.title==="route test"));
    assert.ok(feed.clients.every((n:{id:string})=>n.id==="alice-pc"));
  });
  await t.test("chat details are independent, scoped and added only at display time", async () => {
    const cursor = store.getNotificationFeed("alice").cursor;
    const question = store.createNotification("alice", {title:"Answer needed", body:"Please answer in the chat.", chatId:"alice-chat"});
    const finished = store.createNotification("alice", {title:"Run completed", body:"Open the result.", chatId:"alice-chat"});
    const get = () => store.getNotificationFeed("alice",cursor).notifications;
    assert.deepEqual(get(), [question, finished]);
    assert.throws(()=>store.setNotificationPrefs("alice",{showChatTitle:"yes"}));
    store.setNotificationPrefs("alice",{showChatTitle:true});
    assert.equal(get()[0].body,"Release notes\nPlease answer in the chat.");
    assert.equal(get()[1].body,"Release notes\nOpen the result.");
    store.setNotificationPrefs("alice",{showChatTitle:false,showServerDomain:true});
    assert.equal(get()[0].body,"notices.example.test:8443\nPlease answer in the chat.");
    store.setNotificationPrefs("alice",{showChatTitle:true});
    const opts = store.getNotificationPrefs("alice");
    assert.equal(opts.showServerDomain,true);
    assert.equal(store.getNotificationPrefs("bob").showChatTitle,false);
    assert.equal(get()[0].body,"Release notes · notices.example.test:8443\nPlease answer in the chat.");
    assert.deepEqual(db.prepare("SELECT body FROM notification_records WHERE id=?").get(question.id),Object.assign(Object.create(null), {body:question.body}));
    assert.equal(store.notificationForDisplay("bob",question,opts),question);
    assert.equal(store.notificationForDisplay("alice",{...question,chatId:null},opts).body,question.body);
    db.prepare("INSERT INTO chats(id,owner_id,data,created_at,updated_at) VALUES (?,?,?,?,?)").run("alice-incognito","alice",JSON.stringify({id:"alice-incognito",title:"Hidden title",incognito:true}),now,now);
    assert.equal(store.notificationForDisplay("alice",{...question,chatId:"alice-incognito"},opts).body,question.body);
    const long = store.notificationForDisplay("alice",{...question,body:"😀".repeat(1000)},opts);
    assert.ok(long.body.length <= 2000);
    assert.ok(long.body.endsWith("…"));
    assert.doesNotMatch(long.body, /[\ud800-\udbff]…$/);
    const socket = new FakeSocket();
    remote.bindNotificationSession(socket,"alice-pc","alice");
    socket.message({type:"heartbeat",nativeNotifications:true});
    store.setNotificationPrefs("alice",{remoteEnabled:true,remoteClientIds:["alice-pc"]});
    const deliver = async (body:string) => {
      const result = remote.sendRemoteNotification("alice-pc","alice",question,50);
      const packet = socket.sent.at(-1)!;
      assert.equal((packet.notification as typeof question).body,body);
      socket.message({type:"notification_ack",requestId:packet.requestId,notificationId:question.id,ok:true});
      assert.equal(await result,true);
    };
    await deliver(get()[0].body);
    // An alert created before the preference was changed respects the current opt-outs.
    store.setNotificationPrefs("alice",{showChatTitle:false,showServerDomain:false});
    await deliver(question.body);
    socket.emit("close");
  });
  await t.test("MCP route requires token, active lease, owner and matching run/chat", async () => {
    const api=await import("../app/api/internal/mcp-notifications/route");
    const req=(extra:Record<string,string>={})=>new Request("http://isolated.invalid/api/internal/mcp-notifications",{method:"POST",headers:{
      authorization:"Bearer isolated-test-token","x-ai-chat-job-id":"alice-job","x-ai-chat-user-id":"alice","x-ai-chat-id":"alice-chat",
      "x-ai-chat-worker-id":"worker","x-ai-chat-lease-token":"lease",...extra},body:JSON.stringify({title:"internal test"})});
    assert.equal((await api.POST(req())).status,401);
    db.prepare("INSERT INTO job_leases(job_id,worker_id,lease_token,expires_at,updated_at) VALUES (?,?,?,?,?)").run("alice-job","worker","lease",new Date(Date.now()+60000).toISOString(),now);
    assert.equal((await api.POST(req({authorization:"Bearer wrong"}))).status,401);
    assert.equal((await api.POST(req({"x-ai-chat-lease-token":"wrong"}))).status,401);
    assert.equal((await api.POST(req({"x-ai-chat-user-id":"bob","x-ai-chat-id":"bob-chat"}))).status,401);
    assert.equal((await api.POST(req())).status,201);
    db.prepare("UPDATE job_leases SET expires_at=?").run(new Date(Date.now()-1000).toISOString());
    assert.equal((await api.POST(req())).status,401);
  });
});

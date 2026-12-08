import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";

const data = mkdtempSync(path.join(os.tmpdir(), "metis-chat-share-settings-"));
process.env.CHAT_DATA_DIR = data;
process.env.CHAT_DB_PATH = path.join(data, "chat.sqlite");
process.env.AGENT_CWD = data;
process.env.AI_CHAT_ROOT = data;
delete process.env.METIS_AI_BOOTSTRAP_PASSWORD;
delete process.env.CHAT_PASSWORD;
after(async () => { (await import("../server/db/sqlite")).getDatabase().close(); rmSync(data, { recursive: true, force: true }); });

test("opening chat share settings reads without publishing or reactivating a link", async () => {
  const auth = await import("../server/auth/auth");
  const db = await import("../server/db/db-store");
  const { GET, PATCH } = await import("../app/api/chats/[id]/share/route");
  const user = auth.createUser("sharing-owner", "synthetic-account-password");
  const session = auth.authenticateUser(user.username, "synthetic-account-password")!.token;
  const chat = db.createChat("Synthetic sharing settings", undefined, user.id);
  const context = { params: Promise.resolve({ id: chat.id }) };
  const request = (method = "GET", body?: unknown) => new Request("http://localhost/api/chats/" + chat.id + "/share", {
    method, headers: { cookie: "ai_chat_auth=" + session, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const initial = await GET(request(), context);
  assert.equal(initial.status, 200);
  assert.match(initial.headers.get("cache-control") || "", /no-store/);
  assert.deepEqual(await initial.json(), {
    share: null, draft: { content: { attachments: true, thinking: true, tools: true, suggestions: true, sources: true, workspaces: true }, notes: [] },
  });
  assert.equal(db.getChat(chat.id, user.id)?.share, undefined);

  const created = await PATCH(request("PATCH", { active: true, password: "synthetic-view-password" }), context);
  const published = (await created.json()).share;
  assert.equal(created.status, 200);
  assert.equal(published.active, true);
  assert.deepEqual(published.content, { attachments: true, thinking: true, tools: true, suggestions: true, sources: true, workspaces: true });
  assert.equal(published.passwordProtected, true);
  assert.equal("passwordHash" in published, false);
  await PATCH(request("PATCH", { active: false }), context);
  const stopped = await GET(request(), context);
  const settings = (await stopped.json()).share;
  assert.equal(settings.id, published.id);
  assert.equal(settings.active, false);
  assert.equal(settings.passwordProtected, true);
  assert.equal("passwordHash" in settings, false);
  assert.equal(db.getChatByShareId(settings.id).status, "not_found");

  const restarted = await PATCH(request("PATCH", { active: true }), context);
  assert.equal((await restarted.json()).share.id, published.id);
  assert.equal(db.getChatByShareId(published.id).status, "password_required");
});

test("published transcript does not project an assistant turn with private Note Brain results", async () => {
  const auth = await import("../server/auth/auth"), db = await import("../server/db/db-store");
  const owner = auth.createUser("private-note-brain-share", "synthetic-password");
  const chat = db.createChat("Note Brain share", undefined, owner.id);
  db.appendMessage(chat.id, {id:"visible",role:"assistant",content:"Visible response"}, owner.id);
  db.appendMessage(chat.id, {id:"private",role:"assistant",content:"PRIVATE-SYNTHETIC-NOTE-BRAIN-PAGE",
    tools:[{id:"lookup",name:"list_memories",status:"completed",result:"PRIVATE-SYNTHETIC-NOTE-BRAIN-LOOKUP"}],
  }, owner.id);
  const share = db.updateChatShare(chat.id, {active:true}, owner.id)!.share!;
  const result = db.getChatByShareId(share.id);
  if (result.status !== "ok") throw Error("The fixture did not publish");
  assert.deepEqual(result.chat.messages.map(message => message.id),["visible"]);
  assert(!JSON.stringify(result).includes("PRIVATE-SYNTHETIC-NOTE-BRAIN"));
});

test("public view and clone omit private child lookups and their summaries whether tools are shown or hidden", async () => {
  const auth = await import("../server/auth/auth"), db = await import("../server/db/db-store");
  const owner = auth.createUser("child-share-owner", "synthetic-password");
  const reader = auth.createUser("child-share-reader", "synthetic-password");
  const chat = db.createChat("Parent", undefined, owner.id);
  db.appendMessage(chat.id, {id:"public",role:"assistant",content:"Ordinary parent reply"}, owner.id);
  const marker = "PRIVATE-CHILD-EXCERPT";
  const direct = {id:"s",name:"mcp__metis_ai__subchat_search",status:"completed",result:marker};
  db.appendMessage(chat.id, {id:"direct",role:"assistant",content:marker,tools:[direct]}, owner.id);
  db.appendMessage(chat.id, {id:"wrapped",role:"assistant",content:marker,
    parts:[{...direct,type:"tool",name:"mcp__metis_ai__call_mcp_tool",input:JSON.stringify({tool:"subchat_search"})}]}, owner.id);
  db.appendMessage(chat.id, {id:"inner",role:"assistant",content:marker,
    tools:[{...direct,name:"call_mcp_tool",input:JSON.stringify({toolName:"subchat_search"})}]}, owner.id);
  for (const tools of [true,false]) {
    const share = db.updateChatShare(chat.id, {active:true,content:{tools, attachments:true, thinking:true, suggestions:true, sources:true, workspaces:true}}, owner.id)!.share!;
    const viewed = db.getChatByShareId(share.id), cloned = db.cloneChatByShareId(share.id, undefined, reader.id);
    if (viewed.status !== "ok" || cloned.status !== "ok") throw Error("fixture projection failed");
    for (const target of [viewed.chat,db.getChat(cloned.chat.id, reader.id)!]) {
      assert.deepEqual(target.messages.map(m => m.content), ["Ordinary parent reply"]);
      assert(!JSON.stringify(target).includes(marker));
    }
  }
});

test("new shares include every content category while existing explicit and legacy choices stay intact", async () => {
  const auth=await import("../server/auth/auth"),db=await import("../server/db/db-store");
  const user=auth.createUser("share-defaults-owner","synthetic-account-password");
  const chat=db.createChat("Defaults",undefined,user.id);
  db.appendMessage(chat.id,{id:"assistant",role:"assistant",content:"Response",thinking:"Reasoning",suggestions:["Next"]},user.id);
  let share=db.updateChatShare(chat.id,{active:true},user.id)!.share!;
  const visible=db.getChatByShareId(share.id);assert.equal(visible.status,"ok");
  if(visible.status==="ok"){assert.equal(visible.chat.messages[0].thinking,"Reasoning");assert.deepEqual(visible.chat.messages[0].suggestions,["Next"]);}
  const hidden={attachments:false,thinking:false,tools:false,suggestions:false,sources:false,workspaces:false};
  share=db.updateChatShare(chat.id,{content:hidden},user.id)!.share!;
  assert.deepEqual(db.updateChatShare(chat.id,{active:false},user.id)!.share!.content,hidden);
  assert.deepEqual(db.updateChatShare(chat.id,{active:true},user.id)!.share!.content,hidden);
  const legacy=db.createChat("Legacy defaults",undefined,user.id),now=new Date().toISOString();
  db.saveChat({...legacy,share:{id:"legacy-share",active:true,createdAt:now,updatedAt:now}});
  assert.equal(db.updateChatShare(legacy.id,{active:false},user.id)!.share!.content,undefined);
});

test("the public view and private clone share only opted-in chat content, never runtime state", async () => {
  const auth = await import("../server/auth/auth"), db = await import("../server/db/db-store");
  const owner = auth.createUser("projection-owner", "synthetic-account-password");
  const visitor = auth.createUser("projection-visitor", "synthetic-account-password");
  const source = db.createChat("Public projection QA", undefined, owner.id);
  const now = new Date().toISOString();
  db.saveChat({
    ...source,
    runStatus: "waiting_for_user",
    sessionState: { input: "private-draft-text" },
    queuedMessages: [{ id: "queue", text: "private-queued-text" }],
    approvedPatterns: ["private-approval-text"],
    modelId: "private-model-selection",
    workspaces: [{ id: "plan", type: "plan", name: "Plan", content: "selected-workspace-text", createdAt: now, updatedAt: now, idempotencyKey: "private-workspace-key" }],
    messages: [{
      id: "assistant-message", role: "assistant", createdAt: now, thinking: "opt-in-reasoning-text",
      content: "Visible response\n\n```sources\nhttps://example.test/source-only\n```",
      parts: [{ type: "thinking", content: "hidden-transcript-part" }],
      references: [{ kind: "note", id: "visible-reference", label: "Reference", content: "unshared-note-body", path: "private-reference-path" }],
      suggestions: ["opt-in-suggestion-text"],
      runMetadata: { completedAt: now, modelId: "published-model", connectionId: "private-provider-id" },
      tools: [
        { id: "plan", kind: "plan", name: "create_plan", status: "completed", result: "workspace-tool-data" },
        { id: "generic", kind: "other", name: "say", status: "completed", result: "generic-tool-data" },
      ],
    }],
  });
  const disabled = { attachments: false, thinking: false, tools: false, suggestions: false, sources: false, workspaces: false };
  const token = db.updateChatShare(source.id, { active: true, password: "synthetic-view-password", content: disabled }, owner.id)!.share!.id;
  assert.equal(db.cloneChatByShareId(token, undefined, visitor.id).status, "not_found");
  const readAndClone = () => {
    const view = db.getChatByShareId(token, "synthetic-view-password");
    const cloned = db.cloneChatByShareId(token, "synthetic-view-password", visitor.id);
    assert.equal(view.status, "ok"); assert.equal(cloned.status, "ok");
    if (view.status !== "ok" || cloned.status !== "ok") throw new Error("fixture authorization failed");
    const stored = db.getChat(cloned.chat.id, visitor.id);
    assert.ok(stored);
    assert.deepEqual(JSON.parse(JSON.stringify(stored.messages[0])), JSON.parse(JSON.stringify(view.chat.messages[0])));
    assert.equal(stored.ownerId, visitor.id);
    assert.equal(stored.runStatus, "idle");
    assert.equal(stored.share, undefined);
    assert.equal(db.getChat(cloned.chat.id, owner.id), null);
    for (const candidate of [view.chat, stored]) {
      assert.doesNotMatch(JSON.stringify(candidate), /private-|hidden-transcript-part|unshared-note-body/);
    }
    return view.chat;
  };
  const hidden = readAndClone();
  assert.equal(hidden.messages[0].content, "Visible response");
  assert.equal(hidden.workspaces, undefined);
  assert.deepEqual(hidden.messages[0].tools, []);
  assert.doesNotMatch(JSON.stringify(hidden), /selected-workspace-text|workspace-tool-data|generic-tool-data|opt-in-/);

  db.updateChatShare(source.id, { content: { ...disabled, workspaces: true } }, owner.id);
  const plansOnly = readAndClone();
  assert.equal(plansOnly.workspaces?.[0].content, "selected-workspace-text");
  assert.deepEqual(plansOnly.messages[0].tools?.map(tool => tool.id), ["plan"]);

  db.updateChatShare(source.id, { content: { ...disabled, tools: true, sources: true, suggestions: true } }, owner.id);
  const toolsOnly = readAndClone();
  assert.equal(toolsOnly.workspaces, undefined);
  assert.deepEqual(toolsOnly.messages[0].tools?.map(tool => tool.id), ["generic"]);
  assert.match(toolsOnly.messages[0].content, /source-only/);
  assert.deepEqual(toolsOnly.messages[0].suggestions, ["opt-in-suggestion-text"]);
  assert.equal(db.getChat(source.id, owner.id)?.sessionState?.input, "private-draft-text");
});

test("chat share settings require the authenticated owning account", async () => {
  const auth = await import("../server/auth/auth");
  const db = await import("../server/db/db-store");
  const { GET } = await import("../app/api/chats/[id]/share/route");
  const owner = auth.createUser("private-sharing-owner", "synthetic-account-password");
  const other = auth.createUser("private-sharing-other", "synthetic-account-password");
  const session = auth.authenticateUser(other.username, "synthetic-account-password")!.token;
  const chat = db.createChat("Private metadata", undefined, owner.id);
  const context = { params: Promise.resolve({ id: chat.id }) };
  assert.equal((await GET(new Request("http://localhost"), context)).status, 401);
  const response = await GET(new Request("http://localhost", { headers: { cookie: "ai_chat_auth=" + session } }), context);
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { error: "Not found" });
  assert.equal(db.getChat(chat.id, owner.id)?.share, undefined);
});

test("chat shares use the preset and ignore legacy overrides; locked and revoked links show no card", async () => {
  const auth = await import("../server/auth/auth");
  const db = await import("../server/db/db-store");
  const { GET, PATCH, DELETE } = await import("../app/api/chats/[id]/share/route");
  const { GET: publicGet, POST: publicPost } = await import("../app/api/share/route");
  const { sharedChatMetadata: metadata } = await import("../server/chats/chat-share-metadata");
  const { saveVerifiedPublicBaseUrl } = await import("../server/settings/public-base-settings");
  const { GET: image } = await import("../app/share/opengraph-image/route");
  const sharp = (await import("sharp")).default;
  saveVerifiedPublicBaseUrl({ state: "configured", url: "https://metis.example.com" });
  const owner = auth.createUser("social-preview-owner", "synthetic-account-password");
  const other = auth.createUser("social-preview-other", "synthetic-account-password");
  const ownerToken = auth.authenticateUser(owner.username, "synthetic-account-password")!.token;
  const otherToken = auth.authenticateUser(other.username, "synthetic-account-password")!.token;
  const title = "Analyse & Planung <Metis> – Übersicht 🌙";
  const chat = db.createChat(title, undefined, owner.id);
  db.appendMessage(chat.id, { role: "user", content: "Do not reuse this private message" }, owner.id);
  const context = { params: Promise.resolve({ id: chat.id }) };
  const request = (method: string, token: string, body?: unknown) => new Request("http://localhost/api/chats/" + chat.id + "/share", {
    method, headers: { cookie: "ai_chat_auth=" + token, "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const fallback = await metadata();
  assert.deepEqual(fallback, { title: "Shared chat", robots: { index: false, follow: false, noarchive: true }, referrer: "no-referrer" });

  const preview = { title: "Opt-in title", description: "Explicit summary & detail", imageUrl: "https://example.com/card.jpg" };
  assert.equal((await PATCH(request("PATCH", ownerToken, { preview }), context)).status, 400);
  assert.equal(db.getChat(chat.id, owner.id)?.share, undefined);

  const before = await PATCH(request("PATCH", ownerToken, { active: true }), context);
  const shareId: string = (await before.json()).share.id;
  const imageUrl = "https://metis.example.com/share/opengraph-image?id=" + shareId;
  const fetchImage = () => image(new Request(imageUrl));
  const generated = await fetchImage();
  assert.equal(generated.status, 200);
  assert.equal(generated.headers.get("content-type"), "image/png");
  assert.match(generated.headers.get("cache-control") ?? "", /\bno-store\b/);
  const png = await generated.arrayBuffer();
  const dimensions = await sharp(Buffer.from(png)).metadata();
  assert.deepEqual([dimensions.width, dimensions.height], [1200, 630]);
  db.appendMessage(chat.id, { role: "assistant", content: "Messages never affect the generated picture" }, owner.id);
  assert.deepEqual(Buffer.from(await (await fetchImage()).arrayBuffer()), Buffer.from(png));
  assert.equal((await metadata(shareId)).title, title);
  assert.deepEqual(await metadata(chat.id), fallback);
  assert.deepEqual(await metadata(["other", shareId]), fallback);

  assert.equal((await PATCH(request("PATCH", otherToken, { active: false }), context)).status, 404);
  assert.equal((await PATCH(request("PATCH", ownerToken, { preview }), context)).status, 400);
  // A legacy stored override must neither replace the preset nor appear in responses.
  db.updateChatShare(chat.id, { preview }, owner.id);
  assert.deepEqual(db.getChat(chat.id, owner.id)?.share?.preview, preview);
  assert.equal((await (await GET(request("GET", ownerToken), context)).json()).share.preview, undefined);
  const publicUrl = "http://localhost/api/share?id=" + shareId;
  const fetchPublic = () => publicGet(new Request(publicUrl));
  assert.equal((await (await fetchPublic()).json()).chat.share.preview, undefined);
  const populated = await metadata(shareId);
  assert.deepEqual(populated.openGraph, {
    type: "website", title, description: "View this chat on Metis", images: [{ url: imageUrl, alt: title }],
  });
  assert.deepEqual(populated.twitter, {
    card: "summary_large_image", title, description: "View this chat on Metis", images: [imageUrl],
  });
  assert.deepEqual(populated.robots, fallback.robots);
  assert.equal(populated.referrer, "no-referrer");
  assert.doesNotMatch(JSON.stringify(populated), /private message|Explicit summary|example.com\/card/);

  for (const invalid of [[], { title: "Rejected", unknown: true }, { description: "line\nbreak" }, { imageUrl: "http://example.com/card.jpg" },
    { imageUrl: "https://localhost.local/card.jpg" }, { imageUrl: "https://person@example.com/card.jpg" }]) {
    const rejected = await PATCH(request("PATCH", ownerToken, { active: false, preview: invalid }), context);
    assert.equal(rejected.status, 400);
    assert.deepEqual(await metadata(shareId), populated);
  }

  await PATCH(request("PATCH", ownerToken, { password: "synthetic-preview-password" }), context);
  assert.deepEqual(await metadata(shareId), fallback);
  assert.equal((await fetchImage()).status, 404);
  const gated = await fetchPublic();
  assert.equal(gated.status, 401);
  assert.equal((await gated.json()).share.preview, undefined);
  const unlocked = await publicPost(new Request(publicUrl, {
    method: "POST", body: JSON.stringify({ id: shareId, password: "synthetic-preview-password" }),
  }));
  assert.equal(unlocked.status, 200);
  assert.equal((await unlocked.json()).chat.share.preview, undefined);
  assert.deepEqual(await metadata(shareId), fallback);
  await PATCH(request("PATCH", ownerToken, { password: null }), context);
  assert.deepEqual(await metadata(shareId), populated);

  await PATCH(request("PATCH", ownerToken, { active: false }), context);
  assert.deepEqual(await metadata(shareId), fallback);
  assert.equal((await fetchPublic()).status, 404);
  assert.equal((await fetchImage()).status, 404);
  await PATCH(request("PATCH", ownerToken, { active: true }), context);
  assert.deepEqual(await metadata(shareId), populated);

  assert.equal((await PATCH(request("PATCH", ownerToken, { preview: null }), context)).status, 400);
  assert.deepEqual(await metadata(shareId), populated);
  db.saveChat({ ...db.getChat(chat.id, owner.id)!, title: "Renamed share" });
  assert.equal((await metadata(shareId)).title, "Renamed share");
  const renamedImage = await (await fetchImage()).arrayBuffer();
  assert.notDeepEqual(Buffer.from(renamedImage), Buffer.from(png));
  db.saveChat({ ...db.getChat(chat.id, owner.id)!, title: "W".repeat(120) });
  const longImage = Buffer.from(await (await fetchImage()).arrayBuffer());
  const tile = (image: Buffer, left: number, top: number, width: number, height: number) =>
    sharp(image).extract({ left, top, width, height }).raw().toBuffer();
  const { shareOgPreset } = await import("../server/chats/share-og-layout");
  const box = shareOgPreset("chat", "View this chat on Metis").title;
  const same = async (x: number, y: number, w: number, h: number) =>
    (await tile(longImage, x,y,w,h)).equals(await tile(Buffer.from(png), x,y,w,h));
  // Check the whole canvas outside the current title slot. Avoid printing
  // megabytes of binary differences when one pixel changes.
  assert.equal(await same(box.left,box.top,box.width,box.height),false);
  assert.ok(await same(0,0,1200,box.top));
  assert.ok(await same(0,box.top+box.height,1200,630-box.top-box.height));
  assert.ok(await same(0,box.top,box.left,box.height));
  assert.ok(await same(box.left+box.width,box.top,1200-box.left-box.width,box.height));
  assert.equal((await DELETE(request("DELETE", ownerToken), context)).status, 200);
  assert.deepEqual(await metadata(shareId), fallback);
  assert.deepEqual(await metadata("unknown-token"), fallback);
  assert.equal((await fetchImage()).status, 404);
});

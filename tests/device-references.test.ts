import assert from "node:assert/strict";
import { after, test } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { normalizeComposerDraftReferences, removeComposerReferenceMention, retainComposerDraftReferences } from "../lib/composer-references";
import type { ReferenceResult } from "../lib/reference-search";
import { resolveReferenceQuery } from "../lib/reference-query";

const root = mkdtempSync(path.join(os.tmpdir(), "metis-device-mentions-"));
Object.assign(process.env, { AI_CHAT_ROOT: root, AI_CHAT_INSTALL_DIR: process.cwd(), AI_CHAT_SERVER_SOURCE_DIR: process.cwd(),
  CHAT_DATA_DIR: root, CHAT_DB_PATH: path.join(root, "chat.sqlite"), AGENT_CWD: root, CHAT_LEGACY_HEADER_AUTH: "false" });
after(() => rmSync(root, { recursive: true, force: true }));

test("device picker, draft, submit and queued context retain only the actor's current paired identity", async () => {
  const [auth, store, projects, sharing, devices, api, submit, jobs, ctx, scoped, prompt] = await Promise.all([
    import("../lib/auth"), import("../lib/db-store"), import("../lib/projects"), import("../lib/project-sharing"),
    import("../lib/remote-clients"), import("../app/api/references/route"), import("../lib/chat-submit"), import("../lib/db-jobs"),
    import("../lib/context"), import("../lib/context-scope"), import("../lib/providers/prompt-context"),
  ]);
  const account = (name: string) => {
    const id = auth.createUser(name, "synthetic-test-only").id;
    return { id, cookie: "ai_chat_auth=" + auth.authenticateUser(name, "synthetic-test-only")!.token };
  };
  const owner = account("device-ref-owner"), guest = account("device-ref-member");
  const project = projects.createProject({name:"Shared fixture", ownerId: owner.id});
  sharing.respondProjectInvitation(sharing.inviteProjectMember(project.id, owner.id, "device-ref-member").id, guest.id, "accept");
  const chat = store.createChat("Shared chat", undefined, owner.id);
  chat.projectId = project.id; store.saveChat(chat);
  const enroll = (id: string, hostname: string) => devices.registerRemoteClient(devices.createEnrollmentToken(id).token,
    {name:"Laptop", hostname, os:"Linux"})!.client!;
  const a = enroll(owner.id, "desk-a"), b = enroll(owner.id, "desk-b"), foreign = enroll(guest.id, "desk-a");
  const search = async (q: string, kind = "device", cookie = owner.cookie, chatId = chat.id): Promise<ReferenceResult[]> => {
    const params = new URLSearchParams({ q, chatId });
    if (kind) params.set("kind", kind);
    const res = await api.GET(new Request("http://fixture/api/references?" + params, {headers:{cookie}}));
    assert.equal(res.status, 200); return (await res.json()).results;
  };
  const entries = await search("Laptop");
  assert.deepEqual(new Set(entries.map(x => x.id)), new Set([a.id, b.id]));
  assert.notEqual(entries[0].label, entries[1].label);
  assert.deepEqual(Object.keys(entries[0]).sort(), ["detail", "id", "kind", "label"]);
  assert.deepEqual((await search("desk-b", "")).filter(x=>x.kind==="device").map(x=>x.id), [b.id]);
  assert.deepEqual((await search("desk-a", "device", guest.cookie)).map(x=>x.id), [foreign.id]);
  assert.deepEqual(resolveReferenceQuery("Geräte Laptop"), {kind:"device",query:"Laptop"});
  const [first, second] = normalizeComposerDraftReferences(entries.map(item => ({...item, path:"ignored", target:"ignored"})));
  const text = removeComposerReferenceMention("@" + first.label + " @" + second.label, first.label, [first.label,second.label]);
  assert.deepEqual(retainComposerDraftReferences(text,[first,second]), [second]);
  assert.deepEqual(Object.keys(second).sort(), ["id","kind","label"]);

  const makeRef = (id: string) => ({ kind:"device" as const, id, label:"FORGED", path:"/FORGED", content:"FORGED", source:"explicit" as const });
  const send = (id: string) => submit.submitChat(new Request("http://fixture/api/chat", { method:"POST", headers:{cookie:owner.cookie},
    body:JSON.stringify({chatId:chat.id, message:"Inspect the selected device", references:[makeRef(id)]}) }));
  assert.equal((await send(foreign.id)).status,409);
  assert.deepEqual(ctx.resolveReferences(undefined,chat.id,[makeRef(a.id)]), []);
  const privateChat = store.createChat("Private fixture",undefined,owner.id); privateChat.incognito = true; store.saveChat(privateChat);
  assert.deepEqual(await search("", "device",owner.cookie,privateChat.id),[]);
  assert.deepEqual(scoped.resolveScopeReferences(owner.id,chat.id,[makeRef(a.id)],true),[]);
  devices.updateRemoteClient(a.id,owner.id,{name:"Renamed laptop"});
  const sent = await send(a.id); assert.equal(sent.status,202);
  const job = jobs.getJob((await sent.json()).jobId)!;
  const ref = job.references![0];
  assert.equal(ref.id, a.id); assert.equal(ref.label, "Renamed laptop"); assert.equal(job.assistantDeviceId, undefined);
  assert.equal(ref.path, undefined); assert.doesNotMatch(JSON.stringify(ref), /FORGED/);
  assert.deepEqual(store.getChat(chat.id,owner.id)!.messages.at(-1)?.references,[ref]);
  assert.match(prompt.buildProviderPrompt({job}),new RegExp("client_id=" + a.id));
  devices.revokeRemoteClient(a.id,owner.id);
  assert.deepEqual(await search(a.id), []);
  assert.doesNotMatch(prompt.buildProviderPrompt({job}), new RegExp("client_id=" + a.id));
  devices.deleteRemoteClient(a.id,owner.id); enroll(owner.id,"desk-a");
  assert.deepEqual(scoped.resolveScopeReferences(owner.id,chat.id,[makeRef(a.id)]),[]);
  assert.equal((await send(a.id)).status,409);
});

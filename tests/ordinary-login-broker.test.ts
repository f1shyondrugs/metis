import {test} from "node:test";
import assert from "node:assert/strict";
import {randomBytes} from "node:crypto";
import {SavedBrowserLogins} from "../services/browser-login/core";
import {newOrdinaryPeer,ordinaryKey,canonicalTarget,type OrdinaryTarget} from "../services/browser-login/ordinary-channel";
import {unseal} from "../services/browser-login/credential-envelope.mjs";

test("ordinary issue is bound, single use; persistence waits for acknowledged fill",async()=>{
 const core=new SavedBrowserLogins(randomBytes(32),":memory:");
 try{
 const peer=newOrdinaryPeer(), target:OrdinaryTarget={owner:"fixture",chat:"chat",origin:"https://fixture.invalid",targetId:"verified-document",fields:["email"]};
 const run=(op:string,extra:Record<string,unknown>={})=>core.ordinaryAction({op,target,...extra});
 const {id,sender,available}=run("prepare",{recipient:peer.publicKey});
 assert.equal(available,false);
 const key=ordinaryKey(peer.privateKey,sender,canonicalTarget(target),id!);
 for(const change of [{chat:"other"},{owner:"other"},{targetId:"replaced"},{origin:"https://other.invalid"},{fields:["password"]},{credentialId:"missing"}])
 assert.throws(()=>run("issue",{id,target:{...target,...change}}));
 assert.deepEqual(run("renew",{id}),{status:"waiting"});
 assert.throws(()=>run("issue",{id,values:{password:"unexpected"}}));
 const values={email:"fixture@example.invalid"};
 const issue=run("issue",{id,values,persist:true});
 assert.deepEqual(Object.keys(issue),["envelope"]);
 assert.throws(()=>run("issue",{id,values}));assert.throws(()=>run("renew",{id}));
 const list=()=>core.dispatch({owner:target.owner,operation:"list"},true);
 assert.equal(JSON.stringify(await list()).includes(target.origin),false);
 const p=unseal(key,target.owner,id!,issue.envelope!) as {values:unknown;receipt:string};assert.deepEqual(p.values,values);
 assert.throws(()=>run("ack",{id,receipt:"wrong"}));
 assert.deepEqual(run("ack",{id,receipt:p.receipt}),{status:"filled"});
 assert.equal(JSON.stringify(await list()).includes(target.origin),true);
 assert.throws(()=>run("ack",{id,receipt:p.receipt}));
 }finally{await core.close()}
});

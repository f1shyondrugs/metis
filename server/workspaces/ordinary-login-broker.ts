import http from "node:http";
import {newOrdinaryPeer,ordinaryKey,canonicalTarget,type OrdinaryTarget,type OrdinaryField} from "../../services/browser-login/ordinary-channel";
export type { OrdinaryTarget, OrdinaryField };
import {unseal} from "../../services/browser-login/credential-envelope.mjs";
import {requireProtectedLoginIsolation} from "../devices/native-isolation-policy";

async function call(body:object):Promise<Record<string,unknown>> {
 requireProtectedLoginIsolation();
 return new Promise((resolve,reject)=>{
  const fail=()=>reject(Error("Ordinary login unavailable"));
  const r=http.request({socketPath:process.env.METIS_BROWSER_LOGIN_SOCKET||"/run/metis-browser-login/client.sock",path:"/ordinary",method:"POST",agent:false,timeout:10000},s=>{
   let n=0;const chunks:Buffer[]=[];
   s.on("data",c=>{if((n+=c.length)>131072)s.destroy();else chunks.push(c)});
   s.on("aborted",fail);s.on("error",fail);s.on("end",()=>{try{if(s.statusCode!==200)throw Error();resolve(JSON.parse(Buffer.concat(chunks).toString()))}catch{fail()}});
  });r.on("timeout",()=>r.destroy());r.on("error",fail);r.end(JSON.stringify(body));
 });
}
export async function prepareOrdinaryLogin(target:OrdinaryTarget,apply:(values:OrdinaryValues)=>Promise<void>):Promise<OrdinaryLoginOperation>{
 const t=structuredClone(target),peer=newOrdinaryPeer();
 const prepared=await call({op:"prepare",target:t,recipient:peer.publicKey});
 const id=prepared.id; if(typeof id!=="string"||prepared.status!=="prepared")throw Error("Ordinary login unavailable");
 const key=ordinaryKey(peer.privateKey,prepared.sender,canonicalTarget(t),id);
 const send=(op:string,extra:object={})=>call({op,target:t,id,...extra});
 let used=false;
 return {
  available:prepared.available===true,
  async cancel(){used=true;key.fill(0);await send("cancel")},
  async fill(input){
   if(used)throw Error("Ordinary login unavailable");used=true;
   try{
    const reply=await send("issue",{values:input.values,persist:input.persist});
    if(typeof reply.envelope!=="string")throw Error();
    const p=unseal(key,t.owner,id,reply.envelope) as {values:OrdinaryValues;expires:number;receipt:string};
    if(!(p.expires>Date.now())||Object.keys(p.values).length!==t.fields.length||!t.fields.every(f=>typeof p.values[f]==="string"))throw Error();
    await apply(p.values);if((await send("ack",{receipt:p.receipt})).status!=="filled")throw Error();
   }catch{await send("cancel").catch(()=>{});throw Error("Ordinary login unavailable")}finally{key.fill(0)}
  }
 };
}
/** Server-only integration contract. Construct only after resolving and validating
 * actual page/document/field handles under the ordinary engine action lock. */
export type OrdinaryValues = Partial<Record<OrdinaryField,string>>;
export interface OrdinaryLoginOperation {
 /** Revalidate the original handles and destination while holding the action lock
  * before calling, and again in the callback immediately before field fill. */
 readonly available:boolean;
 fill(input:{values?:OrdinaryValues; persist?:boolean}):Promise<void>;
 cancel():Promise<void>;
}

import {randomUUID} from "node:crypto";
import type {Page} from "playwright";
import {CredentialFieldsNotVisible,SecureBrowserInputs,type CredentialField} from "./browser-secure-input";
import {prepareOrdinaryLogin,type OrdinaryValues} from "./ordinary-login-broker";

type Options={fields?:CredentialField[];selector?:string;usernameSelector?:string;emailSelector?:string;credentialId?:string;replace?:boolean};
type Exclusive=<T>(fn:()=>Promise<T>)=>Promise<T>;
type Lease={owner:string;chat:string;cancel:()=>void;renew:()=>Promise<boolean>;fill:(values:OrdinaryValues,persist:boolean,authorized:()=>boolean)=>Promise<void>;filled:boolean;persist:boolean};
export class OrdinaryLoginAdapter {
 private leases=new Map<string,Lease>();private inputs=new SecureBrowserInputs();
 constructor(private broker:typeof prepareOrdinaryLogin=prepareOrdinaryLogin){}
 async prepare(owner:string,chat:string,tabId:string,page:Page,current:()=>boolean,options:Options,lock:Exclusive){
  if(!current())throw Error("Page unavailable");
  for(const l of this.leases.values())if(l.owner===owner&&l.chat===chat)l.cancel();
  // Distinct live JS/DOM handles, including across reloads at an identical URL.
  const doc=await page.evaluateHandle(()=>document), fields=[...new Set(options.fields??["password" as const])];
  let p;
  try{p=await this.inputs.prepare(owner,chat,page,options.selector,{...options,fields,exactFields:true});}
  catch(e){await doc.dispose().catch(()=>{});if(e instanceof CredentialFieldsNotVisible)return {status:"login_fields_not_visible" as const,missingFields:e.missingFields};throw e;}
  const {requestId,origin}=p;
  const target={owner,chat,origin,targetId:randomUUID(),fields,credentialId:options.credentialId};
  let timer:NodeJS.Timeout,attempted=false;
  const live=()=>this.leases.get(requestId)===lease && current() && !page.isClosed();
  const valid=async()=>live() && await doc.evaluate(d=>d===document).catch(()=>false) && await this.inputs.validFields(owner,chat,requestId,page).catch(()=>false);
  const expireLater=()=>{clearTimeout(timer);timer=setTimeout(()=>lease.cancel(),5*60_000).unref();};
  const dispose=()=>{clearTimeout(timer);this.leases.delete(requestId);this.inputs.cancel(owner,chat,requestId);void doc.dispose().catch(()=>{});};
  const operation=async(authorized:()=>boolean)=>{
    if(!authorized()||!await valid())throw Error("Original login form unavailable");
    return this.broker(target,async values=>{
      if(!authorized()||!await valid()||!authorized())throw Error("Original login form unavailable");
      await this.inputs.fillValues(owner,chat,requestId,values);
    });
  };
  const lease:Lease={owner,chat,filled:false,persist:false,cancel:dispose,
   renew:()=>lock(async()=>{
     if(lease.filled){expireLater();return true;}
     if(!await valid() || !this.inputs.renew(owner,chat,requestId,page)){dispose();return false;}
     expireLater();return true;
   }),
   fill:(values,persist,authorized)=>lock(async()=>{
     if(attempted||!authorized()||!await valid())throw Error("Login request unavailable");attempted=true;
     try {const op=await operation(authorized);await op.fill({values,persist});lease.filled=true;lease.persist=persist;expireLater();}
     catch{dispose();throw Error("Login request unavailable");}
   })
  };
  this.leases.set(requestId,lease);expireLater();
  try{
    // Do not keep a vault operation or decrypted value alive while a person is
    // deciding. Only the authenticated question can renew the existing DOM handle.
    const op=await operation(live);
    if(!options.replace && op.available){
      attempted=true;
      try{await op.fill({});}finally{dispose();}
      return {status:"filled_saved" as const,origin};
    }
    await op.cancel();
    if(options.credentialId)throw Error("Saved entry unavailable");
    return {status:"input_required" as const,secureInput:{browserMode:"native-private" as const,requestId,origin,fields,expiresAt:null}};
  }catch{dispose();throw Error("Login request unavailable");}
 }
 private get(owner:string,chat:string,id:string){const l=this.leases.get(id);if(!l||l.owner!==owner||l.chat!==chat)throw Error("Login request unavailable");return l;}
 fill(owner:string,chat:string,id:string,values:OrdinaryValues,persist:boolean,authorized:()=>boolean){return this.get(owner,chat,id).fill(values,persist,authorized);}
 async renew(owner:string,chat:string,id:string){
   const l=this.leases.get(id);return {requestId:id,status:l?.owner===owner&&l.chat===chat&&await l.renew()?"waiting":"handle_lost"};
 }
 status(owner:string,chat:string,id:string){const l=this.get(owner,chat,id);return {filled:l.filled,scope:l.persist?"permanent":"chat"};}
 cancel(owner:string,chat:string,id:string){const lease=this.leases.get(id);if(lease?.owner===owner&&lease.chat===chat)lease.cancel();}
}
const state=globalThis as typeof globalThis & {__metisOrdinaryLoginV1?:OrdinaryLoginAdapter};
export const ordinaryLogin=state.__metisOrdinaryLoginV1??=new OrdinaryLoginAdapter();

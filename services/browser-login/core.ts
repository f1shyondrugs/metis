import {canonicalTarget,newOrdinaryPeer,ordinaryKey,type OrdinaryTarget} from "./ordinary-channel";
import {seal,unseal} from "./credential-envelope.mjs";
import { DatabaseSync } from "node:sqlite";
import {parseProtectedLoginReply,requireProtectedInput,type ProtectedLoginReply} from "../../server/auth/protected-login-contract";
import { randomUUID } from "node:crypto";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright";
import { SecureBrowserInputs, CredentialFieldsNotVisible, browserInputSecrets, browserUrlSecrets, browserHasSecureInput, retainBrowserSecrets,type CredentialField } from "../../server/workspaces/browser-secure-input";
import { ProtectedLoginError } from "../../server/auth/protected-login-errors";
import {screenshotPage} from "../../server/workspaces/browser-screenshot-policy";
import {BROWSER_PUBLIC_URL_VALUE_SELECTOR,BROWSER_NAVIGATION_PARAMETER,createBrowserTextRedactor} from "../../server/workspaces/browser-redaction";
import { publicBrowserProxy } from "./public-proxy";
import { browserSecretRepresentations, loginNavigationOrigins, protectedRequestAllowed, withOperatorReturnOrigins } from "./navigation-policy";
import {ScopedCredentials} from "./scoped-credentials";
import {NamedVaultEntries} from "./named-vault";
import {consoleConnectionSchema,consoleTargetInfo,savedLoginSummaries,type SavedLogin} from "../../shared/contracts/credential-vault";
import {secureConsole} from "./console-client";
import { snapshotOperatorReturnOrigins, type OperatorReturnOrigins } from "./operator-return-origins";
import { installProtectedRedirectGuard } from "./redirect-guard";
import { installSinglePageNavigation } from "./single-page-navigation";

type PublicResource={body:Buffer;headers:Record<string,string>};
function publicResourceKey(value:string){const url=new URL(value);if(/^\d+$/.test(url.searchParams.get("_")||""))url.searchParams.delete("_");return url.href;}
type Session = { browser: Browser; context: BrowserContext; page: Page; origin: string; navigationOrigins:Set<string>; declaredOrigins:ReadonlySet<string>; publicResources:Map<string,PublicResource>;resourceBytes:number; used: number };
type LoginInput = Record<string, unknown> & {
  kind?:string; origin?:string; password?:string; username?:string; email?:string;
  entryOrigin?:string; requestId?:string; persist?:boolean; replace?:boolean; url?:string; fields?:CredentialField[];
  selector?:string; usernameSelector?:string; emailSelector?:string; action?:string;
  text?:string; exact?:boolean; key?:string; value?:string|string[]; includeSnapshot?:boolean; includeScreenshot?:boolean; quality?:number;
  deltaY?:number; width?:number; height?:number;
};
type Payload = { owner: string; chat?: string; operation: string; input?: LoginInput };
function requiredText(value:unknown):string {
  if(typeof value!=="string")throw Error("Missing protected login field");
  return value;
}

function verifiedConsolePrompt(reply: ProtectedLoginReply) {
  const prompt = requireProtectedInput(reply);
  if (reply.status !== "input_required" || !reply.sessionId || prompt.kind !== "console" ||
      prompt.sessionId !== reply.sessionId || !prompt.requestId || prompt.origin !== reply.label ||
      !prompt.expiresAt || !(Date.parse(prompt.expiresAt) > Date.now())) {
    throw new ProtectedLoginError("console_target_unavailable");
  }
  return prompt;
}

function controlLocator(page: Page, input: Pick<LoginInput,"selector"|"text"|"exact">) {
  if (typeof input.selector === "string" && input.selector.trim()) return page.locator(input.selector);
  if (typeof input.text === "string" && input.text.trim() && input.text.length <= 500) {
    // Ignore an inactive responsive duplicate; two visible matches still fail closed.
    return page.getByText(input.text,{exact:input.exact===true}).filter({visible:true});
  }
  throw new ProtectedLoginError("protected_control_unavailable");
}

async function protectedControl<T>(page: Page, action: () => Promise<T>): Promise<T> {
  try { return await action(); }
  catch (error) {
    if (page.isClosed()) throw new ProtectedLoginError("session_unavailable");
    if (error instanceof ProtectedLoginError) throw error;
    // Locator errors may include private page text or values.
    throw new ProtectedLoginError("protected_control_unavailable");
  }
}

export async function clickProtectedControl(
  page: Page, input: Pick<LoginInput,"selector"|"text"|"exact">, validateLink: (url: string) => void,
) {
  return protectedControl(page, async () => {
    const locator=controlLocator(page,input);
    const destination=await locator.evaluate(el => {
      const link=el.closest("a[href],area[href]") as HTMLAnchorElement|HTMLAreaElement|null;
      return link?.href || null;
    });
    if (destination && !/^javascript:/i.test(destination)) validateLink(destination);
    await locator.click();
  });
}

export class SavedBrowserLogins {
  private ordinary=new Map<string,{owner:string;chat:string;binding:string;key:Buffer;expires:number;receipt?:string;pending?:string;persist?:boolean}>();
  private dropOrdinary(id:string){this.ordinary.get(id)?.key.fill(0);this.ordinary.delete(id)}
  ordinaryAction(body:Record<string,unknown>){
    const deny=():never=>{throw Error("Ordinary login unavailable")};
    const t=body.target as {owner:string;chat:string;origin:string;targetId:string;fields:string[];credentialId?:string};
    if(!t||![t.owner,t.chat,t.targetId].every(v=>typeof v==="string"&&/^[\w-]{1,200}$/.test(v))||
      this.site(t.origin).origin!==t.origin||!Array.isArray(t.fields)||!t.fields.length||
      !t.fields.every(f=>["username","email","password"].includes(f))||new Set(t.fields).size!==t.fields.length||
      (t.credentialId!==undefined&&(typeof t.credentialId!=="string"||!t.credentialId)))return deny();
    const {owner,chat,origin,fields,credentialId}=t;
    if(credentialId)this.namedVault.requireBound(owner,credentialId,"browser",origin);
    const binding=canonicalTarget(t as OrdinaryTarget);
    for(const [id,r] of this.ordinary)if(r.expires<=Date.now())this.dropOrdinary(id);
    if(body.op==="prepare"){
      if(body.key!==undefined||this.ordinary.size>=256)return deny();
      for(const [id,r] of this.ordinary)if(r.owner===owner&&r.chat===chat)this.dropOrdinary(id);
      const id=randomUUID(),peer=newOrdinaryPeer(),key=ordinaryKey(peer.privateKey,body.recipient,binding,id);
      const saved=credentialId?this.credentials.namedBrowserValues(owner,origin):this.credentials.get(owner,chat,"browser",origin);
      this.ordinary.set(id,{owner,chat,binding,key,expires:Date.now()+60000});
      return {id,status:"prepared",sender:peer.publicKey,available:!!saved && fields.every(f=>typeof saved[f]==="string" && !!saved[f])};
    }
    const id=body.id;if(typeof id!=="string")return deny();
    const r=this.ordinary.get(id);if(!r||r.binding!==binding||body.key!==undefined||body.recipient!==undefined)return deny();
    if(body.op==="renew"&&!r.receipt){r.expires=Date.now()+60000;return {status:"waiting"}}
    if(body.op==="cancel"){this.dropOrdinary(id);return {status:"cancelled"}}
    if(body.op==="issue"&&!r.receipt){
      const supplied=body.values!==undefined;
      if(credentialId&&supplied||body.persist!==undefined&&typeof body.persist!=="boolean")return deny();
      const raw=supplied?body.values:credentialId?this.credentials.namedBrowserValues(owner,origin):this.credentials.get(owner,chat,"browser",origin);
      if(!raw||typeof raw!=="object"||Array.isArray(raw)||supplied&&Object.keys(raw).length!==fields.length)return deny();
      const values:Record<string,string>={};
      for(const f of fields){const v=(raw as Record<string,unknown>)[f];if(typeof v!=="string"||!v||v.length>4096)return deny();values[f]=v}
      r.expires=Math.min(r.expires,Date.now()+15000);r.receipt=randomUUID();
      if(supplied){r.pending=seal(this.key,owner,id,values);r.persist=body.persist===true}
      return {envelope:seal(r.key,owner,id,{values,expires:r.expires,receipt:r.receipt})};
    }
    if(body.op==="ack"&&r.receipt&&body.receipt===r.receipt){
      this.dropOrdinary(id);
      if(r.pending)this.credentials.saveValues(owner,chat,"browser",origin,unseal(this.key,owner,id,r.pending) as Record<string,unknown>,r.persist===true);
      return {status:"filled"};
    }
    return deny();
  }
  private db: DatabaseSync;
  private credentials:ScopedCredentials;
  private namedVault:NamedVaultEntries;
  private sessions = new Map<string, Session>();
  private expiry: ReturnType<typeof setInterval>;
  private starting = 0;
  private locks = new Map<string, Promise<unknown>>();
  private inputs = new SecureBrowserInputs();
  private requests = new Map<string, { owner: string; chat: string; origin: string; persist?:boolean }>();
  private proxy: Awaited<ReturnType<typeof publicBrowserProxy>> | undefined;
  private consoleRequests=new Map<string,{owner:string;chat:string;target:string;label:string;ticket?:string;attempted?:boolean;persist?:boolean;touched:number}>();
  private readonly operatorReturnOrigins: OperatorReturnOrigins;
  constructor(private key: Buffer, database: string, private testProxy?: string, operatorReturnOrigins: OperatorReturnOrigins = {}) {
    if (key.length !== 32) throw Error("Invalid key");
    this.operatorReturnOrigins = snapshotOperatorReturnOrigins(operatorReturnOrigins);
    this.db = new DatabaseSync(database);
    this.db.exec("PRAGMA journal_mode=WAL; PRAGMA secure_delete=ON; CREATE TABLE IF NOT EXISTS website_logins(owner TEXT NOT NULL, origin TEXT NOT NULL, envelope TEXT NOT NULL, PRIMARY KEY(owner,origin));");
    this.credentials=new ScopedCredentials(key,this.db);
    this.namedVault=new NamedVaultEntries(key,this.db);
    this.expiry = setInterval(() => { void this.cleanupIdleSessions(); }, 60_000);
    this.expiry.unref();
  }

  private async cleanupIdleSessions() {
    for(const [id,r] of this.ordinary)if(r.expires<=Date.now())this.dropOrdinary(id);
    // Unattended console intents have no PTY and contain routing metadata only.
    for(const [id,r] of this.consoleRequests) if(Date.now()-r.touched>=15*60_000)this.consoleRequests.delete(id);
    await Promise.allSettled([...this.sessions].map(async ([id, session]) => {
      const owner = id.split(":", 1)[0];
      if (this.locks.has(owner) || Date.now() - session.used < 15 * 60_000) return;
      const closing = session.browser.close();
      this.locks.set(owner, closing);
      try { await closing; if (this.sessions.get(id) === session) this.sessions.delete(id); }
      finally { if (this.locks.get(owner) === closing) this.locks.delete(owner); }
    }));
  }
  private site(value: string | undefined) {
    let url: URL;
    try { url = new URL(requiredText(value)); } catch { throw new ProtectedLoginError("https_required"); }
    if (url.protocol !== "https:" || url.username || url.password || url.port && url.port !== "443") throw new ProtectedLoginError("https_required");
    return url;
  }
  private scrub<T>(page: Page, value: T): T {
    const secrets = browserInputSecrets(page);
    const redact=createBrowserTextRedactor(secrets.flatMap(browserSecretRepresentations),browserUrlSecrets(page).flatMap(browserSecretRepresentations));
    if (typeof value === "string") return redact(value) as T;
    if (Array.isArray(value)) return value.map(item => this.scrub(page,item)) as T;
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([key,item]) => [key,this.scrub(page,item)])) as T;
    return value;
  }
  private async session(owner: string, chat: string, url?: string, entryOrigin?:string, passive = false) {
    const key = `${owner}:${chat}`;
    let session = this.sessions.get(key);
    if (session && Date.now() - session.used >= 15 * 60_000) {
      await session.browser.close();
      this.sessions.delete(key);
      session = undefined;
    }
    if (!session) {
      if (!url) throw new ProtectedLoginError("session_unavailable");
      if (this.sessions.size + this.starting >= 8 || this.starting >= 1) throw new ProtectedLoginError("session_limit");
      const target = this.site(url);
      if(entryOrigin!==undefined&&this.site(entryOrigin).origin!==entryOrigin)throw new ProtectedLoginError("https_required");
      const declaredOrigins = loginNavigationOrigins(target,entryOrigin?[entryOrigin]:[]);
      const navigationOrigins = withOperatorReturnOrigins(declaredOrigins, this.operatorReturnOrigins[target.origin]);
      this.starting++;
      let launched: Browser | undefined;
      try {
      this.proxy ??= this.testProxy ? undefined : await publicBrowserProxy();
      const browser = launched = await chromium.launch({ headless:true, chromiumSandbox:true,
        proxy:{server:this.testProxy || this.proxy!.url, bypass:"<-loopback>"},
        args:["--disable-quic", "--force-webrtc-ip-handling-policy=disable_non_proxied_udp"] })
        .catch((error:unknown) => {
          // Keep the reason traceable: a launch failure (missing browser binary, unusable sandbox) must not look like a silent outage.
          console.error(`[browser-login] chromium launch failed: ${String((error as Error)?.message||error).split("\n").slice(0,4).join(" | ").slice(0,600)}`);
          throw new ProtectedLoginError("protected_service_unavailable");
        });
      const context = await browser.newContext({serviceWorkers:"block",acceptDownloads:false,ignoreHTTPSErrors:Boolean(this.testProxy)});
      await installSinglePageNavigation(context);
      const page = await context.newPage();
      session = { browser, context, page, origin:target.origin, navigationOrigins, declaredOrigins, publicResources:new Map(),resourceBytes:0,used:Date.now() };
      const current = session;
      context.on("close",()=>{
        if(this.sessions.get(key)===current)this.sessions.delete(key);
        void browser.close().catch(()=>{});
      });
      context.setDefaultTimeout(8000); context.setDefaultNavigationTimeout(20_000);
      context.on("response",response=>{void(async()=>{
        const request=response.request();
        if(browserHasSecureInput(page)||request.method()!=="GET"||request.isNavigationRequest()||response.status()!==200||new URL(response.url()).origin===current.origin||current.publicResources.size>=64)return;
        const headers=await response.allHeaders();
        if(Number(headers["content-length"]||0)>1024*1024)return;
        const body=await response.body();
        if(body.length>1024*1024||current.resourceBytes+body.length>16*1024*1024)return;
        for(const name of ["set-cookie","content-encoding","content-length","transfer-encoding"])delete headers[name];
        const key=publicResourceKey(request.url());
        current.resourceBytes-=current.publicResources.get(key)?.body.length||0;
        current.publicResources.set(key,{body,headers});current.resourceBytes+=body.length;
      })().catch(()=>{});});
      await context.route("**/*", async route => {
        try {
          const request = route.request();
          const destination = this.site(request.url());
          // Keep arbitrary third parties blocked, while permitting the declared
          // SSO return site without forwarding the password to that site.
          if (browserHasSecureInput(page) && !protectedRequestAllowed(page,request,current.origin,current.navigationOrigins)) {
            // Re-render public school metadata/assets already received before
            // credentials. No live request, cookie or password leaves the process.
            const cached=request.method()==="GET"&&!request.isNavigationRequest()?current.publicResources.get(publicResourceKey(request.url())):undefined;
            if(cached)return route.fulfill({status:200,...cached});
            return route.abort();
          }
          return route.continue();
        } catch { return route.abort(); }
      });
      await context.routeWebSocket("**/*", socket => socket.close());
      // The init script routes ordinary popup navigation through the guarded
      // page. Unexpected targets still cannot outlive this single-page session.
      context.on("page", extra => { if (extra !== page) void extra.close(); });
      try { await installProtectedRedirectGuard(context,page,()=>({credentialOrigin:current.origin,origins:current.navigationOrigins})); }
      catch { await browser.close(); throw new ProtectedLoginError("page_unavailable"); }
      this.sessions.set(key, session);
      try { await page.goto(target.href, {waitUntil:"domcontentloaded"}); }
      catch { this.sessions.delete(key); await browser.close(); throw new ProtectedLoginError("page_unavailable"); }
      } catch (error) {
        this.sessions.delete(key);
        await launched?.close().catch(() => undefined);
        throw error;
      } finally { this.starting--; }
    }
    // A supplied URL seeds a new private context only. Repeated preparation
    // must preserve school selection, identifier steps and authenticated state.
    if (!passive) session.used = Date.now();
    return session;
  }
  private async state(session: Session, ownerView = false):Promise<ProtectedLoginReply> {
    const {page} = session;
    if(page.isClosed())throw new ProtectedLoginError("session_unavailable");
    if(!page.url().startsWith("https://"))throw new ProtectedLoginError("navigation_blocked");
    retainBrowserSecrets(page,(await session.context.cookies()).map(cookie=>cookie.value));
    const hidden=await page.locator('input[type="hidden"]').evaluateAll((elements,publicUrl)=>({
      secrets:elements.filter(el=>!el.matches(publicUrl)).map(el=>(el as HTMLInputElement).value),
      navigation:elements.filter(el=>el.matches(publicUrl)).map(el=>(el as HTMLInputElement).value),
    }),BROWSER_PUBLIC_URL_VALUE_SELECTOR).catch(()=>({secrets:[],navigation:[]}));
    retainBrowserSecrets(page,hidden.secrets);
    retainBrowserSecrets(page,hidden.navigation,true);
    const url=new URL(page.url());
    for(const [name,value] of [...url.searchParams,...new URLSearchParams(url.hash.slice(1))]){
      retainBrowserSecrets(page,[value],BROWSER_NAVIGATION_PARAMETER.test(name));
    }
    // Auth codes in redirect queries/fragments must never enter model context.
    const publicUrl=url.origin+url.pathname;
    const visibleUrl=ownerView ? page.url() : publicUrl;
    const state={sessionId:"protected",tabId:"protected",activeTabId:"protected",url:visibleUrl,title:await page.title(),tabs:[{id:"protected",url:visibleUrl,title:await page.title()}],viewport:page.viewportSize()};
    return ownerView ? state : this.scrub(page,state);
  }
  async dispatch(payload: Payload, management: boolean) {
    if (!/^[\w-]{1,200}$/.test(payload.owner) || payload.chat && !/^[\w-]{1,200}$/.test(payload.chat)) throw Error("Invalid identity");
    // Serialize revocation with all of this owner's in-flight fills, including
    // other chats. A concurrent delete/update must never be undone by a fill.
    const lock = payload.owner;
    const previous = this.locks.get(lock) ?? Promise.resolve();
    const next = previous.catch(()=>{}).then(()=>this.perform(payload,management));
    this.locks.set(lock,next);
    try { return await next; } finally { if (this.locks.get(lock)===next) this.locks.delete(lock); }
  }
  private async inspectConsole(owner:string,value:unknown){
    const connection=consoleConnectionSchema.parse(value);
    const reply=await secureConsole(owner,"vault","describe",connection).catch(()=>{throw new ProtectedLoginError("console_target_unavailable");});
    const target=requiredText(reply.target),info=consoleTargetInfo(target),label=requiredText(reply.label);
    if(!info||JSON.stringify(info.connection)!==JSON.stringify(connection))throw Error("Invalid console target");
    return {target,label};
  }
  private async perform({owner,chat,operation,input={}}: Payload, management: boolean): Promise<ProtectedLoginReply> {
    if(["forget_chat","delete","create","update","named_vault_mutate","close"].includes(operation))for(const [id,r] of this.ordinary)if(r.owner===owner)this.dropOrdinary(id);
    if(operation==="named_vault_list"&&management){
      this.namedVault.syncBound(owner,this.credentials.list(owner) as SavedLogin[]);
      return {entries:this.namedVault.list(owner)};
    }
    if(operation==="named_vault_mutate"&&management){
      this.namedVault.syncBound(owner,this.credentials.list(owner) as SavedLogin[]);
      return this.namedVault.mutate(owner,input);
    }
    if(operation==="inspect_console"&&management)return this.inspectConsole(owner,input.connection);
    if(operation==="vault_list"&&chat)return parseProtectedLoginReply({credentials:savedLoginSummaries(this.credentials.list(owner) as SavedLogin[])});
    if (operation === "list" && management) return parseProtectedLoginReply({credentials:this.credentials.list(owner)});
    if (operation === "delete" && management) {
      if(input.kind==="console"){
        this.credentials.delete(owner,"console",String(input.origin));
        this.namedVault.revokeBound(owner,"console",String(input.origin));
        return {status:"deleted"};
      }
      const origin = this.site(input.origin).origin;
      this.credentials.delete(owner,"browser",origin);
      this.namedVault.revokeBound(owner,"browser",origin);
      for (const [id,s] of this.sessions) if (id.startsWith(`${owner}:`) && s.origin===origin) {this.sessions.delete(id);await s.browser.close();}
      return {status:"deleted"};
    }
    if (operation === "create" && management) {
      if(input.kind==="console"){
        try{
          if(typeof input.password!=="string"||!input.password||input.password.length>4096)throw Error("Invalid credentials");
          const description=await this.inspectConsole(owner,input.connection);
          if(input.target!==description.target)throw new ProtectedLoginError("credential_target_changed");
          if(this.db.prepare("SELECT 1 FROM console_logins WHERE owner=? AND target=?").get(owner,description.target))throw new ProtectedLoginError("console_credential_exists");
          this.credentials.save(owner,"","console",description.target,input.password,true,description.label);
          return {status:"created",origin:description.target,kind:"console"};
        }finally{input.password="";}
      }
      if(input.kind && input.kind!=="browser")throw Error("Invalid credential kind");
      const origin=this.site(input.origin).origin;
      if(this.db.prepare("SELECT 1 FROM website_logins WHERE owner=? AND origin=?").get(owner,origin))throw new ProtectedLoginError("credential_exists");
      if(typeof input.password!=="string"||!input.password||input.password.length>4096)throw Error("Invalid credentials");
      const values=Object.fromEntries(["password","username","email"].filter(key=>input[key]!==undefined).map(key=>[key,input[key]]));
      this.credentials.saveValues(owner,"","browser",origin,values,true);
      input.password="";input.username="";input.email="";
      return {status:"created",origin};
    }
    if (operation === "update" && management) {
      if(input.kind==="console"){
        const target=String(input.origin);
        const existing=this.db.prepare("SELECT label FROM console_logins WHERE owner=? AND target=?").get(owner,target) as {label:string}|undefined;
        if(!existing)throw Error("Credential unavailable");
        this.credentials.save(owner,"","console",target,requiredText(input.password),true,existing.label);
        this.credentials.clearTemporary(owner,"console",target);input.password="";
        return {status:"updated"};
      }
      const origin=this.site(input.origin).origin;
      if(!["password","username","email"].some(key=>typeof input[key]==="string"&&input[key]))throw Error("Invalid credentials");
      const result=this.db.prepare("SELECT 1 FROM website_logins WHERE owner=? AND origin=?").get(owner,origin);
      if(!result)throw new ProtectedLoginError("credential_unavailable");
      this.credentials.saveValues(owner,"","browser",origin,Object.fromEntries(["password","username","email"].filter(key=>input[key]!==undefined).map(key=>[key,input[key]])),true);
      input.password="";
      this.credentials.clearTemporary(owner,"browser",origin);
      for(const [id,s] of this.sessions)if(id.startsWith(`${owner}:`)&&s.origin===origin){this.sessions.delete(id);await s.browser.close();}
      return {status:"updated"};
    }
    if (!chat) throw Error("Chat required");
    const revokeConsole = () => {
      for(const [id,r] of this.consoleRequests)if(r.owner===owner&&r.chat===chat)this.consoleRequests.delete(id);
    };
    if(operation==="renew_input"&&management){
      const id=requiredText(input.requestId);
      const consoleRequest=this.consoleRequests.get(id);
      if(consoleRequest?.owner===owner&&consoleRequest.chat===chat){consoleRequest.touched=Date.now();return {status:"waiting"};}
      const request=this.requests.get(id),session=this.sessions.get(owner+":"+chat);
      if(request && (request.owner!==owner||request.chat!==chat))throw new ProtectedLoginError("session_unavailable");
      if(!session || !request || !this.inputs.renew(owner,chat,id,session.page))return {status:"handle_lost",requestId:id};
      session.used=Date.now();
      return {status:"waiting"};
    }
    if(operation==="console_prepare"||operation==="console_elevate"||operation==="console_prepare_named"){
      const named=operation==="console_prepare_named";
      const entryId=named?requiredText(input.credentialId):undefined;
      let targetBefore:string|undefined;
      if (entryId) {
        if(input.replace)throw new ProtectedLoginError("credential_unavailable");
        this.namedVault.requireBound(owner,entryId,"console");
        const {target}=await this.inspectConsole(owner,input.method==="ssh"
          ? {method:input.method,host:input.host,port:input.port,user:input.user}
          : {method:input.method,user:input.user});
        this.namedVault.requireBound(owner,entryId,"console",target);
        targetBefore=target;
      }
      const {credentialId:_privateReference,...consoleArgs}=input;
      void _privateReference;
      revokeConsole();
      const prepared=await secureConsole(owner,chat,operation==="console_elevate"?"elevate":"prepare",consoleArgs);
      if(targetBefore&&["console_ready","input_required"].includes(String(prepared.status))&&prepared.target!==targetBefore)
        throw new ProtectedLoginError("credential_binding_mismatch");
      if(prepared.status!=="input_required")return prepared;
      const secureInput=verifiedConsolePrompt(prepared),target=requiredText(prepared.target),label=requiredText(prepared.label);
      const saved=this.credentials.get(owner,entryId?"":chat,"console",target);
      if(typeof saved?.password==="string"&&!input.replace){await secureConsole(owner,chat,"fill",{requestId:secureInput.requestId,password:saved.password});return {status:"console_password_entered",sessionId:prepared.sessionId};}
      if(entryId)throw new ProtectedLoginError("credential_unavailable");
      // Do not hold an SSH LoginGraceTime / PAM challenge open while a human types.
      await secureConsole(owner,chat,"close");
      if(this.consoleRequests.size>=100)throw new ProtectedLoginError("session_limit");
      if(!consoleTargetInfo(target))throw new ProtectedLoginError("console_target_unavailable");
      this.consoleRequests.set(secureInput.requestId,{owner,chat,target,label,touched:Date.now()});
      return {...prepared,secureInput:{...secureInput,expiresAt:null}};
    }
    if(operation==="console_recheck"&&management){
      const r=this.consoleRequests.get(requiredText(input.requestId));
      if(!r||r.owner!==owner||r.chat!==chat||r.attempted)throw Error("Request unavailable");
      const target=consoleTargetInfo(r.target);
      if(!target)throw new ProtectedLoginError("console_target_unavailable");
      r.ticket=undefined;
      const fresh=await secureConsole(owner,chat,"prepare",{...target.connection,replaceSession:true});
      try{
        const prompt=verifiedConsolePrompt(fresh);
        if(fresh.target!==r.target)throw new ProtectedLoginError("credential_binding_mismatch");
        r.ticket=prompt.requestId;
      }catch(error){
        await secureConsole(owner,chat,"close").catch(()=>{});
        throw error;
      }
      return {status:"verified"};
    }
    if(operation==="console_fill"&&management){
      const request=this.consoleRequests.get(input.requestId ?? "");
      if(!request||request.owner!==owner||request.chat!==chat||!request.ticket||request.attempted)throw Error("Request unavailable");
      request.attempted=true; // Never retry an ambiguous password write.
      await secureConsole(owner,chat,"fill",{requestId:request.ticket,password:input.password});
      this.credentials.save(owner,chat,"console",request.target,requiredText(input.password),input.persist===true,request.label);
      request.persist=input.persist===true;
      input.password="";return {status:input.persist===true?"filled_and_saved":"filled_for_chat"};
    }
    if(operation==="console_status"&&management){
      const r=this.consoleRequests.get(requiredText(input.requestId));
      if(!r||r.owner!==owner||r.chat!==chat)throw Error("Request unavailable");
      return {filled:r.persist!==undefined,scope:r.persist?"permanent":"chat"};
    }
    if(operation==="console_close"||operation==="forget_chat")revokeConsole();
    if(["console_read","console_input","console_close"].includes(operation))return secureConsole(owner,chat,operation.slice(8),input);
    if(operation==="forget_chat"){
      this.credentials.forgetChat(owner,chat);
      await secureConsole(owner,chat,"close").catch(()=>{});
      const id=`${owner}:${chat}`,s=this.sessions.get(id);this.sessions.delete(id);await s?.browser.close();return {status:"forgotten"};
    }
    if (operation === "close") {
      const key=`${owner}:${chat}`, s=this.sessions.get(key);this.sessions.delete(key);await s?.browser.close();return {closed:true};
    }
    if (operation === "fill" && management) {
      const request=this.requests.get(input.requestId ?? "");
      if (!request || request.owner!==owner || request.chat!==chat) throw Error("Request unavailable");
      const supplied=Object.fromEntries(["password","username","email"].filter(key=>input[key]!==undefined).map(key=>[key,input[key]]));
      const values={...this.credentials.get(owner,chat,"browser",request.origin),...supplied} as Partial<Record<CredentialField,string>>;
      const session = this.sessions.get(`${owner}:${chat}`);
      if (!session) throw new ProtectedLoginError("session_unavailable");
      await this.inputs.fillValues(owner,chat,requiredText(input.requestId),values);
      session.used = Date.now();
      this.credentials.saveValues(owner,chat,"browser",request.origin,supplied,input.persist===true);
      request.persist=input.persist===true;
      input.password="";input.username="";input.email="";return {status:input.persist===true?"filled_and_saved":"filled_for_chat"};
    }
    if (operation === "status" && management) {const saved=this.requests.get(input.requestId ?? "");return {filled:this.inputs.status(owner,chat,requiredText(input.requestId))&&saved?.persist!==undefined,scope:saved?.persist?"permanent":"chat"};}
    if (operation === "prepare" || operation === "prepare_named") {
      for(const [id,r] of this.requests)if(r.owner===owner&&r.chat===chat)this.requests.delete(id);
      const entryId=operation==="prepare_named"?requiredText(input.credentialId):undefined;
      if(entryId){
        if(input.replace)throw new ProtectedLoginError("credential_unavailable");
        this.namedVault.requireBound(owner,entryId,"browser");
      }
      const session=await this.session(owner,chat,input.url,input.entryOrigin);
      const origin=this.site(session.page.url()).origin;
      if (origin!==session.origin) {
        if(browserHasSecureInput(session.page))throw Error("Website changed; open its login page again");
        const navigationOrigins=withOperatorReturnOrigins(new Set([...session.declaredOrigins,origin]),this.operatorReturnOrigins[origin]);
        session.origin=origin;
        session.navigationOrigins=navigationOrigins;
      }
      const fields:CredentialField[]=input.fields??["password"];
      let request;
      try {
        request = await this.inputs.prepare(owner,chat,session.page,input.selector,{fields,usernameSelector:input.usernameSelector,emailSelector:input.emailSelector});
      } catch (error) {
        if (!(error instanceof CredentialFieldsNotVisible)) throw error;
        return {
          status:"protected_browser_ready", code:"credential_fields_not_visible",
          missingFields:error.missingFields, ...await this.state(session),
          instruction:"The private browser has a separate website session. Inspect browser_form_state and complete any school, tenant or earlier login step here, then retry browser_request_login with selectors for visible fields. Request username/email through browser_request_login too. Never request credentials through ordinary chat or ask_user. No credentials were entered and no login dialog was created.",
        };
      }
      if(entryId)this.namedVault.requireBound(owner,entryId,"browser",origin);
      const saved=this.credentials.get(owner,entryId?"":chat,"browser",origin);
      if (saved && !input.replace&&fields.every(field=>typeof saved[field]==="string"&&saved[field])) {
        await this.inputs.fillValues(owner,chat,request.requestId,saved as Partial<Record<CredentialField,string>>);
        return {status:"filled_saved",origin};
      }
      if(entryId)throw new ProtectedLoginError("credential_unavailable");
      for(const [id,r] of this.requests)if(!this.sessions.has(r.owner+":"+r.chat))this.requests.delete(id);
      this.requests.set(request.requestId,{owner,chat,origin});
      return {status:"input_required",secureInput:{...request,expiresAt:null}};
    }
    // Only the peer-verified app can request owner output. input.source is not authority.
    const passive = operation === "owner_preview" && management;
    const ownerView = (operation === "owner_action" && management) || passive;
    if (operation !== "action" && !ownerView) throw Error("Denied");
    if (passive && input.action !== "screenshot" && input.action !== "resize") throw Error("Denied");
    const session=await this.session(owner,chat,undefined,undefined,passive),{page}=session;
    if (page.isClosed()) throw new ProtectedLoginError("session_unavailable");
    const action=input.action;
    if (action === "navigate") {
      const target=this.site(input.url);
      if (!session.navigationOrigins.has(target.origin)) throw new ProtectedLoginError("navigation_blocked");
      await page.goto(target.href,{waitUntil:"domcontentloaded"});
    } else if (action === "click") {
      // Text and selector clicks pass the same link and private-request checks.
      await clickProtectedControl(page,input,destination=>{
        const target=this.site(destination);
        if(!session.navigationOrigins.has(target.origin)||browserHasSecureInput(page)&&!protectedRequestAllowed(page,{url:()=>target.href,postData:()=>null},session.origin,session.navigationOrigins))throw new ProtectedLoginError("navigation_blocked");
      });
    } else if (action === "type") {
      if (!input.selector) throw Error("Use a DOM selector");
      const target=page.locator(input.selector);
      if (await target.evaluate((el: Element)=>el instanceof HTMLInputElement && el.type==="password")) throw Error("Use browser_request_login for passwords");
      await target.fill(String(input.text ?? ""));
    } else if (action === "press") await (input.selector?page.locator(input.selector):page.locator("body")).press(requiredText(input.key));
    else if (action === "back") await page.goBack();
    else if (action === "forward") await page.goForward();
    else if (action === "reload") await page.reload();
    else if (action === "select_option") await page.locator(requiredText(input.selector)).selectOption(input.value ?? "");
    else if (action === "wait_for") await protectedControl(page,()=>controlLocator(page,input).waitFor());
    else if (action === "scroll") await page.evaluate(y=>scrollBy(0,y),Number(input.deltaY)||600);
    else if (action === "resize") await page.setViewportSize({width:Math.max(320,Math.min(2560,Number(input.width)||1280)),height:Math.max(240,Math.min(1600,Number(input.height)||800))});
    else if (action === "download" || action === "batch" || action === "upload_file" || action === "upload_files" || action === "drop_files") throw new ProtectedLoginError("protected_action_unavailable");
    else if (!["screenshot","snapshot","extract_text","form_state","select_tab"].includes(action ?? "")) throw new ProtectedLoginError("protected_action_unavailable");
    if(action==="click"||action==="press")await page.waitForLoadState("domcontentloaded",{timeout:8000});
    const result=await this.state(session,ownerView);
    if (action==="form_state") {
      const reference = randomUUID();
      const controls = await page.locator("input,textarea,select,button,a[href]").evaluateAll((elements, {prefix,ownerView}) => elements.slice(0,300).map((el,index) => {
        el.setAttribute("data-metis-login-ref", `${prefix}-${index}`);
        return {
          index, selector:"", tag:el.tagName.toLowerCase(), type:(el as HTMLInputElement).type,
          visible:el.getBoundingClientRect().width>0 && el.getBoundingClientRect().height>0 && !["hidden","collapse"].includes(getComputedStyle(el).visibility),
          id:el.id, name:(el as HTMLInputElement).name, label:(el.textContent||"").slice(0,200),
          value:!ownerView && el instanceof HTMLInputElement && el.type==="password" ? "[REDACTED]" : (el as HTMLInputElement).value,
          options:el instanceof HTMLSelectElement ? Array.from(el.options).map(option => ({value:option.value,text:option.text,selected:option.selected,disabled:option.disabled})) : undefined,
        };
      }), {prefix:reference,ownerView});
      const form={text:await page.locator("body").innerText(),controls};
      result.form = ownerView ? form : this.scrub(page,form);
      // Only these engine-generated selectors bypass value redaction. Raw DOM
      // ids/names/options remain scrubbed, including secrets that are very short.
      result.form!.controls.forEach((control:Record<string,unknown>, index:number) => {
        control.selector = `[data-metis-login-ref="${reference}-${index}"]`;
      });
    }
    if (["snapshot","extract_text"].includes(action ?? "") || input.includeSnapshot) {
      const text=(await page.locator("body").innerText()).slice(0,120000);
      result.snapshot=ownerView ? text : this.scrub(page,text);
    }
    // Capture the actual private page with the same image behavior as the ordinary
    // browser, never a stale public tab.
    if(action==="screenshot"||input.includeScreenshot===true){
      try{
        result.screenshot=(await screenshotPage(page,{type:"jpeg",quality:Math.max(35,Math.min(90,Number(input.quality)||70))})).toString("base64");
      }catch{throw new ProtectedLoginError("screenshot_unavailable");}
    }
    return result;
  }
  async close() { for(const id of this.ordinary.keys())this.dropOrdinary(id); clearInterval(this.expiry); for(const s of this.sessions.values())await s.browser.close();this.sessions.clear();this.credentials.clear();this.proxy?.close();this.db.close(); }
}

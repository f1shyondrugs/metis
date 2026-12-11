import { terminalGuideJs } from "./terminal-guide";
import { claudeTerminalMessages, terminalReasonHeader } from "./terminal-failures";
import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { config } from "@/server/runtime/config";

export const privateHeaders = {
  "Cache-Control":"private, no-store", "Referrer-Policy":"no-referrer",
  "X-Content-Type-Options":"nosniff", "Cross-Origin-Resource-Policy":"same-origin",
  "Permissions-Policy":"camera=(), microphone=(), clipboard-read=(), clipboard-write=(), geolocation=()",
};

// Fixed, non-secret failure texts for the controller. `<` is escaped so the table can never close the script element.
const failureTableJs = JSON.stringify(claudeTerminalMessages).replace(/</g, "\\u003c");

// Only the outer controller has a session cookie. The opaque frame gets raw PTY
// bytes over a single MessagePort, never cookies, tokens, fetch privileges or navigation.
const controllerJs = String.raw`
(() => {
  ${terminalGuideJs}
  const byId=id=>document.getElementById(id);
  const url=byId("signin-url"), code=byId("signin-code"), send=byId("send-code"), copy=byId("copy-link");
  let sending=false;
  let ticket = location.hash.slice(1), session = "", finished = false, pending = 0;
  history.replaceState(null, "", location.pathname);
  const status = document.getElementById("status"), finish = document.getElementById("finish");
  if (!globalThis.isSecureContext || !/^[a-f0-9]{64}$/.test(ticket)) { status.textContent = "This link is missing or expired. Open a new sign-in from Metis."; return; }
  const M = ${failureTableJs};
  const failure = (status, reason) => (M[status + ":" + reason] || M[status] || (status >= 500 ? M.gateway : M.other)).replace("{status}", String(status));
  const abort = new AbortController();
  const post = (body, keepalive=false) => fetch(location.pathname, {method:"POST", credentials:"same-origin", cache:"no-store",
    headers:{"Content-Type":"application/json"}, body:JSON.stringify(body), ...(keepalive ? {keepalive:true} : {signal:abort.signal})});
  const ch = new MessageChannel();
  const stop = (message) => {
    if (finished) return; finished = true; finish.disabled = true;
    url.value=""; code.value=""; send.disabled=code.disabled=copy.disabled=true;
    byId("guide-message").textContent=""; frame.remove();
    const k=session; session=""; ticket="";
    if(k) void post({action:"close",key:k},true).catch(()=>{});
    abort.abort(); status.textContent = message;
    ch.port1.postMessage({type:"end"}); ch.port1.close();
  };
  finish.disabled=false;
  finish.onclick = () => { stop("Session closed. Return to Metis and check sign-in."); };
  window.addEventListener("pagehide", () => stop("Session closed."), {once:true});
  // Preserve order on rapid typing without retaining an unbounded input queue.
  let writes = Promise.resolve();
  const enqueue = input => {
    if(finished || !session) return;
    if(input.length > 2048 || pending >= 32) return stop("Input was interrupted. Open a new sign-in.");
    pending++;
    return writes = writes.then(async () => { if (!session || finished) return;
       const sent=await post({action:"input",key:session,input});
       if (!sent.ok) throw Error();
    }).catch(()=>stop("Session ended. Return to Metis and check sign-in.")).finally(()=>pending--);
  };
  ch.port1.onmessage=({data})=>{
    if(finished || !session || !data) return;
    if(data.type==="guide"){url.value=oauthLink(data.url)?data.url:""; copy.disabled=!url.value;}
    else if(typeof data.input==="string") enqueue(data.input);
  };
  copy.onclick=async e=>{
    if(!e.isTrusted || !url.value || finished) return;
    url.focus(); url.select();
    const selected=url.value;
    let ok=false; try {await navigator.clipboard.writeText(selected);ok=true;} catch { /* use the browser’s native Copy command on the selection */ }
    if(finished || url.value!==selected)return;
    byId("guide-message").textContent=ok?"Link copied.":"Link selected. Use your device’s Copy command.";
  };
  const validCode=()=>/^[\x21-\x7e]{1,2047}$/.test(code.value);
  const refresh=()=>{send.disabled=!session || finished || sending || !validCode();};
  code.oninput=refresh;
  code.onbeforeinput=e=>{
    if(e.data && !/^[\x21-\x7e]{1,2047}$/.test(e.data)){
      e.preventDefault(); byId("guide-message").textContent="Paste one code without spaces or line breaks.";
    }
  };
  byId("code-form").onsubmit=async e=>{
    e.preventDefault();
    if(!e.isTrusted || send.disabled || sending || !validCode() || finished) return;
    sending=true; const value=code.value; code.value=""; refresh(); code.disabled=true;
    await enqueue(value+"\r");
    if(!finished){sending=false;code.disabled=false;refresh();byId("guide-message").textContent="Code sent. Check the terminal for the result.";}
  };
  const frame=document.createElement("iframe"); frame.title="Official Claude Code terminal";
  frame.setAttribute("sandbox","allow-scripts"); frame.referrerPolicy="no-referrer";
  frame.addEventListener("load",async()=>{
    if(finished) return;
    frame.contentWindow.postMessage({type:"claude-terminal"}, "*", [ch.port2]);
    try {
      const first=ticket;ticket="";
      let res;
      try { res=await post({action:"open",key:first}); } catch { stop(M.network); return; }
      session=res.headers.get("X-Metis-Terminal-Session") || "";
      if(finished){if(/^[a-f0-9]{64}$/.test(session)) void post({action:"close",key:session},true).catch(()=>{}); session=""; return;}
      if(!res.ok){ stop(failure(res.status, res.headers.get("${terminalReasonHeader}") || "")); return; }
      if(!/^[a-f0-9]{64}$/.test(session) || !res.body) throw Error();
      status.textContent="Copy the link into your browser to sign in. Paste the code you receive below. If the CLI asks you to choose an option, open the terminal.";
      code.disabled=false; finish.disabled=false; ch.port1.postMessage({type:"start"});
      const reader=res.body.getReader();
      let received=0;
      for (;;) { const {value,done}=await reader.read(); if(done) break;
        received+=value.length; ch.port1.postMessage({type:"data",bytes:value}, [value.buffer]); }
      stop(received ? "Session ended. Return to Metis and select Check sign-in." : M.empty);
    } catch {stop("This session could not be opened or has ended. Return to Metis to retry.");}
  },{once:true});
  frame.src=location.pathname+"?display=1";
  document.getElementById("display").append(frame);
})();`;
const displayJs=String.raw`
(() => {
  ${terminalGuideJs}
  const receive = (event) => {
    if(event.source!==parent || event.data?.type!=="claude-terminal" || event.ports.length!==1) return;
    window.removeEventListener("message",receive);
    const port=event.ports[0], el=document.getElementById("terminal");
    const term=new Terminal({cols:80,rows:24,scrollback:120,allowProposedApi:false,
      fontSize:14, theme:{background:"#161616",foreground:"#eeeeee"}});
    term.parser.registerOscHandler(52,()=>true); term.parser.registerOscHandler(8,()=>true);
    term.open(el); term.options.disableStdin=true;
    // xterm also emits onData for terminal protocol responses. Forward only
    // synchronous input produced by a real keyboard, composition or paste event.
    let active=false, last="";
    const gestures=new Set(["keydown","keypress","input","compositionend","paste"]);
    let userEvent=null;
    for(const name of gestures) el.addEventListener(name,e=>{
      if(e.isTrusted){userEvent=e;setTimeout(()=>{if(userEvent===e)userEvent=null;},0);}
    },true);
    term.onData(input=>{
      if(active && userEvent && userEvent.eventPhase!==Event.NONE && input.length<=2048) port.postMessage({input});
    });
    port.onmessage=({data})=>{
      if(data?.type==="start"){active=true;term.options.disableStdin=false;}
      if(data?.type==="data" && data.bytes instanceof Uint8Array)term.write(data.bytes,()=>{if(!active)return;const url=renderedLink(term.buffer.active);
        if(url!==last){last=url;port.postMessage({type:"guide",url});}});
      if(data?.type==="end"){active=false;last="";term.dispose();port.close();}
    };
  };
  window.addEventListener("message",receive);
})();`;
let assets: Promise<[string,string]> | undefined;
async function terminalAssets() {
  if (!assets) {
    // These are static assets of the installed, lockfile-pinned package. A
    // computed createRequire is rewritten by Webpack in the production route.
    const pkg=path.join(config.root,"node_modules","@xterm","xterm");
    assets=Promise.all([readFile(path.join(pkg,"lib","xterm.js"),"utf8"),readFile(path.join(pkg,"css","xterm.css"),"utf8")])
      .catch(error=>{assets=undefined;throw error;});
  }
  return assets;
}
export async function claudeTerminalPage(display: boolean) {
  const nonce=randomBytes(18).toString("base64");
  const csp = ["default-src 'none'", "script-src 'nonce-"+nonce+"'", "style-src 'unsafe-inline'", "base-uri 'none'", "form-action 'none'",
    ...(display ? ["sandbox allow-scripts","frame-ancestors 'self'","connect-src 'none'"] : ["frame-ancestors 'none'","frame-src 'self'","connect-src 'self'"])].join("; ");
  const headers={...privateHeaders,"Content-Type":"text/html; charset=utf-8","Content-Security-Policy":csp,
    "Cross-Origin-Opener-Policy":"same-origin",
    "Permissions-Policy":display ? privateHeaders["Permissions-Policy"] : "camera=(), microphone=(), clipboard-read=(), clipboard-write=(self), geolocation=()"};
  const head='<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Private Claude Code sign-in</title>';
  if (display) {
    const [js,css]=await terminalAssets();
    return new Response(head+'<style>html,body{margin:0;background:#161616;color:#eee}#terminal{padding:10px;width:max-content;min-width:calc(80ch + 20px);font:14px monospace}html{overflow-x:auto}'+css+'</style><body><div id="terminal"></div><script nonce="'+nonce+'">'+js.replace(/<\/script/gi,"<\\/script")+'\n</script><script nonce="'+nonce+'">'+displayJs+'</script></body></html>',{headers});
  }
  return new Response(head+`<style>:root{color-scheme:light dark;font:16px/1.5 system-ui,sans-serif;--muted:light-dark(#50565f,#b2b7c1);--line:light-dark(#cdd0d5,#494d55);--surface:light-dark(#fff,#18191c);--ink:light-dark(#202227,#f4f4f5)}*{box-sizing:border-box}body{margin:0;color:var(--ink);background:var(--surface)}main{max-width:45rem;margin:auto;padding:clamp(1.25rem,5vw,3rem)}header{border-bottom:1px solid var(--line);padding-bottom:1.2rem;margin-bottom:1.5rem}.eyebrow{font-size:.8rem;color:var(--muted);font-weight:600;letter-spacing:.04em;margin:0}h1{font-size:clamp(1.5rem,4vw,2rem);line-height:1.18;letter-spacing:-.03em;margin:.4rem 0 .65rem}p{margin:.4rem 0;color:var(--muted)}label,summary{font-weight:600}label{display:block;margin-bottom:.4rem}.row{display:flex;gap:.55rem;align-items:stretch}input,button{font:inherit;border:1px solid var(--line);border-radius:.5rem;min-height:44px;padding:.55rem .8rem}input{flex:1;min-width:0;background:var(--surface);color:var(--ink)}input[readonly]{text-overflow:ellipsis}button{cursor:pointer;background:var(--surface);color:var(--ink);font-weight:560}button.primary{color:var(--surface);background:var(--ink);border-color:var(--ink)}button:disabled{opacity:.5;cursor:default}form{margin:1.35rem 0}details{margin:1.2rem 0 .7rem;border-top:1px solid var(--line)}summary{padding:.8rem 0;cursor:pointer}.terminal-help{font-size:.9rem;margin:0 0 .55rem}iframe{display:block;width:100%;height:min(25rem,54vh);min-height:12rem;border:0;border-radius:.5rem;background:#161616}#finish{margin-top:.25rem;color:var(--muted)}#guide-message:empty{display:none}:focus-visible{outline:2px solid Highlight;outline-offset:3px}@media(max-width:32rem){.row{flex-direction:column}.row button{align-self:flex-start}}</style><body><main><header><p class="eyebrow">METIS · PROVIDER CONNECTION</p><h1>Claude Code sign-in</h1><p id="status" role="status">Opening your private terminal…</p></header>
  <label for="signin-url">1. Sign-in link from the CLI</label><div class="row"><input id="signin-url" readonly spellcheck="false" placeholder="Waiting for the CLI to print a link"><button class="primary" id="copy-link" disabled>Copy sign-in link</button></div>
  <form id="code-form" autocomplete="off"><label for="signin-code">2. Enter the code from your browser</label><div class="row"><input id="signin-code" type="password" maxlength="2047" autocomplete="off" autocapitalize="off" spellcheck="false" disabled><button class="primary" id="send-code" disabled>Send code to CLI</button></div></form>
  <p id="guide-message" role="status"></p><details><summary>Full CLI terminal</summary><p class="terminal-help">Tap or click the terminal to type. On a narrow screen, scroll it sideways to see the full line.</p><div id="display"></div></details><button id="finish" disabled>Close session</button></main><script nonce="`+nonce+'">'+controllerJs+'</script></body></html>',{headers});
}

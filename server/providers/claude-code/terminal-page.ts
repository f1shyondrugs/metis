import { randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { config } from "@/server/runtime/config";

export const privateHeaders = {
  "Cache-Control":"private, no-store", "Referrer-Policy":"no-referrer",
  "X-Content-Type-Options":"nosniff", "Cross-Origin-Resource-Policy":"same-origin",
  "Permissions-Policy":"camera=(), microphone=(), clipboard-read=(), clipboard-write=(), geolocation=()",
};

// Only the outer controller has a session cookie. The opaque frame gets raw PTY
// bytes over a single MessagePort, never cookies, tokens, fetch privileges or navigation.
const controllerJs = String.raw`
(() => {
  let ticket = location.hash.slice(1), session = "", finished = false, pending = 0;
  history.replaceState(null, "", location.pathname);
  const status = document.getElementById("status"), finish = document.getElementById("finish");
  if (!globalThis.isSecureContext || !/^[a-f0-9]{64}$/.test(ticket)) { status.textContent = "This link is missing or expired. Open a new sign-in from Metis."; return; }
  const abort = new AbortController();
  const post = (body, keepalive=false) => fetch(location.pathname, {method:"POST", credentials:"same-origin", cache:"no-store",
    headers:{"Content-Type":"application/json"}, body:JSON.stringify(body), ...(keepalive ? {keepalive:true} : {signal:abort.signal})});
  const ch = new MessageChannel();
  const stop = (message) => {
    if (finished) return; finished = true; finish.disabled = true;
    const k=session; session=""; ticket="";
    if(k) void post({action:"close",key:k},true).catch(()=>{});
    abort.abort(); status.textContent = message;
    ch.port1.postMessage({type:"end"}); ch.port1.close();
  };
  finish.onclick = () => { stop("Session closed. Return to Metis and check sign-in."); };
  window.addEventListener("pagehide", () => stop("Session closed."), {once:true});
  // Preserve order on rapid typing without retaining an unbounded input queue.
  let writes = Promise.resolve();
  ch.port1.onmessage = ({data}) => {
    if(finished || !session || !data || typeof data.input !== "string") return;
    if(data.input.length > 2048 || pending >= 32) return stop("Input was interrupted. Open a new sign-in.");
    pending++;
    writes = writes.then(async () => { if (!session || finished) return;
       const sent=await post({action:"input",key:session,input:data.input});
       if (!sent.ok) throw Error();
    }).catch(()=>stop("Session ended. Return to Metis and check sign-in.")).finally(()=>pending--);
  };
  const frame=document.createElement("iframe"); frame.title="Official Claude Code terminal";
  frame.setAttribute("sandbox","allow-scripts"); frame.referrerPolicy="no-referrer";
  frame.addEventListener("load",async()=>{
    frame.contentWindow.postMessage({type:"claude-terminal"}, "*", [ch.port2]);
    try {
      const first=ticket;ticket="";
      const res=await post({action:"open",key:first});
      session=res.headers.get("X-Metis-Terminal-Session") || "";
      if(!res.ok || !/^[a-f0-9]{64}$/.test(session) || !res.body) throw Error();
      status.textContent="Open the link printed by Claude in your browser. If Claude gives you a code, paste it only at the terminal prompt below.";
      finish.disabled=false; ch.port1.postMessage({type:"start"});
      const reader=res.body.getReader();
      for (;;) { const {value,done}=await reader.read(); if(done) break;
        ch.port1.postMessage({type:"data",bytes:value}, [value.buffer]); }
      stop("Session ended. Return to Metis and select Check sign-in.");
    } catch {stop("This session could not be opened or has ended. Return to Metis to retry.");}
  },{once:true});
  frame.src=location.pathname+"?display=1";
  document.getElementById("display").append(frame);
})();`;
const displayJs=String.raw`
(() => {
  const receive = (event) => {
    if(event.source!==parent || event.data?.type!=="claude-terminal" || event.ports.length!==1) return;
    window.removeEventListener("message",receive);
    const port=event.ports[0], el=document.getElementById("terminal");
    const term=new Terminal({cols:80,rows:24,scrollback:120,allowProposedApi:false,
      fontSize:14, theme:{background:"#161616",foreground:"#eeeeee"}});
    term.parser.registerOscHandler(52,()=>true); term.parser.registerOscHandler(8,()=>true);
    term.open(el); term.options.disableStdin=true;
    term.onData(input=>{if(input.length<=2048) port.postMessage({input});});
    port.onmessage=({data})=>{
      if(data?.type==="start"){term.options.disableStdin=false;term.focus();}
      if(data?.type==="data" && data.bytes instanceof Uint8Array)term.write(data.bytes);
      if(data?.type==="end"){term.options.disableStdin=true;port.close();}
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
    "Cross-Origin-Opener-Policy":"same-origin"};
  const head='<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Private Claude Code sign-in</title>';
  if (display) {
    const [js,css]=await terminalAssets();
    return new Response(head+'<style>html,body{margin:0;background:#161616;color:#eee}#terminal{padding:10px}'+css+'</style><body><div id="terminal"></div><script nonce="'+nonce+'">'+js.replace(/<\/script/gi,"<\\/script")+'\n</script><script nonce="'+nonce+'">'+displayJs+'</script></body></html>',{headers});
  }
  return new Response(head+'<style>:root{color-scheme:light dark;font:16px/1.5 system-ui}body{max-width:58rem;margin:auto;padding:clamp(1rem,4vw,2.5rem)}h1{font-size:1.55rem}iframe{display:block;width:100%;height:28rem;border:0;border-radius:6px;background:#161616}button{margin:1rem 0;padding:.5rem .9rem}</style><body><h1>Private Claude Code sign-in</h1><p id="status" role="status">Opening your private terminal…</p><div id="display"></div><button id="finish" disabled>Close session</button><script nonce="'+nonce+'">'+controllerJs+'</script></body></html>',{headers});
}

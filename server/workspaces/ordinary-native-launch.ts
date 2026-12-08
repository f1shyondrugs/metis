import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { closeSync } from "node:fs";
import { openSafeRead, copySafeFileAsync } from "./safe-file-read";
import { chromium, type BrowserContext } from "playwright";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import net from "node:net";
import dns from "node:dns/promises";
import { isPrivateAddress } from "../auth/url-security";

const wrapper = "/opt/metis-ordinary-browser/launch.py";
export function ordinaryNativeEnabled() {
  const mode = process.env.METIS_ORDINARY_BROWSER_MODE;
  if (!mode || mode === "legacy") return false;
  if (mode === "native-private") return true;
  throw Error("Unknown ordinary browser launch mode.");
}

export async function resolveOrdinaryEgress(authority: string, lookup = (host:string) => dns.lookup(host,{family:4,all:true}),
  localAddresses = () => Object.values(os.networkInterfaces()).flat().map(i => i?.address)) {
  const match = /^([a-z0-9.-]{1,253}):443$/i.exec(authority);
  if (!match) throw Error("Denied egress authority");
  const addresses = await lookup(match[1]);
  const local = new Set(localAddresses());
  if (!addresses.length || addresses.some(a => !net.isIPv4(a.address) || isPrivateAddress(a.address) || local.has(a.address)))
    throw Error("Denied egress address");
  return addresses[0].address;
}

type Identity = {uid?:number; gid?:number; workspaceRoot:string} | undefined;
async function workspaceTransfer(id:Identity, direction:"read"|"write", file:string, fd:number) {
  const relative = id && path.relative(id.workspaceRoot,file);
  if (!id?.uid || !id.gid || !Number.isSafeInteger(id.uid) || !Number.isSafeInteger(id.gid)
    || !relative || relative.startsWith("..") || path.isAbsolute(relative)) {
    throw Error("Workspace file transfer requires a mapped non-root workspace. Use a selected browser upload instead.");
  }
  await new Promise<void>((resolve,reject) => {
    const child = spawn("/usr/bin/setpriv", ["--reuid",String(id.uid),"--regid",String(id.gid),
      "--clear-groups","--no-new-privs","--inh-caps=-all","--ambient-caps=-all",
      "/usr/bin/python3","-I",wrapper,"transfer",direction,file], {
      cwd:"/",env:{NODE_ENV:"production"},stdio:direction === "read" ? ["ignore",fd,"ignore"] : [fd,"ignore","ignore"]
    });
    child.once("error",reject);
    child.once("exit",code => code === 0 ? resolve() : reject(Error("Mapped workspace file transfer failed.")));
  });
}

// Never mount an owner profile or workspace. Host data crosses only through
// the per-launch egress socket and the private selected-file exchanges.
export async function confirmOrdinarySandbox(context: BrowserContext) {
  // A fresh profile has seen no external site. Probe the running full browser;
  // the lifecycle owner closes/reaps the whole context on any failure.
  const probe = await context.newPage();
  await probe.goto("chrome://sandbox", {timeout:8_000});
  const rows = await probe.locator("tr").allTextContents();
  const status = new Set(rows.map(row => row.replace(/\s+/g,"").toLowerCase()));
  const namespace = status.has("namespacesandboxyes")
    || (status.has("layer1sandboxnamespace") && status.has("pidnamespacesyes"));
  if (!namespace || !status.has("seccomp-bpfsandboxyes")) throw Error("Chromium renderer sandbox not confirmed.");
  await probe.close();
}

export async function nativeOrdinaryLaunch(token: string, viewport: {width:number;height:number}, uploadRoot: string) {
  if (process.platform !== "linux" || process.getuid?.() !== 0) throw Error("Native ordinary browser requires the Linux root launcher.");
  for (const component of ["/", "/opt", path.dirname(wrapper), wrapper]) {
    const st = await fs.lstat(component);
    if (st.uid !== 0 || st.mode & 0o022 || (component === wrapper ? !st.isFile() : !st.isDirectory()))
      throw Error("Unsafe ordinary browser launcher installation.");
  }
  const dir = await fs.mkdtemp(path.join("/tmp", "metis-ordinary-"));
  const socket = path.join(dir, "egress");
  const peers = new Set<net.Socket>();
  let closed = false;
  const proxy = http.createServer((_req,res) => { res.writeHead(403); res.end(); });
  proxy.maxConnections = 128;
  proxy.on("connection", s => { peers.add(s); s.on("error", () => s.destroy()); s.on("close", () => peers.delete(s)); });
  proxy.on("connect", (req, downstream, head) => {
    void (async () => {
      const ip = await resolveOrdinaryEgress(req.url || "");
      if (closed || downstream.destroyed) throw Error();
      const up = net.connect(443, ip);
      peers.add(up); up.once("close", () => { peers.delete(up); downstream.destroy(); });
      up.on("error", () => up.destroy()); downstream.on("close", () => up.destroy());
      up.setTimeout(60_000, () => up.destroy());
      up.once("connect", () => {
        downstream.write("HTTP/1.1 200 Connection Established\r\n\r\n");
        if (head.length) up.write(head);
        downstream.pipe(up); up.pipe(downstream);
      });
    })().catch(() => downstream.destroy());
  });
  const dispose = async () => {
    closed = true;
    for (const peer of peers) peer.destroy();
    if (proxy.listening) await new Promise<void>(resolve => proxy.close(() => resolve()));
    await fs.rm(dir, {recursive:true, force:true});
  };
  try {
    await new Promise<void>((resolve,reject) => { proxy.once("error",reject); proxy.listen(socket,resolve); });
    await fs.chmod(socket, 0o600);
    const downloads = path.join(dir,"out"), inputs = path.join(dir,"in"), mirror = path.join(dir,"mirror");
    for (const leaf of [downloads,inputs,mirror]) { await fs.mkdir(leaf); await fs.chmod(leaf,0o755); }
    const transfers = {
      openDownload(source:string) {
        if (path.dirname(source) !== downloads || source !== path.resolve(source)) throw Error("Download outside private exchange.");
        return openSafeRead(source);
      },
      async stage(source:string, selectedUpload = false, identity?: Identity) {
        const rel = selectedUpload ? path.relative(uploadRoot,source) : path.join(randomUUID(),path.basename(source));
        if (rel.startsWith("..") || path.isAbsolute(rel) || !rel) throw Error("Invalid browser upload path.");
        const dest = path.join(selectedUpload ? mirror : inputs,rel);
        let parent = selectedUpload ? mirror : inputs;
        for (const component of path.dirname(rel).split(path.sep)) {
          parent = path.join(parent,component);
          await fs.mkdir(parent,{recursive:true});
          await fs.chmod(parent,0o755); // newly staged private exchange, not the source
        }
        if (!selectedUpload) {
          const handle = await fs.open(dest,"wx",0o600);
          try { await workspaceTransfer(identity,"read",source,handle.fd); await handle.chmod(0o444); }
          finally { await handle.close(); }
          return dest;
        }
        try { await copySafeFileAsync(source,dest,{mode:0o444}); }
        catch (error) { if (!selectedUpload || (error as NodeJS.ErrnoException).code !== "EEXIST") throw error; }
        return selectedUpload ? source : dest;
      },
      async save(source:string, destination:string, identity?:Identity, managedDestination = false) {
        if (path.dirname(source) !== downloads) throw Error("Download outside private exchange.");
        if (managedDestination) await copySafeFileAsync(source,path.resolve(destination));
        else {
          const fd = openSafeRead(source);
          try { await workspaceTransfer(identity,"write",path.resolve(destination),fd); } finally { closeSync(fd); }
        }
      }
    };
    const context = await chromium.launchPersistentContext("", {
      executablePath: wrapper, chromiumSandbox:true, headless:true, viewport,
      serviceWorkers:"block", downloadsPath:downloads, acceptDownloads:true, timeout:30_000,
      env:{PATH:"/usr/bin:/bin", METIS_ORDINARY_SOCKET:socket, METIS_UPLOAD_MIRROR:path.resolve(uploadRoot)},
      args:[token,"--proxy-server=http://127.0.0.1:8123","--proxy-bypass-list=<-loopback>"]
    });
    return {context,dispose,transfers};
  } catch (error) { await dispose(); throw error; }
}

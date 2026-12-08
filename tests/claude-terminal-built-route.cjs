// Post-build check: the source-mode handler alone cannot catch Webpack asset resolution errors.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
async function main() {
  const root = process.cwd();
  const data = fs.mkdtempSync(path.join(os.tmpdir(),"metis-built-terminal-"));
  try {
    Object.assign(process.env,{AI_CHAT_ROOT:root,AI_CHAT_INSTALL_DIR:root,AGENT_CWD:data,CHAT_DATA_DIR:data,CHAT_DB_PATH:path.join(data,"chat.sqlite")});
    const mod = require(path.resolve(root,process.env.NEXT_DIST_DIR || ".next","server/app/api/providers/[id]/claude-terminal/route.js"));
    const get = mod.routeModule.userland.GET;
    const url = "http://127.0.0.1/api/providers/synthetic/claude-terminal";
    const ctx = {params:Promise.resolve({id:"synthetic"})};
    assert.equal((await get(new Request(url),ctx)).status,401);
    const display = await get(new Request(url+"?display=1"),ctx);
    assert.equal(display.status,200,"compiled terminal failed to serve its local assets");
    const csp=display.headers.get("content-security-policy");
    assert.match(csp,/sandbox allow-scripts/);
    assert.doesNotMatch(csp,/allow-same-origin/);
    assert.match(csp,/connect-src 'none'/);
    const html=await display.text(),pkg=path.join(root,"node_modules","@xterm","xterm");
    assert(html.includes(fs.readFileSync(path.join(pkg,"css","xterm.css"),"utf8")));
    assert(html.includes(fs.readFileSync(path.join(pkg,"lib","xterm.js"),"utf8").replace(/<\/script/gi,"<\\/script")));
    console.log("COMPILED_CLAUDE_DISPLAY_OK");
  } finally { fs.rmSync(data,{recursive:true,force:true}); }
}
main().catch(e=>{ console.error(e);process.exitCode=1; });

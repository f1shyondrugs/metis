import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import {provisionClaude} from "../scripts/claude-native-update.mjs";
const linux=process.platform==="linux";
const installer=new URL("../install/linux.sh",import.meta.url);
test("provision, update and remove lifecycle with synthetic users and units",{skip:!linux},()=>{
  const r=spawnSync("/usr/bin/python3",["-IB",new URL("./claude-native-install.py",import.meta.url).pathname,"-v"],{encoding:"utf8"});
  assert.equal(r.status,0,r.stderr);
});
test("trusted-release extraction authenticates the private snapshot before executing only the named payload",{skip:!linux},t=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),"metis-claude-archive-"));
  t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
  // Isolate only the scratch location and action dispatch; never call a system unit or real provisioner.
  const source=fs.readFileSync(installer,"utf8");
  const action=source.slice(source.indexOf("stage_claude_release() ("),source.indexOf('if [[ $# == 6'))
    .replace("/run/metis-claude-install.",tmp+"/private.")+'\nstage_claude_release "$@"';
  const base=path.join(tmp,"payload");
  const proof=path.join(tmp,"proof");
  for(const [file,body] of [
    ["scripts/claude-native-install.py",'import pathlib,sys\np=pathlib.Path(__file__)\nassert p.parent.parent.stat().st_mode & 0o077 == 0\nassert p.parent.parent.joinpath("services/claude-native/runtime.py").read_text()=="fixture"\npathlib.Path('+JSON.stringify(proof)+').write_text(repr(sys.argv[1:]))'],
    ["scripts/claude-native-registry.txt","fixture"],["services/claude-native/bridge.py","fixture"],["services/claude-native/runtime.py","fixture"]]){
    const target=path.join(base,file);
    fs.mkdirSync(path.dirname(target),{recursive:true});fs.writeFileSync(target,body);
  }
  const tar=spawnSync("tar",["czf","-","payload"],{cwd:tmp});assert.equal(tar.status,0);
  const hash=createHash("sha256").update(tar.stdout).digest("hex");
  const run=pin=>spawnSync("/bin/bash",["-ceu",action,"--",pin,"fixture","/example","123","9876"],{input:tar.stdout});
  assert.notEqual(run("0".repeat(64)).status,0);assert.ok(!fs.existsSync(proof));
  const ok=run(hash);assert.equal(ok.status,0,ok.stderr.toString());assert.match(fs.readFileSync(proof,"utf8"),/--peer-uid', '123'/);
  assert.equal(fs.readdirSync(tmp).filter(n=>n.startsWith("private.")).length,0);
});
test("old release and explicit managed config skip provisioning; writable release cannot supply a privileged hook",{skip:!linux},async t=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),"metis-claude-update-"));t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
  const params={root:tmp,service:"fixture",stage:tmp,installed:tmp};
  await provisionClaude(params);
  fs.mkdirSync(path.join(tmp,"scripts"));fs.mkdirSync(path.join(tmp,"public/install"),{recursive:true});
  for(const f of ["scripts/claude-native-install.py","scripts/package-update-runner.mjs","scripts/claude-native-update.mjs","public/install/linux.sh"])
    fs.writeFileSync(path.join(tmp,f),"must not run");
  fs.writeFileSync(path.join(tmp,".env"),'METIS_CLAUDE_CODE_CLI="/external/claude"');
  await provisionClaude(params);fs.unlinkSync(path.join(tmp,".env"));
  // Root-run CI may use a private, trusted TMPDIR. Simulate a writable tree explicitly.
  fs.chmodSync(path.join(tmp,"scripts"),0o777);
  await assert.rejects(provisionClaude(params),/operator provisioning/);
});

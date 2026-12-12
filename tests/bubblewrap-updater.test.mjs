import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

// Exercise the installed runner CLI; replace network, activation and service
// adapters. Only synthetic shell scripts can be run by the dependency action.
for (const [platform,scenario,expected] of [
  ["linux","success",["runtime","--ensure-bubblewrap","activation"]],
  ["linux","action-failure",["runtime","--ensure-bubblewrap"]],
  ["linux","redirected-action",["runtime"]],
  ["linux","bad-runtime",["runtime"]],
  ["linux","no-requirements",["runtime","activation"]],
  ["linux","unknown-requirement",["runtime"]],
  ["linux","declared-requirement",["runtime","--ensure-bubblewrap","activation"]],
  ["linux","systemd-missing",["systemd"]],
  ["darwin","success",["runtime","activation"]],
  ["win32","success",["runtime","activation"]],
]) test(platform+" updater: "+scenario,{skip:process.platform!=="linux"},t=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),"metis-bwrap-runner-"));
  t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
  const installed=path.join(tmp,"installed release"), stage=path.join(tmp,"stage");
  const trace=path.join(tmp,"trace");
  function put(root,name,code) {
    const file=path.join(root,name);
    fs.mkdirSync(path.dirname(file),{recursive:true});
    fs.writeFileSync(file,code,{mode:0o700});
    return file;
  }
  const runner=put(installed,"scripts/package-update-runner.mjs",
    fs.readFileSync(new URL("../scripts/package-update-runner.mjs",import.meta.url)));
  put(installed,"scripts/native-update-requirements.mjs",
    fs.readFileSync(new URL("../scripts/native-update-requirements.mjs",import.meta.url)));
  if (scenario.endsWith("requirements") || scenario.endsWith("requirement")) {
    put(stage,"server-requirements.json",JSON.stringify({schemaVersion:1,linux:
      scenario==="declared-requirement"?["bubblewrap"]:scenario==="unknown-requirement"?["arbitrary-command"]:[]}));
  }
  const action="public/install/linux.sh";
  // HOME and TMPDIR may contain spaces. Pass the trace path as a shell literal.
  const quoted="'"+trace.replaceAll("'","'\\''")+"'";
  const decoy=put(stage,action,"echo staged >> "+quoted);
  put(tmp,action,"echo bootstrap >> "+quoted);
  if(scenario==="redirected-action"){
    fs.mkdirSync(path.join(installed,"public/install"),{recursive:true});
    fs.symlinkSync(decoy,path.join(installed,action));
  }
  else put(installed,action,'[[ $# == 1 && -z ${BASH_ENV:-} ]] || exit 3\necho "$1" >> '+quoted+"\nexit "+(scenario==="action-failure"?1:0));
  put(stage,".runtime/"+(platform==="win32"?"node.exe":"node"),
    "#!/bin/sh\necho runtime >> "+quoted+"\necho "+(scenario==="bad-runtime"?21:22));
  put(installed,"scripts/package-windows-service.mjs","export function windowsHostOperation(){throw Error('unexpected service action')}");
  put(installed,"public/install/release-retention.mjs","export function pruneManagedReleases(){return {removed:[]}}");
  put(installed,"scripts/package-update-core.mjs",`
    import fs from "node:fs";
    export const packageAssetName=()=>"test.tgz",acquireUpdateLock=()=>()=>{},downloadVerified=async()=>{};
    export const assertFreeSpaceForPackage=async()=>{},assertSystemdAvailable=()=>{${scenario==="systemd-missing"?`fs.appendFileSync(${JSON.stringify(trace)},"systemd\\n");throw Object.assign(Error("SYSTEMD_MISSING: systemd is not running"),{code:"SYSTEMD_MISSING"});`:""}},hostPreflightWarnings=()=>[],fetchUpdateResource=async(label,url,init,{read}={})=>{const response=await globalThis.fetch(url,init);return read?read(response):response;},explainClaudeProvisionFailure=(e)=>e;
    export const waitForPackageHealth=snapshot,snapshotDatabase=snapshot;
    export const shortCause=(e)=>String(e?.message||e);
    function snapshot(){throw Error("unexpected service operation")}
    export const atomicJson=(p,data)=>fs.writeFileSync(p,JSON.stringify(data));
    export async function activatePackage({manager}){
      await manager.preflight(${JSON.stringify(stage)});
      fs.appendFileSync(${JSON.stringify(trace)},"activation\\n");
      return {};
    }
  `);
  const preload=put(tmp,"fixture.mjs",`
    Object.defineProperty(process,"platform",{value:${JSON.stringify(platform)}});
    globalThis.fetch=async()=>${scenario==="systemd-missing"?`(await import("node:fs")).appendFileSync(${JSON.stringify(trace)},"fetch\\n")||`:""}({ok:true,json:async()=>({tag_name:"v1.2.3",
      html_url:"https://github.com/test/project/releases/tag/v1.2.3",
      assets:[{name:"test.tgz",digest:"sha256:"+"0".repeat(64),
        browser_download_url:"https://github.com/test/project/releases/download/v1.2.3/test.tgz"}]})});
  `);
  const result=spawnSync(process.execPath,["--import",preload,runner,"--install-dir",tmp,"--data-dir",tmp,
    "--tag","v1.2.3","--service-name","fixture","--repo","test/project"],{
    cwd:stage,env:{HOME:tmp,PATH:"",BASH_ENV:path.join(tmp,"must-not-inherit")},encoding:"utf8",timeout:10000});
  assert.equal(result.status,["success","no-requirements","declared-requirement"].includes(scenario)?0:1,result.stderr);
  assert.deepEqual(fs.readFileSync(trace,"utf8").trim().split("\n"),expected);
  if(scenario==="systemd-missing"){
    // Aborts before the release lookup and the download; the cause is recorded.
    assert.match(result.stderr,/SYSTEMD_MISSING/);
    const diagnostic=JSON.parse(fs.readFileSync(path.join(tmp,"metis-package-diagnostics.json")));
    assert.equal(diagnostic.events.at(-1).code,"SYSTEMD_MISSING");
  }
  if(["action-failure","redirected-action"].includes(scenario)){
    assert.match(result.stderr,/administrator install bubblewrap/);
    const diagnostic=JSON.parse(fs.readFileSync(path.join(tmp,"metis-package-diagnostics.json")));
    assert.equal(diagnostic.events.at(-1).code,"BUBBLEWRAP_PREFLIGHT_FAILED");
  }
});

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, existsSync, symlinkSync, chmodSync } from "node:fs";
import path from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";

const installer = readFileSync(new URL("../install/linux.sh", import.meta.url), "utf8");
const hooks = installer.slice(installer.indexOf("claude_upstream_refs()"), installer.indexOf("apply_merged_runtime_ports()"));
const readEnv = installer.slice(installer.indexOf("read_env_key()"), installer.indexOf("upsert_env_key()"));
const upstream = "https://git.fixture.invalid/project/metis-ai.git";
function fixture(t) {
  const dir = mkdtempSync(path.join(tmpdir(), "metis-source-claude-"));
  t.after(() => rmSync(dir, {recursive:true, force:true}));
  const git = (...args) => execFileSync("git", ["-C",dir,...args],{encoding:"utf8"}).trim();
  git("init","-q"); git("remote","add","origin",upstream);
  mkdirSync(path.join(dir,"scripts")); mkdirSync(path.join(dir,"services/claude-native"), {recursive:true});
  for (const f of ["bridge","runtime"]) writeFileSync(path.join(dir,`services/claude-native/${f}.py`),"# fixture");
  writeFileSync(path.join(dir,"scripts/claude-native-install.py"), `import json, os, sys
from pathlib import Path
assert sys.flags.isolated and sys.dont_write_bytecode
assert "CALLER_ONLY" not in os.environ
(Path(__file__).parent.parent / "called").write_text(json.dumps(sys.argv[1:]))
`);
  writeFileSync(path.join(dir,".env"),"");
  git("add","scripts","services");git("-c","user.name=fixture","-c","user.email=test@fixture.invalid","commit","-qm","fixture");
  const head=git("rev-parse","HEAD");
  const run = (more="", env={}) => spawnSync("/bin/bash",["-ceu",readEnv+"\n"+hooks+`
die(){ echo "$*" >&2; exit 1; }
ensure_python3(){ :; }
npm_fixture(){ [[ "$*" == "config get registry --userconfig=/dev/null" ]]; echo https://registry.fixture.invalid/; }
claude_upstream_refs(){ printf '%s\\t%s\\n' "$advertised" "$advertised_ref"; }
`+more+"\nprepare_source_claude"],{encoding:"utf8",env:{
    PATH:"/usr/bin:/bin", USER:"root", HOME:dir, install_dir:dir, UPSTREAM_REPO_URL:upstream, REPO_URL:upstream,
    commit_sha:head,release_version:"v1.0.0",advertised:head,advertised_ref:"refs/heads/master",
    service_name:"fixture",mcp_port:"9999",npm_bin:"npm_fixture",CALLER_ONLY:"fixture",...env
  }});
  return {dir,head,git,run};
}

test("source installer copies agree; preparation follows checkout, preserved env and Bubblewrap, before build/switch",()=>{
  assert.equal(installer,readFileSync(new URL("../public/install/linux.sh",import.meta.url),"utf8"));
  const at=["if (( dry_run ));",'assert_available_ports "$port" "$mcp_port"\n(( prebuilt )) || ensure_bubblewrap installer',
    'git -C "$install_dir" reset --hard "$update_ref"', 'apply_merged_runtime_ports "$install_dir/.env"\nif (( ! prebuilt )); then prepare_source_claude; fi\n',
    'bash scripts/build-production-slot.sh', 'run_privileged systemctl restart'].map(s=>installer.indexOf(s));
  assert.ok(at.every((n,i)=>n>=0 && (!i||n>at[i-1])));
});
test("foreign repo, custom legacy configuration and old revisions do not invoke the operator", t=>{
  const {dir,run,git}=fixture(t);
  const noProbe="claude_upstream_refs(){ exit 92; }; claude_trusted_file(){ exit 93; }";
  assert.equal(run(noProbe,{REPO_URL:"file:///foreign"}).status,0);
  git("remote","set-url","origin","file:///foreign");assert.equal(run(noProbe).status,0);
  git("remote","set-url","origin",upstream);
  for(const key of ["METIS_CLAUDE_CLI_SIGN_IN_URL","METIS_CLAUDE_CLI_ENROLL_SOCKET","METIS_CLAUDE_CODE_CLI"]){
    writeFileSync(path.join(dir,".env"),key+"=explicit\n");assert.equal(run(noProbe).status,0);
    writeFileSync(path.join(dir,".env"),"");assert.equal(run(noProbe,{[key]:"explicit"}).status,0);
  }
  rmSync(path.join(dir,"scripts/claude-native-install.py"));assert.equal(run(noProbe).status,0);
  assert.equal(existsSync(path.join(dir,"called")),false);
});
test("writable or symlinked source does not become operator code",t=>{
  const {dir,run}=fixture(t);
  chmodSync(path.join(dir,"scripts"),0o777);
  for(const mode of ["writable","symlink"]){
    if(mode==="symlink"){rmSync(path.join(dir,"scripts/claude-native-install.py"));symlinkSync("/usr/bin/true",path.join(dir,"scripts/claude-native-install.py"));}
    const r=run();assert.equal(r.status,0,r.stderr);assert.match(r.stderr,/trusted root-owned operator checkout/);
  }
  assert.equal(existsSync(path.join(dir,"called")),false);
});
test("verified source passes upstream inputs, registry, exact service, peer and port to the isolated operator", {skip:process.getuid()!==0},t=>{
  const {dir,head,run}=fixture(t);
  // Only the filesystem trust predicate is substituted: normal CI temp roots
  // are intentionally writable. The executed Python file is a harmless fixture.
  const trusted="claude_trusted_file(){ return 0; }";
  for(const opts of [{},{commit_sha:"",advertised_ref:"refs/tags/v1.0.0^{}"}]){
    const r=run(trusted,opts);assert.equal(r.status,0,r.stderr);
    assert.deepEqual(JSON.parse(readFileSync(path.join(dir,"called"),"utf8")),["provision","--service","fixture","--install-dir",dir,"--peer-uid","0","--mcp-port","9999","--registry","https://registry.fixture.invalid/"]);
    rmSync(path.join(dir,"called"));
  }
  assert.notEqual(run(trusted,{advertised:"0".repeat(40)}).status,0);
  assert.notEqual(run(trusted,{commit_sha:"1".repeat(40),advertised:head}).status,0);
  writeFileSync(path.join(dir,"services/claude-native/runtime.py"),"# modified");
  assert.notEqual(run(trusted).status,0);
  assert.equal(existsSync(path.join(dir,"called")),false);
});
test("checksum/stdio release staging is not a delegated sudo action",()=>{
  const r=spawnSync("/bin/bash",[new URL("../public/install/linux.sh",import.meta.url).pathname,"--stage-claude-release","0".repeat(64),"fixture","/fixture","0","9999"],{input:"not an archive",encoding:"utf8",env:{PATH:"/usr/bin:/bin",SUDO_UID:"1000"}});
  assert.notEqual(r.status,0);assert.match(r.stderr,/not a delegated sudo action/);
});

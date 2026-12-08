import assert from "node:assert/strict";
import cp from "node:child_process";
import { once } from "node:events";
import { syncBuiltinESMExports } from "node:module";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";

const root = mkdtempSync(path.join(os.tmpdir(), "claude-prepared-test-"));
Object.assign(process.env, { CHAT_DATA_DIR: root, AI_CHAT_ROOT: process.cwd(), MCP_BEARER_TOKEN: "fixture-only", AI_CHAT_SERVICE_NAME: "fixture" });
const legacy = ["METIS_CLAUDE_CLI_SIGN_IN_URL","METIS_CLAUDE_CLI_ENROLL_SOCKET","METIS_CLAUDE_CODE_CLI"];
for (const key of legacy) delete process.env[key];
after(() => rmSync(root, { force: true, recursive: true }));
const connection = "00000000-0000-4000-8000-000000000001";

test("explicit legacy settings win; unavailable prepared enrollment never selects another profile", async () => {
  const { claudeEnrollment } = await import("../server/providers/claude-code/enrollment-preflight");
  const { preparedClaudeSelected, spawnPreparedClaude } = await import("../server/providers/claude-code/prepared-runtime");
  const probe = (ready: boolean) => claudeEnrollment(new Request("https://fixture.invalid"), "", () => { throw Error("legacy"); }, undefined, async () => ready);
  assert.deepEqual(await probe(true), { available: true, prepared: true });
  assert.equal((await probe(false)).available, false);
  for (const key of legacy) {
    process.env[key] = "explicit";
    try { assert.equal(preparedClaudeSelected(), false); } finally { delete process.env[key]; }
  }
  process.env.AI_CHAT_SERVICE_NAME = "../other";
  try { assert.throws(() => spawnPreparedClaude("login", "owner", connection), /service name/); }
  finally { process.env.AI_CHAT_SERVICE_NAME = "fixture"; }
});

test("status, SDK process streams and cancellation use the fd3 bridge without host environment or mounts", async (t) => {
  const real = cp.spawn;
  const { spawnPreparedClaude, preparedClaudeAvailable } = await import("../server/providers/claude-code/prepared-runtime");
  const { testClaudeCliSubscription } = await import("../server/providers/claude-code/cli-login");
  let launches = 0;
  let profile = "/profile";
  const mock = t.mock.method(cp, "spawn", (command: string, args: string[], options: cp.SpawnOptions) => {
    launches++;
    assert.equal(command, "/usr/bin/python3");
    assert.deepEqual(args, ["-I","-B","/usr/local/lib/metis-claude-native/fixture/bridge.py","/run/metis-claude-fixture/control.sock"]);
    assert.deepEqual(options.env, {});
    assert.equal(options.cwd, "/");
    assert.deepEqual(options.stdio, ["pipe","pipe","pipe","pipe"]);
    return real(process.execPath, ["-e", `
      const req=JSON.parse(require("fs").readFileSync(3,"utf8"));
      if(req.v!==1) process.exit(2);
      if(req.op==="health") { if(Object.keys(req).sort().join(",")!=="op,v") process.exit(2); console.log('{"ready":true}'); }
      else if(req.owner!=="owner" || req.connection!==${JSON.stringify(connection)}) process.exit(2);
      else if(req.op==="status") console.log(JSON.stringify({loggedIn:true,authMethod:"claude.ai",apiProvider:"firstParty",configDirectory:${JSON.stringify(profile)}}));
      else {console.log(JSON.stringify(req.args));process.stdin.pipe(process.stdout);}
    `], options);
  });
  syncBuiltinESMExports();
  try {
    assert.deepEqual(await Promise.all([preparedClaudeAvailable(), preparedClaudeAvailable()]), [true,true]);
    assert.equal(launches, 1);
    await testClaudeCliSubscription("owner", connection);
    profile = "/wrong";
    await assert.rejects(testClaudeCliSubscription("owner", connection), /No active/);
    const ac = new AbortController();
    const child = spawnPreparedClaude("run","owner",connection,["--tools",""],ac.signal);
    assert.ok(child instanceof cp.ChildProcess);
    assert.equal(String((await once(child.stdout,"data"))[0]).trim(), '["--tools",""]');
    child.stdin.write("fixture");
    assert.equal(String((await once(child.stdout,"data"))[0]), "fixture");
    const error = once(child, "error");
    const closed = new Promise(resolve => child.once("close", resolve));
    ac.abort();
    assert.equal((await error)[0].name, "AbortError");
    await closed;
    assert.equal(child.signalCode, "SIGTERM");
  } finally { mock.mock.restore(); syncBuiltinESMExports(); }
});

test("real SDK query produces stream-json argv with disabled builtins and inline strict HTTP MCP", async () => {
  const { query } = await import("@anthropic-ai/claude-agent-sdk");
  let argv: string[] | undefined;
  assert.throws(() => query({prompt:"fixture", options:{
    cwd:"/work", env:{}, tools:[], settingSources:[], strictMcpConfig:true, includePartialMessages:true,
    model:"fixture", pathToClaudeCodeExecutable:"/usr/bin/claude", systemPrompt:"fixture", permissionMode:"default",
    canUseTool:async () => ({behavior:"deny",message:"fixture"}),
    mcpServers:{gateway:{type:"http",url:"http://fixture.invalid/mcp"}},
    spawnClaudeCodeProcess: options => { argv = options.args; throw Error("captured without launching CLI"); },
  }}), /captured without launching CLI/);
  assert.ok(argv);
  const flag = (name:string) => { const i=argv!.indexOf(name); assert.notEqual(i,-1); return argv![i+1]; };
  assert.equal(flag("--tools"), "");
  assert.equal(flag("--input-format"), "stream-json");
  assert.equal(flag("--output-format"), "stream-json");
  assert.equal(flag("--permission-prompt-tool"), "stdio");
  assert.ok(argv.includes("--setting-sources=") && argv.includes("--strict-mcp-config"));
  assert.equal(JSON.parse(flag("--mcp-config")).mcpServers.gateway.type, "http");
});

test("prepared gateway requires a verified owner-bound session and rejects additional servers", async () => {
  const { assertPreparedGateway } = await import("../server/providers/claude-code/prepared-runtime");
  const { signTrustedMcpSession } = await import("../packages/mcp-gateway/src/policy/session-token.mjs");
  const claims = {v:1,trustedInternal:true,exp:Date.now()+60000,userId:"owner",uid:1001,gid:1001,workspaceRoot:"/mapped",home:"/mapped-home"} as const;
  const server = (key: string) => ({type:"http", headers:{Authorization:"Bearer "+signTrustedMcpSession(claims,key)}});
  const gateway = server("fixture-only");
  assert.doesNotThrow(() => assertPreparedGateway({ gateway }, "owner"));
  const invalid: Parameters<typeof assertPreparedGateway>[0][] = [{ gateway: server("other") }, { gateway, extra:{type:"stdio"} }, {gateway:{type:"stdio"}}];
  for (const servers of invalid) assert.throws(() => assertPreparedGateway(servers, "owner"));
  assert.throws(() => assertPreparedGateway({ gateway }, "foreign"));
});

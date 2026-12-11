import assert from "node:assert/strict";
import test from "node:test";
import { mkdtempSync, mkdirSync, chmodSync, chownSync, writeFileSync, symlinkSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { toolExecutionEnv } from "../packages/mcp-gateway/src/dispatch/execution-env.mjs";
import {readFileSync as readFileSyncNb} from "node:fs";
const nobodyMissing = (() => { try { return readFileSyncNb("/etc/passwd", "utf8").split("\n").some((l) => l.startsWith("nobody:")) ? false : "no nobody user in /etc/passwd"; } catch { return "/etc/passwd is not readable"; } })();

test("nonadmin tools inherit operational values without app secrets or shell injection env", () => {
  assert.deepEqual(toolExecutionEnv({
    PATH: "/usr/bin", LANG: "C", AI_CHAT_SECRETS_KEY: "synthetic",
    MCP_BEARER_TOKEN: "synthetic", CHAT_PASSWORD: "synthetic", BASH_ENV: "/synthetic/inject",
    NODE_OPTIONS: "--require=synthetic", METIS_PRIVATE_NETWORK_KEY: "synthetic",
  }, { home: "/synthetic/home", username: "synthetic" }, false), {
    PATH: "/usr/bin", LANG: "C", HOME: "/synthetic/home", USER: "synthetic", LOGNAME: "synthetic",
  });
});

test("native gateway and editor honor mapped OS permissions inside and outside the workspace", { skip: process.platform !== "linux" || process.getuid?.() !== 0 ? "requires Linux and root" : nobodyMissing }, async () => {
  const fields = readFileSync("/etc/passwd", "utf8").split("\n").find((line) => line.startsWith("nobody:"))?.split(":");
  assert.ok(fields, "Linux fixture requires an existing unprivileged UID");
  const directory = mkdtempSync(path.join(os.tmpdir(), "metis-gateway-isolation-"));
  const workspace = path.join(directory, "workspace");
  const privateFile = path.join(directory, "private");
  const readableOutside = path.join(directory, "readable");
  const writableOutsideDir = path.join(directory, "owned-outside-workspace");
  const adminStart = mkdtempSync(path.join(os.userInfo().homedir, ".metis-admin-workspace-"));
  chmodSync(directory, 0o711);
  mkdirSync(workspace, { mode: 0o700 });
  chownSync(workspace, Number(fields[2]), Number(fields[3]));
  writeFileSync(privateFile, "SYNTHETIC_PRIVATE", { mode: 0o600 });
  writeFileSync(readableOutside, "SYNTHETIC_READABLE", { mode: 0o600 });
  chmodSync(readableOutside, 0o644); // Make the fixture readable even with a restrictive service umask.
  mkdirSync(writableOutsideDir, { mode: 0o700 });
  chownSync(writableOutsideDir, Number(fields[2]), Number(fields[3]));
  symlinkSync(privateFile, path.join(workspace, "link"));
  Object.assign(process.env, { AI_CHAT_ROOT: directory, AI_CHAT_MCP_STATE_DIR: path.join(directory, "mcp-state"),
    AI_CHAT_INTERNAL_ORIGIN: "http://127.0.0.1:1", MCP_BEARER_TOKEN: "synthetic-not-production",
    AI_CHAT_SECRETS_KEY: "synthetic-not-production", MCP_ALLOW_ROOT_AGENTS: "1", MCP_IS_HOST_ADMIN: "1",
    MCP_OS_UID: "0", MCP_OS_GID: "0", MCP_OS_USERNAME: "root", MCP_AGENT_CWD: "/root" });
  const { dispatchGatewayTool } = await import("../packages/mcp-gateway/src/dispatch/gateway-core.mjs");
  const context = { userId: "synthetic", isHostAdmin: false, runtimeMode: "agent",
    uid: Number(fields[2]), gid: Number(fields[3]), osUsername: fields[0], home: workspace, workspaceRoot: workspace };
  const call = (name, args, extra = {}) => dispatchGatewayTool(name, args, { context: { ...context, ...extra }, auditCall: false });
  const text = (result) => result.content?.filter((item) => item.type === "text").map((item) => item.text).join("\n") || "";
  try {
    const command = await call("execute_command", { cwd: workspace, command:
      'id -u; id -G; if [ -n "$MCP_BEARER_TOKEN$AI_CHAT_SECRETS_KEY" ]; then echo SECRET_LEAK; else echo NO_SERVER_SECRETS; fi',
      timeout: 5 });
    assert.ok(!command.isError, text(command));
    const output = JSON.parse(text(command));
    assert.equal(output.exit_code, 0);
    const lines = output.stdout.trim().split("\n");
    assert.equal(Number(lines[0]), Number(fields[2]));
    assert.ok(!lines[1].split(" ").includes("0"), "supplementary root group must be removed");
    assert.match(output.stdout, /NO_SERVER_SECRETS/);
    assert.doesNotMatch(output.stdout, /SECRET_LEAK/);
    const promoted = await call("execute_command", { cwd:workspace,
      command:'if [ -n "$MCP_BEARER_TOKEN$AI_CHAT_SECRETS_KEY" ]; then echo LEAK; else echo FILTERED; fi' },
      {isHostAdmin:true});
    assert.equal(JSON.parse(text(promoted)).stdout.trim(),"FILTERED");
    const rootWorkspace = await call("execute_command", { cwd: "/", command: "pwd; id -u", timeout: 5 }, { workspaceRoot: "/" });
    assert.ok(!rootWorkspace.isError, text(rootWorkspace));
    assert.equal(JSON.parse(text(rootWorkspace)).stdout.trim(), `/\n${fields[2]}`);
    const rootAdmin = { uid: 0, gid: 0, isHostAdmin: true, allowRoot: true, workspaceRoot: "/", home: "/root" };
    const adminWorkspace = await call("execute_command", { cwd: "/", command: "pwd", timeout: 5 }, rootAdmin);
    assert.ok(!adminWorkspace.isError, text(adminWorkspace));
    assert.equal(JSON.parse(text(adminWorkspace)).stdout.trim(), "/");

    const normalStart = await call("execute_command", { command: "pwd" });
    assert.equal(JSON.parse(text(normalStart)).stdout.trim(), workspace);
    const outsideStart = await call("execute_command", { cwd: writableOutsideDir, command: "pwd; id -u" });
    assert.equal(JSON.parse(text(outsideStart)).stdout.trim(), `${writableOutsideDir}\n${fields[2]}`);
    const publicRead = await call("read_file", { path: readableOutside });
    const publicResult = JSON.parse(text(publicRead));
    assert.equal(publicResult.exit_code, 0, publicResult.stderr);
    assert.match(publicResult.stdout, /SYNTHETIC_READABLE/);
    const privateRead = await call("read_file", { path: privateFile });
    assert.notEqual(JSON.parse(text(privateRead)).exit_code, 0);
    assert.doesNotMatch(text(privateRead), /SYNTHETIC_PRIVATE/);
    const deniedWrite = await call("write_file", { path: readableOutside, content: "must not overwrite" });
    assert.equal(deniedWrite.isError, true);
    assert.equal(readFileSync(readableOutside, "utf8"), "SYNTHETIC_READABLE");
    const outsideFile = path.join(writableOutsideDir, "created.txt");
    const allowedWrite = await call("write_file", { path: outsideFile, content: "test output" });
    assert.ok(!allowedWrite.isError, text(allowedWrite));
    assert.equal(readFileSync(outsideFile, "utf8"), "test output");
    const explicitRoot = { ...rootAdmin, workspaceRoot: adminStart };
    const rootRead = await call("read_file", { path: privateFile }, explicitRoot);
    assert.match(JSON.parse(text(rootRead)).stdout, /SYNTHETIC_PRIVATE/);

    const { runFileIO } = await import("../server/workspaces/file-sync-server.ts");
    const editorRead = (root, file, identity) => runFileIO({ action: "snapshot", root, path: file }, identity);
    assert.equal((await editorRead(workspace, readableOutside, context)).content, "SYNTHETIC_READABLE");
    assert.equal((await editorRead(workspace, privateFile, context)).status, 403);
    assert.equal((await editorRead(adminStart, privateFile, explicitRoot)).content, "SYNTHETIC_PRIVATE");
    const snapshot = await editorRead(workspace, outsideFile, context);
    assert.equal(snapshot.status, 200);
    const saved = await runFileIO({ action: "save", root: workspace, path: outsideFile,
      revision: snapshot.revision, content: "editor output" }, context);
    assert.equal(saved.status, 200, JSON.stringify(saved));
    assert.equal(readFileSync(outsideFile, "utf8"), "editor output");

    assert.equal((await call("execute_command", { cwd: "/", command: "pwd", timeout: 5 }, { ...rootAdmin, allowRoot: false })).isError, true);
    assert.equal((await call("execute_command", { cwd: "/", command: "pwd", timeout: 5 }, { ...rootAdmin, isHostAdmin: false })).isError, true);
    const mappedRoot = await call("execute_command", { cwd: "/", command: "id -u", timeout: 5 },
      { ...rootAdmin, isHostAdmin: false, rootMappingAuthorized: true });
    assert.equal(JSON.parse(text(mappedRoot)).stdout.trim(), "0");
    const edit = await call("edit_file", { path: path.join(workspace, "link"), oldText: "SYNTHETIC", newText: "CHANGED" });
    assert.equal(edit.isError, true, text(edit));
    assert.equal(readFileSync(privateFile, "utf8"), "SYNTHETIC_PRIVATE");
    for (const name of ["repo_search", "inspect_codebase", "find_symbol"]) {
      assert.equal((await call(name, { root: directory, query: "SYNTHETIC", symbol: "SYNTHETIC" })).isError, true);
    }
    // Legacy signed root claims cannot fall back to privileged environment.
    const stale = await call("execute_command", { cwd: "/root", command: "echo BAD", timeout: 5 },
      { uid: 0, gid: 0, allowRoot: true, workspaceRoot: "/root", home: "/root" });
    assert.equal(stale.isError, true);
    assert.match(text(stale), /OS user mapping/);
    const blockedAdmin = { uid: 0, gid: 0, isHostAdmin: true, allowRoot: false, workspaceRoot: "/root", home: "/root" };
    assert.equal((await call("execute_command", { cwd: "/root", command: "echo BAD", timeout: 5 }, blockedAdmin)).isError, true);
    assert.equal((await call("edit_file", { path: "/root/synthetic-unused", oldText: "a", newText: "b" }, blockedAdmin)).isError, true);
  } finally {
    rmSync(directory, { recursive: true, force: true });
    rmSync(adminStart, { recursive: true, force: true });
  }
});

test("native Linux root workspaces require deliberate output paths without restricting explicit access", { skip: process.platform !== "linux" }, async t => {
  const user = os.userInfo();
  // Root mappings may only use the filesystem root or paths under their OS home.
  const workspace = mkdtempSync(path.join(user.uid === 0 ? user.homedir : os.tmpdir(), "metis-root-output-"));
  t.after(() => rmSync(workspace, { recursive: true, force: true }));
  Object.assign(process.env, { AI_CHAT_ROOT: workspace, AI_CHAT_MCP_STATE_DIR: path.join(workspace, "mcp-state"),
    AI_CHAT_INTERNAL_ORIGIN: "http://127.0.0.1:1", MCP_BEARER_TOKEN: "synthetic-root-output-token" });
  const { dispatchGatewayTool } = await import("../packages/mcp-gateway/src/dispatch/gateway-core.mjs");
  const volumeRoot = path.parse(workspace).root;
  const call = (name, args, workspaceRoot = volumeRoot) => dispatchGatewayTool(name, args, {
    context: { userId: "synthetic-output", uid: user.uid, gid: user.gid, osUsername: user.username,
      home: user.homedir, workspaceRoot, isHostAdmin: user.uid === 0, allowRoot: user.uid === 0, runtimeMode: "agent" },
    auditCall: false,
  });
  const text = result => result.content.filter(item => item.type === "text").map(item => item.text).join("\n");
  for (const cwd of [undefined, ".", "   "]) {
    const implicit = await call("execute_command", { cwd, command: "pwd", timeout: 5 });
    assert.equal(implicit.isError, true);
    assert.match(text(implicit), /Set an absolute cwd/);
  }
  const rootAlias = path.join(workspace, "volume-alias");
  symlinkSync(volumeRoot, rootAlias);
  const alias = await call("execute_command", { command: "pwd", timeout: 5 }, rootAlias);
  assert.equal(alias.isError, true);
  assert.match(text(alias), /Set an absolute cwd/);
  // Resolves to the root directory itself, so a failed assertion cannot leave a fixture file in it.
  const implicitWrite = await call("write_file", { path: "placeholder/..", content: "fixture" });
  assert.equal(implicitWrite.isError, true);
  assert.match(text(implicitWrite), /resolves directly into the filesystem root/);
  const output = path.join(workspace, "generated.txt");
  const allowed = await call("write_file", { path: output, content: "fixture" });
  assert.ok(!allowed.isError, text(allowed));
  assert.equal(readFileSync(output, "utf8"), "fixture");
  for (const [cwd, scope, expected] of [[volumeRoot, volumeRoot, volumeRoot], [workspace, volumeRoot, workspace], [undefined, workspace, workspace]]) {
    const shell = await call("execute_command", { cwd, command: "pwd", timeout: 5 }, scope);
    assert.ok(!shell.isError, text(shell));
    assert.equal(JSON.parse(text(shell)).stdout.trim(), expected);
  }
});

test("browser gateway forwards the job lease and never forwards a password", async (t) => {
  const directory = mkdtempSync(path.join(os.tmpdir(), "metis-browser-lease-"));
  Object.assign(process.env, { AI_CHAT_ROOT: directory, AI_CHAT_MCP_STATE_DIR: path.join(directory, "mcp-state"),
    AI_CHAT_INTERNAL_ORIGIN: "http://127.0.0.1:1", MCP_BEARER_TOKEN: "synthetic-browser-token" });
  const { dispatchGatewayTool } = await import("../packages/mcp-gateway/src/dispatch/gateway-core.mjs");
  let gateHeaders;
  let requestHeaders;
  t.mock.method(globalThis, "fetch", async (_url, options) => {
    if (options.method === "GET") {
      gateHeaders = new Headers(options.headers);
      return Response.json({ waitingForUser: false });
    }
    requestHeaders = new Headers(options.headers);
    return Response.json({ tabs: [] });
  });
  try {
    const result = await dispatchGatewayTool("browser_snapshot", {}, { auditCall: false, context: {
      chatId: "synthetic-chat", userId: "synthetic-owner", jobId: "synthetic-job",
      workerId: "synthetic-worker", leaseToken: "synthetic-lease",
    } });
    assert.ok(!result.isError, JSON.stringify(result));
    for (const headers of [gateHeaders, requestHeaders]) {
      assert.ok(headers);
      assert.equal(headers.get("x-ai-chat-job-id"), "synthetic-job");
      assert.equal(headers.get("x-ai-chat-worker-id"), "synthetic-worker");
      assert.equal(headers.get("x-ai-chat-lease-token"), "synthetic-lease");
      assert.equal(headers.get("x-chat-password"), null);
    }
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

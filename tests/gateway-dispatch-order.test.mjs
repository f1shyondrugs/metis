import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

// Regression guard for the gateway dispatch order:
// authorization/approval -> core device tools -> `client:<id>` target branch -> handler lookup
// -> residual branches -> unknown tool. A tool addressed to a remote client must never be
// handled by a local handler, even when the handler registry contains a handler of that name.

const directory = fs.mkdtempSync(path.join(os.userInfo().homedir, ".metis-dispatch-order-"));
Object.assign(process.env, {
  AI_CHAT_ROOT: directory,
  AI_CHAT_MCP_STATE_DIR: path.join(directory, "mcp-state"),
  AI_CHAT_INTERNAL_ORIGIN: "http://127.0.0.1:1",
  MCP_BEARER_TOKEN: "synthetic-dispatch-token",
});
delete process.env.MCP_PC_HOST;
delete process.env.MCP_LAPTOP_HOST;

const { dispatchGatewayTool } = await import("../packages/mcp-gateway/src/dispatch/gateway-core.mjs");
const { TOOL_HANDLERS } = await import("../packages/mcp-gateway/src/tools/handlers.mjs");

const user = os.userInfo();
const context = {
  userId: "synthetic-dispatch-owner", isHostAdmin: true, allowRoot: true, runtimeMode: "full-access", source: "agent",
  uid: user.uid, gid: user.gid, osUsername: user.username, home: user.homedir, workspaceRoot: directory,
};
const call = (name, args) => dispatchGatewayTool(name, args, { context, auditCall: false });
const text = result => result.content.filter(part => part.type === "text").map(part => part.text).join("\n");

function mockRemote(t, result = { stdout: "remote", stderr: "", exitCode: 0 }) {
  const posts = [];
  const fetchMock = t.mock.method(globalThis, "fetch", async (_url, init) => {
    posts.push(JSON.parse(String(init?.body ?? "{}")));
    return Response.json({ result });
  });
  return { posts, fetchMock };
}

test.after(() => fs.rmSync(directory, { recursive: true, force: true }));

test("core device tools stay in the gateway core and out of the handler registry", () => {
  for (const name of ["desktop_overlay", "list_remote_clients", "computer_use", "remote_client_terminal"]) {
    assert.equal(Object.hasOwn(TOOL_HANDLERS, name), false, `${name} must be dispatched by the core before handler lookup`);
  }
  // The tools below have a local handler; they are exactly the ones a client: target must bypass.
  for (const name of ["execute_command", "read_file", "list_directory", "write_file", "edit_file", "system_info", "docker_ps", "service_control"]) {
    assert.equal(typeof TOOL_HANDLERS[name], "function", `${name} is expected to have a local handler`);
  }
});

test("client targets are routed to the remote client and never run the local handler", async t => {
  const marker = path.join(directory, "local-handler-ran");
  const { posts } = mockRemote(t);
  const result = await call("execute_command", { command: `touch ${marker}`, target: "client:remote-1" });
  assert.ok(!result.isError, text(result));
  assert.equal(fs.existsSync(marker), false, "a client: target must not execute the local execute_command handler");
  assert.equal(posts.length, 1);
  assert.equal(posts[0].clientId, "remote-1");
  assert.equal(posts[0].action, "execute_command");
  assert.equal(posts[0].params.command, `touch ${marker}`);
  assert.deepEqual(JSON.parse(text(result)), { stdout: "remote", stderr: "", exitCode: 0 });

  const read = await call("read_file", { path: "/synthetic/remote.txt", offset: 3, limit: 7, target: "client:remote-1" });
  assert.ok(!read.isError, text(read));
  assert.equal(posts.at(-1).action, "read_file");
  assert.deepEqual(posts.at(-1).params, { path: "/synthetic/remote.txt", offset: 3, limit: 7 });

  const info = await call("system_info", { target: "client:remote-1" });
  assert.ok(!info.isError, text(info));
  assert.equal(posts.at(-1).action, "get_info");
});

test("tools without a remote implementation fail with the remote-unsupported error instead of running locally", async t => {
  const { fetchMock } = mockRemote(t);
  for (const name of ["docker_ps", "service_control"]) {
    const result = await call(name, { target: "client:remote-1", action: "status", service: "synthetic" });
    assert.equal(result.isError, true, name);
    assert.equal(text(result), `Error: Tool ${name} is not supported for remote clients`);
  }
  assert.equal(fetchMock.mock.callCount(), 0, "unsupported remote tools must not reach the remote client");
});

test("an empty client target is rejected before any handler or request", async t => {
  const { fetchMock } = mockRemote(t);
  const result = await call("execute_command", { command: "true", target: "client:" });
  assert.equal(result.isError, true);
  assert.equal(text(result), "Error: A client target and authenticated account are required");
  assert.equal(fetchMock.mock.callCount(), 0);
});

test("server targets still reach the local handler without a remote request", async t => {
  const marker = path.join(directory, "local-handler-marker");
  const { fetchMock } = mockRemote(t);
  for (const args of [{ command: `touch ${marker}` }, { command: `touch ${marker}`, target: "server" }]) {
    fs.rmSync(marker, { force: true });
    const result = await call("execute_command", { ...args, cwd: directory });
    assert.ok(!result.isError, text(result));
    assert.equal(fs.existsSync(marker), true, "the local handler must run for a server target");
  }
  assert.equal(fetchMock.mock.callCount(), 0, "server targets must never hit the remote-client endpoint");
});

test("unknown tools keep the original error text", async t => {
  const { fetchMock } = mockRemote(t);
  const result = await call("definitely_not_a_tool", {});
  assert.equal(text(result), JSON.stringify({ error: "Unknown tool: definitely_not_a_tool" }));
  assert.equal(fetchMock.mock.callCount(), 0);
});

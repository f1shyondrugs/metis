import assert from "node:assert/strict";
import test from "node:test";
// The gateway requires an internal app origin at import; do not depend on the
// environment the test runner happens to inherit.
process.env.AI_CHAT_INTERNAL_URL ||= "http://127.0.0.1:3100/api/internal/mcp-question";
const { boundedMemoryAnswer, contextHubUnreachable, noteBrainFallbackRequest } = await import("../packages/mcp-gateway/src/dispatch/gateway-core.mjs");

test("only a missing context hub falls back to the global Note Brain", () => {
  const refused = Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } });
  assert.equal(contextHubUnreachable(refused), true);
  assert.equal(contextHubUnreachable(new TypeError("fetch failed")), true);
  assert.equal(contextHubUnreachable(Object.assign(new Error("x"), { code: "ENOTFOUND" })), true);
  assert.equal(contextHubUnreachable(new Error("Context hub failed (HTTP 500)")), false);
  assert.equal(contextHubUnreachable(Object.assign(new Error("aborted"), { name: "TimeoutError" })), false);
});

test("context tools map onto policy-checked global Note Brain actions", () => {
  assert.deepEqual(noteBrainFallbackRequest("context_search", { query: "Windows PC" }, { query: "Windows PC" }),
    { action: "list", scope: "global", query: "Windows PC" });
  assert.deepEqual(noteBrainFallbackRequest("context_profile"), { action: "list", scope: "global" });
  assert.deepEqual(noteBrainFallbackRequest("context_remember", { tags: ["pc", "pc"], category: "devices" }, { text: "  Uses Arch  " }),
    { action: "add", scope: "global", content: "Uses Arch", tags: ["devices", "pc"] });
  assert.throws(() => noteBrainFallbackRequest("other"));
});

test("fallback answers stay within the requested budget", () => {
  const memories = [{ id: "a", content: "x".repeat(300) }, { id: "b", content: "y".repeat(300) }, { id: "c", content: "" }];
  const out = boundedMemoryAnswer(memories, 500);
  assert.equal(out.length, 2);
  assert.ok(out.reduce((sum, m) => sum + m.content.length, 0) <= 500);
  assert.deepEqual(boundedMemoryAnswer(undefined, 500), []);
});

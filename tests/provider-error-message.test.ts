import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import type { ProviderContext } from "../server/providers/adapters/provider-support";
import { providerHttpFailure, redactProviderResponse } from "../server/providers/provider-error-message";
import { useOfflineManagedRuntimes } from "./helpers/offline-managed-runtimes";

const dir = mkdtempSync(path.join(os.tmpdir(), "metis-provider-error-"));
Object.assign(process.env, {
  CHAT_DATA_DIR: dir, CHAT_DB_PATH: path.join(dir, "chat.sqlite"),
  AI_CHAT_ROOT: dir, AGENT_CWD: dir, AI_CHAT_SECRETS_KEY: "00".repeat(32),
});
for (const name of ["AI_CHAT_JOB_ID", "AI_CHAT_WORKER_ID", "AI_CHAT_JOB_LEASE_TOKEN"]) delete process.env[name];
useOfflineManagedRuntimes();
after(() => rmSync(dir, { recursive: true, force: true }));

const httpError = (statusCode: number, responseBody: string | undefined, message = "Bad Request") =>
  Object.assign(new Error(message), { statusCode, responseBody });
const failure = (body: string | undefined, secrets?: string[]) =>
  providerHttpFailure(httpError(400, body), "LM Studio", secrets)!;

test("LM Studio style string errors reach the message with status and provider", () => {
  assert.equal(failure(JSON.stringify({ error: "Tool schema root must be an object" })).message,
    "LM Studio request failed (HTTP 400): Tool schema root must be an object");
});

test("OpenRouter style error objects include the upstream reason and code", () => {
  const body = { error: { message: "Provider returned error", code: 400, metadata: { raw: "context length exceeded" } } };
  assert.equal(failure(JSON.stringify(body)).response, "Provider returned error | context length exceeded (code 400)");
});

test("empty, non-JSON and unrecognised responses stay understandable", () => {
  assert.equal(failure("").message, "LM Studio request failed (HTTP 400): Bad Request");
  assert.equal(providerHttpFailure(httpError(502, undefined, ""), "LM Studio")!.message,
    "LM Studio request failed (HTTP 502): the provider sent no error details.");
  assert.equal(failure("upstream connect error").response, "upstream connect error");
  assert.equal(failure('{"error":').message, "LM Studio request failed (HTTP 400): Bad Request");
  assert.equal(failure('{"unexpected":"private value"}').message, "LM Studio request failed (HTTP 400): Bad Request");
  assert.ok(failure("word ".repeat(500)).response.length <= 300);
});

test("credentials in a provider response are redacted and model IDs survive", () => {
  const key = "sk-test-abcdefghijklmnopqrstuvwxyz123456";
  const opaque = "0123456789abcdef".repeat(3);
  const shown = failure(JSON.stringify({
    error: `Incorrect API key: ${key}. Authorization: Bearer short-token-1 at https://name:pass@models.example.test token ${opaque} and local-secret`,
  }), ["local-secret"]).message;
  for (const leaked of [key, "short-token-1", "name:pass", opaque, "local-secret"]) assert.ok(!shown.includes(leaked), leaked);
  assert.match(shown, /Incorrect API key/);
  assert.match(redactProviderResponse("model llama-4-maverick-17b-128e-instruct not found"), /llama-4-maverick-17b-128e-instruct/);
});

test("request content quoted by a provider is omitted", () => {
  const echoed = 'Invalid value for messages: [{"role":"user","content":"private words"}]';
  assert.equal(failure(JSON.stringify({ error: echoed })).response, "Invalid value for messages: [omitted]");
  assert.ok(!failure(JSON.stringify({ detail: [{ input: "private words" }] })).message.includes("private words"));
});

test("wrapped causes are found and non-HTTP errors are left alone", () => {
  const wrapped = new Error("Bad Request", { cause: httpError(404, '{"error":{"message":"No such model"}}') });
  assert.equal(providerHttpFailure(wrapped, "OpenRouter")!.message, "OpenRouter request failed (HTTP 404): No such model");
  assert.equal(providerHttpFailure(new Error("socket closed"), "OpenRouter"), null);
});

test("the provider runner shows the reason in the chat and in the error log without secrets", async t => {
  const sqlite = await import("../server/db/sqlite");
  const connections = await import("../server/providers/provider-connections");
  const store = await import("../server/db/db-store");
  const jobs = await import("../server/db/db-jobs");
  const logs = await import("../server/runtime/error-logs");
  const { codexAdapter } = await import("../server/providers/codex/adapter");
  const { runAlternativeProviderJob } = await import("../server/providers/runner");
  const userId = crypto.randomUUID();
  sqlite.getDatabase().prepare("INSERT INTO users (id, username, password_hash, created_at) VALUES (?, ?, ?, ?)")
    .run(userId, userId, "unused", new Date().toISOString());
  const secret = "fixture-connection-secret";
  const connection = connections.upsertProviderConnection(userId, {
    providerKey: "codex", slug: "error-fixture", label: "Error fixture", authType: "api_key", secret, enabled: true,
  })!;
  const modelId = `codex:${connection.id}:fixture-model`;
  const chat = store.createChat("Error fixture", undefined, userId, { id: modelId });
  store.appendMessage(chat.id, { id: "user-prompt", role: "user", content: "Do it" }, userId);
  jobs.enqueueJob({ chatId: chat.id, userId, modelId, message: "Do it", messageId: "user-prompt" });
  const job = jobs.claimNextJob({ workerId: "error-worker" })!;
  t.mock.method(codexAdapter, "runTurn", async (_context: ProviderContext) => {
    throw new Error("Bad Request", { cause: httpError(400, JSON.stringify({ error: `Rejected key ${secret}: no such model` })) });
  });
  await runAlternativeProviderJob(job, chat);

  const shown = store.getChat(chat.id, userId)!.messages.at(-1)!.errorMessage!;
  assert.match(shown, /request failed \(HTTP 400\): Rejected key \[redacted\]: no such model$/);
  const entry = logs.queryErrorLogs({ level: "error" }).find(row => row.chatId === chat.id)!;
  assert.ok(entry.message.endsWith(shown));
  assert.match(JSON.stringify(entry), /PROVIDER_HTTP_ERROR/);
  assert.ok(!JSON.stringify(logs.queryErrorLogs()).includes(secret));
});

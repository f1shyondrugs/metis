import assert from "node:assert/strict";
import test, { after } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { claudeTurnCostUsd, claudeTurnProcessedTokens } from "../server/providers/claude-code/run-usage";

const data = mkdtempSync(path.join(tmpdir(), "metis-claude-turn-usage-"));
Object.assign(process.env, { CHAT_DATA_DIR: data, CHAT_DB_PATH: path.join(data, "chat.sqlite"), AI_CHAT_ROOT: data, AGENT_CWD: data });
after(async () => { const { getDatabase } = await import("../server/db/sqlite"); getDatabase().close(); rmSync(data, { recursive: true, force: true }); });

test("a turn's processed tokens are the sum of its own four parts", () => {
  assert.equal(claudeTurnProcessedTokens({ input_tokens: 14, output_tokens: 3_444, cache_read_input_tokens: 3_449_454, cache_creation_input_tokens: 11_179 }), 3_464_091);
  assert.equal(claudeTurnProcessedTokens({ output_tokens: 10 }), 10);
  assert.equal(claudeTurnProcessedTokens({}), undefined);
});

test("a turn's cost is the growth of the session's running total, never the whole total", () => {
  const session = "session-1";
  // Fresh session: the running total starts at zero.
  assert.equal(claudeTurnCostUsd({ sessionCostUsd: 4, resumedSessionId: undefined, sessionId: session, baseline: undefined }), 4);
  // Resumed with the previous total recorded: only the difference (observed: 64.49 → 66.47).
  assert.ok(Math.abs(claudeTurnCostUsd({ sessionCostUsd: 66.47, resumedSessionId: session, sessionId: session, baseline: { sessionId: session, costUsd: 64.49 } })! - 1.98) < 1e-9);
  // Resumed without a baseline (first turn after the fix): unknown, not the whole session.
  assert.equal(claudeTurnCostUsd({ sessionCostUsd: 66.47, resumedSessionId: session, sessionId: session, baseline: undefined }), undefined);
  assert.equal(claudeTurnCostUsd({ sessionCostUsd: 66.47, resumedSessionId: session, sessionId: session, baseline: { sessionId: "other", costUsd: 1 } }), undefined);
  // The CLI started a new session instead of resuming: counting began at zero.
  assert.equal(claudeTurnCostUsd({ sessionCostUsd: 2, resumedSessionId: session, sessionId: "session-2", baseline: { sessionId: session, costUsd: 60 } }), 2);
  // A counter restart below the baseline counts from zero.
  assert.equal(claudeTurnCostUsd({ sessionCostUsd: 3, resumedSessionId: session, sessionId: session, baseline: { sessionId: session, costUsd: 60 } }), 3);
  assert.equal(claudeTurnCostUsd({ sessionCostUsd: undefined, resumedSessionId: undefined, sessionId: session, baseline: undefined }), undefined);
});

test("stored Claude runs with session running totals are recounted from their parts", async () => {
  const { createUser } = await import("../server/auth/auth");
  const { recordAccountUsage, getAccountUsage } = await import("../server/account/account-usage");
  const owner = createUser("turn-owner", "synthetic-pass-123");
  const record = (id: string, meta: Record<string, unknown>) =>
    recordAccountUsage(owner.id, { id, role: "assistant", runMetadata: { modelId: "opus", completedAt: "2026-12-09T12:00:00Z", providerId: "claude-code", ...meta } as never });
  // Shape of a real stored run: parts of one turn, totals of the whole session.
  record("legacy", { inputTokens: 14, outputTokens: 3_444, cachedInputTokens: 3_449_454, cacheWriteInputTokens: 11_179, totalProcessedTokens: 291_601_935, costUsd: 74.99 });
  // A fixed run: marked as one turn, its totals are kept.
  record("turn", { inputTokens: 10, outputTokens: 90, cachedInputTokens: 1_000, cacheWriteInputTokens: 100, totalProcessedTokens: 1_200, costUsd: 0.5, tokenUsageScope: "turn" });
  const usage = getAccountUsage(owner.id, "2026-12-09", "2026-12-09");
  assert.equal(usage.totals.requests, 2);
  assert.equal(usage.totals.tokens, 3_464_091 + 1_200);
  assert.equal(usage.totals.costUsd, 0.5, "the session running cost is not reported as the turn's cost");
  assert.equal(usage.totals.costReports, 1);
});

test("the session's running cost survives within the same session and resets with a new one", async () => {
  const { createChat, getChat } = await import("../server/db/db-store");
  const { createUser } = await import("../server/auth/auth");
  const { updateProviderSessionBinding, getProviderSessionBinding } = await import("../server/providers/session-bindings");
  const owner = createUser("binding-owner", "synthetic-pass-123");
  const chat = createChat("Binding", undefined, owner.id);
  const bind = (cursor: string, cost?: number) => updateProviderSessionBinding({ chatId: chat.id, ownerId: owner.id, execution: "claude-agent",
    connectionId: "conn", contextOwner: "native", candidateCursor: cursor, promoteCursor: true, ...(cost !== undefined ? { lastSessionCostUsd: cost } : {}) });
  bind("s1", 12.5);
  bind("s1");
  assert.equal(getProviderSessionBinding(getChat(chat.id, owner.id), "claude-agent", "conn")?.lastSessionCostUsd, 12.5);
  bind("s2");
  assert.equal(getProviderSessionBinding(getChat(chat.id, owner.id), "claude-agent", "conn")?.lastSessionCostUsd, undefined);
});

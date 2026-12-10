import { readShellSource } from "./helpers/read-shell-implementation.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { contextSample, selectContextSample } from "../shared/model-picker/chat-context-usage";
import type { ChatMessage } from "../shared/contracts/store-types";

const planUsage = [
  "../server/providers/plan-usage.ts",
  "../server/providers/plan-usage-shared.ts",
  "../server/providers/cursor/plan-usage.ts",
  "../server/providers/antigravity/plan-usage.ts",
].map((file) => readFileSync(new URL(file, import.meta.url), "utf8")).join("\n");
const appShell = readShellSource();

test("Cursor quota reads a dashboard session, not only the editor state database", () => {
  // crsr_ API keys authenticate api.cursor.com but expose no plan usage, so a
  // CLI or browser session is the only credential usage-summary accepts.
  assert.match(planUsage, /readCursorSessionTokens/);
  assert.match(planUsage, /\.config\/cursor\/auth\.json/);
  assert.match(planUsage, /cursorAuth\/accessToken/);
});

test("Antigravity quota refreshes its own OAuth token before giving up", () => {
  assert.match(planUsage, /oauth2\.googleapis\.com\/token/);
  assert.match(planUsage, /ANTIGRAVITY_OAUTH_CLIENT_ID/);
  assert.match(planUsage, /antigravityTokenExpired/);
  // Antigravity tokens are not issued to the Gemini CLI OAuth client.
  assert.equal(planUsage.includes("GEMINI_CLI_OAUTH_CLIENT_ID"), false);
});

test("host-level plan credentials stay with the machine owner", () => {
  assert.match(planUsage, /function mayUseHostCredentials/);
  assert.match(planUsage, /isHostAdmin\(ownerId\)/);
  assert.match(planUsage, /mayUseHostCredentials\(ownerId\) \? readCursorSessionTokens\(\) : \[\]/);
});

test("context reading survives a provider switch and plan usage refreshes with it", () => {
  // Stored runs carry no connection id, so demanding one hid the measurement
  // as soon as the picker re-added the connection segment to the model key.
  // The guard moved from the app shell into shared/model-picker/chat-context-usage.ts
  // (contextSample binds a missing run connection to the selected key).
  const message = {
    id: "m1", role: "assistant", content: "ok", createdAt: "2026-01-01T00:00:00.000Z",
    runMetadata: { modelId: "codex:gpt-test", contextUsedTokens: 1234, completedAt: "2026-01-01T00:00:01.000Z" },
  } as unknown as ChatMessage;
  const sample = contextSample(message);
  assert.ok(sample);
  assert.equal(sample.connectionId, undefined);
  const usage = { estimatedTokens: 1, samples: [sample] };
  const withConnection = selectContextSample(usage, { providerKey: "codex", modelId: "gpt-test", connectionId: undefined });
  assert.equal(withConnection?.used, 1234);
  const stamped = contextSample({ ...message, runMetadata: { ...message.runMetadata, connectionId: "conn-a" } } as unknown as ChatMessage);
  assert.equal(selectContextSample({ estimatedTokens: 1, samples: [stamped!] },
    { providerKey: "codex", modelId: "gpt-test", connectionId: "conn-b" }), undefined);
  const effects = readFileSync(new URL("../features/chat/composer/use-chat-model-effects.tsx", import.meta.url), "utf8");
  const selected = readFileSync(new URL("../features/chat/session/use-selected-model-context.ts", import.meta.url), "utf8");
  assert.match(selected, /usageSelectionKey/);
  assert.match(effects, /void refreshPlanUsage\(true\)/);
});

test("quota warnings fire from official remaining-percent thresholds", () => {
  const gauges = readFileSync(new URL("../features/chat/composer/quota-gauges.tsx", import.meta.url), "utf8");
  assert.match(gauges, /lowQuotaAlerts/);
  assert.match(gauges, /toast\.warning/);
  assert.match(gauges, /metis-quota-alert/);
});

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import assert from "node:assert/strict";
import { metisAgentIdentity } from "../server/agents/agent-identity";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("identity prompt names Metis and the harness", () => {
  const identity = metisAgentIdentity();
  assert.match(identity, /^You are Metis\./);
  assert.match(identity, /application harness/);
  assert.match(identity, /not a generic Cursor assistant/);
  assert.match(identity, /remote-client connection are your own runtime/);
  assert.match(identity, /metis-ai-e2e/);
});

test("cursor and provider runtimes inject the shared identity through their canonical prompt builders", () => {
  const worker = readFileSync(path.join(root, "server", "runtime", "worker-runner.ts"), "utf8");
  const promptContext = readFileSync(path.join(root, "server", "providers", "prompt-context.ts"), "utf8");
  const providerSupport = readFileSync(path.join(root, "server", "providers", "adapters", "provider-support.ts"), "utf8");
  const modes = readFileSync(path.join(root, "shared", "contracts", "modes.ts"), "utf8");
  assert.match(worker, /import \{ metisAgentIdentity \} from "@\/server\/agents\/agent-identity"/);
  assert.match(worker, /metisAgentIdentity\(\),/);
  assert.match(promptContext, /import \{ metisAgentIdentity \} from "@\/server\/agents\/agent-identity"/);
  assert.match(promptContext, /return\s+\[[\s\S]*?metisAgentIdentity\(\),/);
  assert.match(providerSupport, /buildProviderPrompt\(/);
  assert.match(promptContext, /agentRulesPrompt/);
  assert.match(promptContext, /agentRulesPrompt\(globalSettings\)/);
  assert.match(modes, /You are Metis, running in the Metis harness/);
  assert.doesNotMatch(promptContext, /You are a provider inside a private AI chat application/);
});

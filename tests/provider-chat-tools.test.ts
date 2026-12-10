import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { modelSupportsChatTools } from "../server/providers/discovery";
import { toolContractPrompt } from "../server/agents/agent-control";
import { codexMcpOnlyConfig } from "../server/providers/codex/adapter";
import { providerAdapterForExecution } from "../server/providers/adapters";
import { grokAdapter, GROK_MCP_ONLY_ARGS } from "../server/providers/grok-build/adapter";
import { opencodeAdapter, OPENCODE_MCP_ONLY_CONFIG, OPENCODE_MCP_ONLY_ENV } from "../server/providers/opencode/adapter";

test("chat models keep tool support; embeddings/tts/whisper do not", () => {
  assert.equal(modelSupportsChatTools("gpt-5.4"), true);
  assert.equal(modelSupportsChatTools("claude-sonnet-4-6"), true);
  assert.equal(modelSupportsChatTools("gpt-4o-mini"), true);
  assert.equal(modelSupportsChatTools("text-embedding-3-large"), false);
  assert.equal(modelSupportsChatTools("whisper-1"), false);
  assert.equal(modelSupportsChatTools("tts-1-hd"), false);
  assert.equal(modelSupportsChatTools("sora-2"), false);
  assert.equal(modelSupportsChatTools("gpt-3.5-turbo-instruct"), false);
});

test("runner dispatches native providers through dedicated MCP-aware adapters", () => {
  const runner = readFileSync(new URL("../server/providers/runner.ts", import.meta.url), "utf8");
  const index = readFileSync(new URL("../server/providers/adapters/index.ts", import.meta.url), "utf8");
  const codex = readFileSync(new URL("../server/providers/codex/adapter.ts", import.meta.url), "utf8");
  const claude = readFileSync(new URL("../server/providers/claude-code/adapter.ts", import.meta.url), "utf8");
  const antigravity = readFileSync(new URL("../server/providers/antigravity/adapter.ts", import.meta.url), "utf8");

  assert.match(runner, /const adapter = providerAdapterForExecution\(providerExecution\(providerKey\)\);/);
  assert.match(runner, /adapter\.runTurn\(context\)/);
  assert.match(index, /"codex-sdk": codexAdapter/);
  assert.match(index, /"claude-agent": claudeAdapter/);
  assert.match(index, /"antigravity-cli": antigravityAdapter/);
  assert.match(codex, /runTurn: runCodex/);
  assert.match(claude, /runTurn: runClaude/);
  assert.match(antigravity, /runOfficialAntigravityJob|runAntigravitySdkJob/);
  assert.match(antigravity, /authType === "oauth"/);
  assert.doesNotMatch(runner, /runOAuthAiSdk\(context, "codex"\)/);
  assert.match(claude, /claudeMcpServers\(/);
  assert.match(claude, /strictMcpConfig: true/);
});

test("grok and opencode stay on the ACP stdio path via registered adapters", () => {
  const runner = readFileSync(new URL("../server/providers/runner.ts", import.meta.url), "utf8");
  const index = readFileSync(new URL("../server/providers/adapters/index.ts", import.meta.url), "utf8");
  const acp = readFileSync(new URL("../server/providers/adapters/acp-cli.ts", import.meta.url), "utf8");
  assert.doesNotMatch(runner, /runAcpStdioAgent/);
  assert.match(index, /"grok-cli": grokAdapter/);
  assert.match(index, /"opencode-cli": opencodeAdapter/);
  assert.equal(providerAdapterForExecution("grok-cli"), grokAdapter);
  assert.equal(providerAdapterForExecution("opencode-cli"), opencodeAdapter);
  assert.match(acp, /runAcpStdioAgent/);
});

test("native provider tool surfaces are disabled in favor of Metis MCP", () => {
  assert.deepEqual(codexMcpOnlyConfig(), {
    features: {
      shell_tool: false,
      unified_exec: false,
      apps: false,
      browser_use: false,
      browser_use_external: false,
      browser_use_full_cdp_access: false,
      computer_use: false,
      multi_agent: false,
      goals: false,
      hooks: false,
      image_generation: false,
      in_app_browser: false,
      plugins: false,
      skill_mcp_dependency_install: false,
      skill_search: false,
      tool_suggest: false,
      view_image: false,
      workspace_dependencies: false,
    },
    web_search: "disabled",
  });
  assert.deepEqual(GROK_MCP_ONLY_ARGS, [
    "--tools",
    "",
    "--no-subagents",
    "--disable-web-search",
    "agent",
    "stdio",
  ]);
  assert.ok(Object.values(OPENCODE_MCP_ONLY_CONFIG.tools).every((enabled) => enabled === false));
  assert.equal(
    OPENCODE_MCP_ONLY_ENV.OPENCODE_CONFIG_CONTENT,
    JSON.stringify(OPENCODE_MCP_ONLY_CONFIG),
  );
  assert.match(toolContractPrompt({ modeId: "agent", toolNames: ["metis_ai"] }), /exclusively/);
  assert.doesNotMatch(toolContractPrompt({ modeId: "agent", toolNames: ["metis_ai"] }), /fallback when/);
});
